/**
 * The 3D part of the opening scene.
 *
 * Blocks are drawn in an oblique projection, like a technical drawing: front faces keep their true height, so
 * they can be compared, while tops and sides lean away. The water is seen from the front, with rows of
 * waves running back to the horizon behind the blocks.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { BoxGeometry, BufferAttribute, Color, DoubleSide, Matrix4, type Mesh, type ShaderMaterial } from "three";
import { color } from "../design.ts";
import { heightOf, type Bar } from "./layout.ts";
import { crests, reachOf, rows, shades } from "./waves.ts";

export interface SeaProps {
  bars: readonly Bar[];
  /** Pixels: where the blocks start, where the surface is, and how many dollars a pixel stands for. */
  left: number;
  surface: number;
  perPixel: number;
  still: boolean;
  running: boolean;
  /** Called with true once there is something to see, and with false if the graphics card takes it away. */
  onReady: (ready: boolean) => void;
}

/** How far a step back moves a point to the right and up. */
const LEAN = { x: 0.5, y: 0.42 };

/** A unit box whose front, side and top have fixed shades, so no lights are needed. */
const box = (() => {
  const g = new BoxGeometry(1, 1, 1).translate(0.5, 0.5, -0.5);
  const normal = g.getAttribute("normal");
  const shades = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) shades.fill(normal.getZ(i) > 0 ? 1 : normal.getY(i) > 0 ? 1.16 : 0.76, i * 3, i * 3 + 3);
  g.setAttribute("color", new BufferAttribute(shades, 3));
  return g;
})();

function Block({ bar, props }: { bar: Bar; props: SeaProps }) {
  const mesh = useRef<Mesh>(null);
  const shown = useRef({ x: bar.x, width: bar.width, height: 0, started: false });
  const { invalidate } = useThree();
  useEffect(() => invalidate());
  useFrame((_, seconds) => {
    const s = shown.current;
    const height = heightOf(bar.gain, props.perPixel);
    // Ease towards the new place. On the first frame, and for readers who prefer no motion, go straight there.
    const k = props.still || !s.started ? 1 : 1 - Math.exp(-Math.min(seconds, 0.05) * 9);
    s.started = true;
    s.x += (bar.x - s.x) * k;
    s.width += (bar.width - s.width) * k;
    s.height += (height - s.height) * k;
    if (Math.abs(height - s.height) + Math.abs(bar.x - s.x) > 0.05) invalidate();
    const m = mesh.current!;
    m.visible = Math.abs(s.height) > 0.4;
    // Sunken blocks sit behind the water's surface, the others in front of it. The lean is undone for the shift.
    const z = s.height < 0 ? -600 : 0;
    m.position.set(props.left + s.x + LEAN.x * z, Math.min(0, s.height) + LEAN.y * z, z);
    m.scale.set(Math.max(0.01, s.width), Math.abs(s.height), Math.min(s.width, 24));
    ((m.material as unknown as { color: Color }).color).set(s.height < 0 ? color.deep : color.sand);
  });
  return (
    <mesh ref={mesh} geometry={box}>
      <meshBasicMaterial vertexColors />
    </mesh>
  );
}

const vertexShader = `
    varying vec2 at;
    void main() {
      at = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
const start = `
    uniform float time;
    uniform float reach;
    varying vec2 at;
    ${crests}
