/**
 * The 3D part of the opening scene.
 *
 * Blocks are drawn in an oblique projection, like a technical drawing: front faces keep their true height, so
 * they can be compared, while tops and sides lean away. The water is one sheet seen from the front, with its
 * surface running back behind the blocks.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { BoxGeometry, BufferAttribute, Color, DoubleSide, Matrix4, type Mesh, type ShaderMaterial } from "three";
import { color } from "../design.ts";
import { heightOf, type Bar } from "./layout.ts";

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

const surfaceShader = {
  vertexShader: `
    varying vec2 at;
    void main() {
      at = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform float time;
    uniform float back;
    uniform vec3 near;
    uniform vec3 far;
    uniform vec3 light;
    varying vec2 at;
    void main() {
      float depth = at.y / back;
      // Far edge: a low swell instead of a ruled line.
      float swell = 0.86 + 0.07 * sin(at.x * 0.011 + time * 0.55) + 0.05 * sin(at.x * 0.027 - time * 0.4);
      if (depth > swell) discard;
      // Glints: thin, drifting, closer together towards the back.
      float rows = at.y * (0.55 + 0.5 * depth) + 1.6 * sin(at.x * 0.03 + time * 0.7) + 1.1 * sin(at.x * 0.071 - time * 0.9);
      float glint = smoothstep(0.93, 1.0, sin(rows)) * smoothstep(-0.2, 0.9, sin(at.x * 0.019 + time * 0.25 + at.y * 0.4));
      vec3 c = mix(near, far, depth);
      gl_FragColor = vec4(mix(c, light, glint * 0.85), 0.93);
    }`,
};
const bodyShader = {
  vertexShader: surfaceShader.vertexShader,
  fragmentShader: `
    uniform float time;
    uniform float deepest;
    uniform vec3 near;
    uniform vec3 far;
    varying vec2 at;
    void main() {
      float depth = -at.y / deepest;
      // Light that has come through the surface, fading with depth.
      float a = sin(at.x * 0.021 + time * 0.35 + 1.3 * sin(at.y * 0.03 + time * 0.2));
      float b = sin(at.x * 0.034 - time * 0.28 + 1.1 * sin(at.y * 0.024 - time * 0.25));
      float light = pow(max(0.0, 1.0 - abs(a + b) * 0.8), 3.0) * exp(-depth * 3.2);
      gl_FragColor = vec4(mix(near, far, depth) + light * 0.12, 0.36);
    }`,
};
const tint = (hex: string) => new Color(hex);

function Water(props: SeaProps) {
  const { size } = useThree();
  const top = useRef<ShaderMaterial>(null);
  const front = useRef<ShaderMaterial>(null);
  const back = Math.min(46, size.width / 18);
  const deepest = size.height - props.surface;
  const surface = useMemo(() => ({ time: { value: 0 }, back: { value: 1 }, near: { value: tint("#a9d0ec") }, far: { value: tint("#d9ebf7") }, light: { value: tint("#ffffff") } }), []);
  const body = useMemo(() => ({ time: { value: 0 }, deepest: { value: 1 }, near: { value: tint("#9fcbea") }, far: { value: tint("#5b9fd0") } }), []);
  surface.back.value = back;
  body.deepest.value = deepest;
  useFrame((_, seconds) => {
    if (props.still) return;
    for (const m of [top.current, front.current]) if (m) m.uniforms.time.value += Math.min(seconds, 0.05);
  });
  return (
    <>
      <mesh position={[0, 0, -500]}>
        <PlaneWithEdges width={size.width} height={back} />
        <shaderMaterial ref={top} args={[{ ...surfaceShader, uniforms: surface }]} transparent side={DoubleSide} />
      </mesh>
      <mesh position={[0, 0, 60]}>
        <PlaneWithEdges width={size.width} height={-deepest} />
        <shaderMaterial ref={front} args={[{ ...bodyShader, uniforms: body }]} transparent depthWrite={false} side={DoubleSide} />
      </mesh>
      <mesh position={[size.width / 2, 0, 61]}>
        <planeGeometry args={[size.width, 1.5]} />
        <meshBasicMaterial color={color.deep} />
      </mesh>
    </>
  );
}

/** A flat rectangle whose own coordinates run from its left end and from the waterline. */
function PlaneWithEdges({ width, height }: { width: number; height: number }) {
  const points = useMemo(() => new Float32Array([0, 0, 0, width, 0, 0, width, height, 0, 0, height, 0]), [width, height]);
  return (
    <bufferGeometry key={`${width}|${height}`}>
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
