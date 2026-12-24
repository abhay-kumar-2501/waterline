/**
 * The 3D view of every tax lot.
 *
 * Kept at 60 fps by: one instanced draw call for all lots, flat typed arrays
 * instead of per-lot objects, slab-test picking instead of a mesh raycast,
 * rendering only when something moves, and lowering the pixel ratio if frames
 * run long.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Book } from "../api";
import {
  bookLayout, DEPTH, depthOf, gains, householdLayout, pick, pitchFor, ranking, SPAN, STAGE, states,
  type Bars, type Show, type Slot,
} from "./layout";
import { COLORS, type LotState } from "./palette";

const INK = "#14212b";
const PAPER = "#f4f7f9";
const MORPH_MS = 750;
const MARKS: [number, string][] = [[30, "30 days: wash-sale window"], [365, "1 year: long-term"], [1825, "5 years"]];

export interface Hover {
  lot: number;
  household: number;
  symbol: string;
  gain: number;
  state: LotState;
  age: number | null;
  x: number;
  y: number;
}
interface Events {
  onHover(h: Hover | null): void;
  onPick(household: number): void;
  onFrames(fps: number): void;
}

const ease = (t: number) => 1 - (1 - t) ** 3;

export class WaterlineScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400);
  private controls: OrbitControls;
  private mesh: THREE.InstancedMesh | null = null;
  private highlight: THREE.LineSegments;
  private labels: HTMLDivElement;
  private resize: ResizeObserver;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  private book: Book | null = null;
  private prices: (number | null)[] = [];
  private gain: Float64Array = new Float64Array();
  private state: LotState[] = [];
  private rank: number[] = [];
  private from: Bars | null = null;
  private to: Bars | null = null;
  private now: Bars | null = null;
  private slots: Slot[] = [];
  private selected: number | null = null;
  private showing: Show = "losses";

  private morph = { start: 0, active: false, camFrom: new THREE.Vector3(), camTo: new THREE.Vector3(),
    lookFrom: new THREE.Vector3(), lookTo: new THREE.Vector3(), moveCamera: false };
  private frame = 0;
  private pointer: { x: number; y: number } | null = null;
  private down: { x: number; y: number } | null = null;
  private hovered = -1;
  private last = 0;
  private spans: number[] = [];

  constructor(private host: HTMLElement, private events: Events) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color(PAPER);
    host.appendChild(this.renderer.domElement);
    this.labels = document.createElement("div");
    this.labels.className = "scene-labels";
    this.labels.setAttribute("aria-hidden", "true");
    host.appendChild(this.labels);

    this.scene.add(new THREE.HemisphereLight("#ffffff", "#9fb4c2", 2.1));
    const sun = new THREE.DirectionalLight("#fff6e4", 1.9);
    sun.position.set(-20, 34, 30);
    this.scene.add(sun);
    this.addWater();

    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: INK }),
    );
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.reduced;
    this.controls.dampingFactor = 0.12;
    this.controls.minPolarAngle = Math.PI * 0.18;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.minAzimuthAngle = -Math.PI * 0.42;
    this.controls.maxAzimuthAngle = Math.PI * 0.42;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 170;
    this.controls.addEventListener("change", this.invalidate);
    this.controls.addEventListener("start", () => (this.morph.moveCamera = false));

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerleave", this.onLeave);
    el.addEventListener("pointerdown", (e) => (this.down = { x: e.clientX, y: e.clientY }));
    el.addEventListener("pointerup", this.onUp);

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  private addWater(): void {
    const width = STAGE + 6;
    const sheet = new THREE.Mesh(
      new THREE.PlaneGeometry(width, DEPTH + 2),
      new THREE.MeshBasicMaterial({ color: "#8fbcd6", transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }),
    );
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.z = -DEPTH / 2;
    sheet.renderOrder = 2;
    this.scene.add(sheet);
    const window30 = new THREE.Mesh(
      new THREE.PlaneGeometry(width, -depthOf(30)),
      new THREE.MeshBasicMaterial({ color: COLORS.locked, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }),
    );
    window30.rotation.x = -Math.PI / 2;
    window30.position.set(0, 0.01, depthOf(30) / 2);
    window30.renderOrder = 3;
    this.scene.add(window30);
    const points: number[] = [];
    for (const [age] of [[0], ...MARKS] as [number][]) points.push(-width / 2, 0, depthOf(age), width / 2, 0, depthOf(age));
    const lines = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    this.scene.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: "#5f8296", transparent: true, opacity: 0.75 })));
  }

  setBook(book: Book): void {
    const keep = this.selected === null ? null : this.book?.households[this.selected]?.id;
    const first = !this.book;
    this.book = book;
    this.prices = [...book.prices];
    const n = book.lots.id.length;
    if (!this.mesh || this.mesh.instanceMatrix.count !== n) {
      if (this.mesh) {
        this.scene.remove(this.mesh);
        this.mesh.geometry.dispose();
        (this.mesh.material as THREE.Material).dispose();
        this.mesh.dispose();
      }
      const box = new THREE.BoxGeometry(1, 1, 1);
      box.translate(0, 0.5, 0);
      this.mesh = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial(), Math.max(n, 1));
      this.mesh.count = n;
      this.mesh.frustumCulled = false;
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(this.mesh);
      this.from = this.to = this.now = null;
    }
    this.rank = ranking(book);
    const index = keep ? book.households.findIndex((h) => h.id === keep) : -1;
    this.selected = index >= 0 ? index : null;
    this.recompute(!first);
  }

  setPrices(update: Record<string, number>): void {
    if (!this.book) return;
    let changed = false;
    this.book.symbols.forEach((s, i) => {
      if (s in update && update[s] !== this.prices[i]) (this.prices[i] = update[s]), (changed = true);
    });
    if (changed) this.recompute(true);
  }

  select(household: string | null): void {
    const index = household && this.book ? this.book.households.findIndex((h) => h.id === household) : -1;
    const next = index >= 0 ? index : null;
    if (next === this.selected) return;
    this.selected = next;
    this.recompute(true, true);
  }

  show(what: Show): void {
    if (what === this.showing) return;
    this.showing = what;
    if (this.book && this.selected === null) this.recompute(true, true);
  }

  private recompute(animate: boolean, moveCamera = false): void {
    const book = this.book!;
    this.gain = gains(book, this.prices);
    this.state = states(book, this.gain);
    const base = bookLayout(book, this.gain, this.rank, this.showing);
    if (this.selected === null) {
      this.to = base;
      this.slots = [];
    } else {
      const view = householdLayout(book, this.gain, this.selected, base);
      this.to = view.bars;
      this.slots = view.slots;
    }
    const tint = new THREE.Color();
    for (let i = 0; i < this.state.length; i++) this.mesh!.setColorAt(i, tint.set(COLORS[this.state[i]]));
    if (this.mesh!.instanceColor) this.mesh!.instanceColor.needsUpdate = true;
    this.buildLabels();
    if (this.now && animate && !this.reduced) {
      this.from = copyBars(this.now);
      this.morph.start = performance.now();
      this.morph.active = true;
      this.morph.moveCamera = moveCamera;
      this.morph.camFrom.copy(this.camera.position);
      this.morph.camTo.copy(this.home());
      this.morph.lookFrom.copy(this.controls.target);
      this.morph.lookTo.copy(this.focus());
    } else {
      this.now = copyBars(this.to);
      this.morph.active = false;
      this.goHome();
      this.writeMatrices();
    }
    this.setHover(-1);
    this.invalidate();
  }

  /** Look at the middle of whatever the current bars reach. */
  private focus(): THREE.Vector3 {
    return new THREE.Vector3(0, this.to ? (this.to.top + this.to.bottom) / 2 : 0, -DEPTH * 0.3);
  }

  /**
   * With all lots drawn the camera sits almost level with the water, so gains
   * rise and losses hang without covering each other. With fewer bars it can sit
   * higher and show holding periods.
   */
  private home(): THREE.Vector3 {
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const fitWidth = (STAGE + 7) / 2 / (half * this.camera.aspect) + DEPTH * 0.3;
    const distance = Math.max(fitWidth, (SPAN + 9) / 2 / half + DEPTH * 0.3);
    const lift = this.selected !== null ? 0.24 : this.showing === "all" ? 0.085 : 0.4;
    return new THREE.Vector3(0, distance * lift, distance * Math.sqrt(1 - lift * lift)).add(this.focus());
  }

  private goHome(): void {
    this.controls.target.copy(this.focus());
    this.camera.position.copy(this.home());
  }

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (!this.morph.active) this.goHome();
    else this.morph.camTo.copy(this.home());
    this.invalidate();
  }

  resetView(): void {
    this.morph.moveCamera = false;
    this.goHome();
    this.invalidate();
  }

  private invalidate = (): void => {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  };

  private tick = (t: number): void => {
    this.frame = 0;
    if (this.morph.active) {
      const k = Math.min((t - this.morph.start) / MORPH_MS, 1);
      const e = ease(Math.max(k, 0));
      mixBars(this.now!, this.from!, this.to!, e);
      if (this.morph.moveCamera) {
        this.camera.position.lerpVectors(this.morph.camFrom, this.morph.camTo, e);
        this.controls.target.lerpVectors(this.morph.lookFrom, this.morph.lookTo, e);
      }
      this.writeMatrices();
      if (k >= 1) this.morph.active = false;
      this.invalidate();
    }
    this.controls.update(); // emits "change", and so another frame, while damping
    if (this.pointer) this.updateHover();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
    this.measure(t);
  };

  /** Frame time while moving; idle gaps between on-demand frames are ignored. */
  private measure(t: number): void {
    const gap = t - this.last;
    this.last = t;
    if (gap <= 0 || gap > 120) return;
    this.spans.push(gap);
    if (this.spans.length < 30) return;
    const typical = this.spans.sort((a, b) => a - b)[15];
    this.spans = [];
    this.events.onFrames(Math.round(1000 / typical));
    const ratio = this.renderer.getPixelRatio();
    if (typical > 18 && ratio > 1) {
      this.renderer.setPixelRatio(Math.max(1, ratio - 0.25));
      this.invalidate();
    }
  }

  private writeMatrices(): void {
    const b = this.now!;
    const m = this.mesh!.instanceMatrix.array as Float32Array;
    for (let i = 0, o = 0; i < b.h.length; i++, o += 16) {
      m[o] = b.w[i];
      // A loss hangs below the water: move its base down rather than flip the box,
      // because a negative scale would invert its lighting.
      m[o + 5] = b.w[i] > 0 ? Math.max(Math.abs(b.h[i]), 0.02) : 0;
      m[o + 13] = Math.min(b.h[i], 0);
      m[o + 10] = b.w[i];
      m[o + 12] = b.x[i];
      m[o + 14] = b.z[i];
      m[o + 15] = 1;
    }
    this.mesh!.instanceMatrix.needsUpdate = true;
  }

  private onMove = (e: PointerEvent): void => {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    this.invalidate();
  };
  private onLeave = (): void => {
    this.pointer = null;
    this.setHover(-1);
    this.invalidate();
  };
  private onUp = (e: PointerEvent): void => {
    const still = this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5;
    this.down = null;
    if (still && this.hovered >= 0 && this.selected === null) this.events.onPick(this.book!.lots.household[this.hovered]);
  };

  private ray = new THREE.Raycaster();
  private updateHover(): void {
    if (!this.now || this.morph.active || this.down) return;
    const { clientWidth: w, clientHeight: h } = this.host;
    this.ray.setFromCamera(new THREE.Vector2((this.pointer!.x / w) * 2 - 1, 1 - (this.pointer!.y / h) * 2), this.camera);
    const { origin: o, direction: d } = this.ray.ray;
    const pad = this.selected === null ? 0.04 : 0.15;
    this.setHover(pick(this.now, [o.x, o.y, o.z], [d.x, d.y, d.z], pad));
  }

  private setHover(i: number): void {
    const el = this.renderer.domElement;
    if (i < 0) {
      if (this.hovered >= 0) this.events.onHover(null);
      this.hovered = -1;
      this.highlight.visible = false;
      el.style.cursor = "grab";
      return;
    }
    this.hovered = i;
    const { lots, symbols } = this.book!;
    const b = this.now!;
    this.highlight.visible = true;
    this.highlight.position.set(b.x[i], b.h[i] / 2, b.z[i]);
    this.highlight.scale.set(b.w[i] * 1.12, Math.abs(b.h[i]) + 0.1, b.w[i] * 1.12);
    el.style.cursor = this.selected === null ? "pointer" : "grab";
    this.events.onHover({
      lot: i, household: lots.household[i], symbol: symbols[lots.symbol[i]], gain: this.gain[i], state: this.state[i],
      age: lots.age[i], x: this.pointer!.x, y: this.pointer!.y,
    });
  }

  private anchors: { el: HTMLSpanElement; at: THREE.Vector3; side: "left" | "center"; line?: 0 | 1; width: number }[] = [];
  private buildLabels(): void {
    const add = (text: string, at: THREE.Vector3, className: string, side: "left" | "center", line?: 0 | 1) => {
      const el = document.createElement("span");
      el.textContent = text;
      el.className = className;
      this.labels.appendChild(el);
      this.anchors.push({ el, at, side, line, width: el.offsetWidth });
    };
    this.labels.replaceChildren();
    this.anchors = [];
    const edge = STAGE / 2 + 3;
    for (const [age, text] of MARKS) add(text, new THREE.Vector3(-edge, 0, depthOf(age)), "mark", "left");
    const floor = this.to!.bottom - 1.4; // below the deepest bar, so labels never cover one
    if (this.selected !== null) {
      const pitch = this.slots.length > 1 ? this.slots[1].x - this.slots[0].x : 5;
      this.slots.forEach((s, k) => {
        const line = pitch < 3 && k % 2 ? 1 : 0; // two lines when columns are tight
        add(this.book!.symbols[s.symbol], new THREE.Vector3(s.x, floor - 1.6 * line, s.z), "ticker", "center", line);
      });
    } else if (this.rank.length > 6) {
      const x = -((this.rank.length - 1) / 2) * pitchFor(this.rank.length);
      add("Households ranked by dollars at stake, highest first", new THREE.Vector3(x, floor, 0), "note", "left");
    }
  }

  private spot = new THREE.Vector3();
  private placeLabels(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    let lastMark = Infinity;
    let firstLine = 0;
    const last = [{ x: Infinity, width: 0 }, { x: Infinity, width: 0 }];
    for (const { el, at, side, line, width } of this.anchors) {
      this.spot.copy(at).project(this.camera);
      const x = ((this.spot.x + 1) / 2) * w;
      // Tickers take their x from the bars' depth but share one baseline.
      if (line !== undefined) this.spot.set(0, at.y, 0).project(this.camera);
      let y = ((1 - this.spot.y) / 2) * h;
      if (line === 0) firstLine = y;
      else if (line === 1) y = Math.max(y, firstLine + 19); // one label height
      let shown = this.spot.z < 1 && y > 0 && y < h && !this.morph.active;
      if (el.className === "mark") {
        // Near water level the depth lines bunch up; drop labels that would collide.
        if (Math.abs(lastMark - y) < 17) shown = false;
        else lastMark = y;
      }
      if (line !== undefined && shown) {
        // On a narrow screen, drop a ticker that would run into its neighbor.
        if (Math.abs(x - last[line].x) < (width + last[line].width) / 2) shown = false;
        else last[line] = { x, width };
      }
      el.style.opacity = shown ? "1" : "0";
      el.style.transform = `translate(${Math.max(x, side === "left" ? 12 : 0).toFixed(1)}px, ${y.toFixed(1)}px) translate(${side === "center" ? "-50%" : "0"}, -50%)`;
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}

const copyBars = (b: Bars): Bars => ({ x: b.x.slice(), z: b.z.slice(), h: b.h.slice(), w: b.w.slice(), top: b.top, bottom: b.bottom });

function mixBars(out: Bars, a: Bars, b: Bars, t: number): void {
  for (const k of ["x", "z", "h", "w"] as const) {
    const [o, p, q] = [out[k], a[k], b[k]];
    for (let i = 0; i < o.length; i++) o[i] = p[i] + (q[i] - p[i]) * t;
  }
}