`;
/** Behind the blocks: row before row, each with foam along its crest, hiding the foot of the one behind it. */
const surfaceShader = {
  vertexShader,
  fragmentShader: `${start}
    void row(inout vec4 c, float under, float crest, float low, float high, float index, vec3 shade) {
      float steep = clamp((crest - low) / high, 0.0, 1.0);
      // Light shines through the thin top of a wave, and its foot is darker.
      vec3 water = mix(shade * 0.955, mix(shade, vec3(1.0), 0.3), exp(-under / (reach * 0.075)));
      float foam = 1.0 - smoothstep(0.7 + 2.1 * steep, 1.7 + 2.6 * steep, under);
      // What is left of the last crest trails below it in broken lines.
      float trail = 5.0 + 3.0 * steep + 1.3 * sin(at.x * 0.06 + index);
      float broken = smoothstep(0.1, 0.8, sin(at.x * 0.034 + index * 2.4 - time * 0.22)) * (1.0 - smoothstep(0.4, 1.2, abs(under - trail)));
      water = mix(water, vec3(1.0), max(foam * (0.55 + 0.45 * steep), broken * 0.6));
      c = mix(c, vec4(water, 1.0), clamp(under + 0.5, 0.0, 1.0));
    }
    void main() {
      vec4 c = vec4(1.0, 1.0, 1.0, 0.0);
      ${rows(1)
        .map(({ low, high }, i) => ({ low, high, i }))
        .reverse()
        .map(({ low, high, i }) => `row(c, crest${i}(at.x) - at.y, crest${i}(at.x), reach * ${low.toFixed(6)}, reach * ${high.toFixed(6)}, ${i}.0, vec3(${shades[i].map((n) => n.toFixed(4)).join(", ")}));`)
        .slice(0, -1)
        .join("\n      ")}
      if (c.a <= 0.0 || at.y < crest0(at.x) - 1.0) discard;
      gl_FragColor = c;
    }`,
};
/** In front of the blocks: the first row, which washes against them, and the water below it. */
const bodyShader = {
  vertexShader,
  fragmentShader: `${start}
    uniform float deepest;
    uniform vec3 near;
    uniform vec3 far;
    void main() {
      float crest = crest0(at.x);
      float under = crest - at.y;
      if (under < -0.5) discard;
      float steep = crest / (reach * ${rows(1)[0].high.toFixed(4)});
      float depth = clamp(-at.y / deepest, 0.0, 1.0);
      // Light that has come through the surface, fading with depth.
      float a = sin(at.x * 0.021 + time * 0.35 + 1.3 * sin(at.y * 0.03 + time * 0.2));
      float b = sin(at.x * 0.034 - time * 0.28 + 1.1 * sin(at.y * 0.024 - time * 0.25));
      float light = pow(max(0.0, 1.0 - abs(a + b) * 0.8), 3.0) * exp(-depth * 3.2);
      vec4 c = vec4(mix(near, far, depth) + light * 0.12, 0.4 + 0.22 * exp(-under / 16.0));
      float foam = 1.0 - smoothstep(1.0 + 2.2 * steep, 2.2 + 2.8 * steep, under);
      float trail = 8.0 + 4.0 * steep + 1.8 * sin(at.x * 0.05);
      float broken = smoothstep(0.0, 0.8, sin(at.x * 0.027 - time * 0.25)) * (1.0 - smoothstep(0.6, 1.5, abs(under - trail)));
      c = mix(c, vec4(1.0, 1.0, 1.0, 0.96), max(foam, broken * 0.55));
      c.a *= clamp(under + 0.5, 0.0, 1.0);
      gl_FragColor = c;
    }`,
};
const tint = (hex: string) => new Color(hex);

function Water(props: SeaProps) {
  const { size } = useThree();
  const top = useRef<ShaderMaterial>(null);
  const front = useRef<ShaderMaterial>(null);
  const reach = reachOf(size.width);
  const deepest = size.height - props.surface;
  const surface = useMemo(() => ({ time: { value: 0 }, reach: { value: 1 } }), []);
  const body = useMemo(() => ({ time: { value: 0 }, reach: { value: 1 }, deepest: { value: 1 }, near: { value: tint("#9fcbea") }, far: { value: tint("#5b9fd0") } }), []);
  surface.reach.value = body.reach.value = reach;
  body.deepest.value = deepest;
  useFrame((_, seconds) => {
    if (props.still) return;
    for (const m of [top.current, front.current]) if (m) m.uniforms.time.value += Math.min(seconds, 0.05);
  });
  return (
    <>
      <mesh position={[0, 0, -500]}>
        <PlaneWithEdges width={size.width} from={0} to={reach} />
        <shaderMaterial ref={top} args={[{ ...surfaceShader, uniforms: surface }]} transparent side={DoubleSide} />
      </mesh>
      <mesh position={[0, 0, 60]}>
        <PlaneWithEdges width={size.width} from={reach * 0.2} to={-deepest} />
        <shaderMaterial ref={front} args={[{ ...bodyShader, uniforms: body }]} transparent depthWrite={false} side={DoubleSide} />
      </mesh>
    </>
  );
}

/** A flat rectangle whose own coordinates run from its left end and from the waterline. */
function PlaneWithEdges({ width, from, to }: { width: number; from: number; to: number }) {
  const points = useMemo(() => new Float32Array([0, from, 0, width, from, 0, width, to, 0, 0, to, 0]), [width, from, to]);
  return (
    <bufferGeometry key={`${width}|${from}|${to}`}>
      <bufferAttribute attach="attributes-position" args={[points, 3]} />
      <bufferAttribute attach="index" args={[new Uint16Array([0, 1, 2, 0, 2, 3]), 1]} />
    </bufferGeometry>
  );
}

function World(props: SeaProps) {
  const { size, camera, invalidate, gl } = useThree();
  const ready = useRef(false);
  const lean = useMemo(() => new Matrix4().set(1, 0, -LEAN.x, 0, 0, 1, -LEAN.y, 0, 0, 0, 1, 0, 0, 0, 0, 1), []);
  useFrame(() => {
    if (ready.current || gl.getContext().isContextLost()) return;
    ready.current = true;
    props.onReady(true);
  });
  // Phones may take the graphics memory away while the reader is in another app.
  useEffect(() => {
    const canvas = gl.domElement;
    const gone = () => {
      ready.current = false;
      props.onReady(false);
    };
    const back = () => invalidate();
    canvas.addEventListener("webglcontextlost", gone);
    canvas.addEventListener("webglcontextrestored", back);
    return () => {
      canvas.removeEventListener("webglcontextlost", gone);
      canvas.removeEventListener("webglcontextrestored", back);
    };
  }, [gl]);
  // One unit is one pixel, and the waterline is zero.
  useLayoutEffect(() => {
    Object.assign(camera, { left: 0, right: size.width, top: props.surface, bottom: props.surface - size.height, near: -1000, far: 1000 });
    camera.position.set(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  });
  return (
    <>
      <Water {...props} />
      <group matrixAutoUpdate={false} matrix={lean}>
        {props.bars.map((bar) => (
          <Block key={bar.id} bar={bar} props={props} />
        ))}
      </group>
    </>
  );
}

export default function Sea(props: SeaProps) {
  return (
    <Canvas flat linear legacy orthographic camera={{ manual: true }} dpr={[1, 2]} gl={{ alpha: true, antialias: true, powerPreference: "low-power" }} frameloop={!props.running ? "never" : props.still ? "demand" : "always"} style={{ position: "absolute", inset: 0, pointerEvents: "none" }} aria-hidden>
      <World {...props} />
    </Canvas>
  );
}
