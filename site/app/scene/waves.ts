/**
 * The sea of the opening scene: rows of waves, one behind the other. The graphics card draws them, and so does the flat version
 * that shows until then, so both read the same numbers here.
 */
import { range } from "es-toolkit";

/** Rows of waves, counted from the one that washes against the blocks to the one at the horizon. */
export const ROWS = 5;

/** How high the water behind the blocks reaches, for a scene this wide. In pixels, like everything here. */
export const reachOf = (width: number) => Math.min(66, Math.max(40, width / 20));

interface Row {
  /** Where its troughs lie, and how far its crests rise above them. */
  low: number;
  high: number;
  /** Radians for every pixel and second, of the wave itself and of the longer swell that carries it. */
  waves: readonly [turn: number, speed: number, start: number][];
}

/** The front row never dips below zero, which is what was paid: the water laps at the blocks and leaves none of them in the air. */
export const rows = (reach: number): Row[] =>
  range(ROWS).map((i) => {
    const away = i / (ROWS - 1);
    // Rows get lower, shorter, slower and closer together towards the horizon.
    const high = reach * (0.25 - 0.1 * away);
    return {
      low: (reach - high) * (1 - (1 - away) ** 1.25),
      high,
      waves: [
        [0.031 + 0.03 * away, 0.8 - 0.35 * away, i * 2.1],
        [0.0117 + 0.008 * away, 0.33 - 0.12 * away, i * 4.7],
      ],
    };
  });

/** Peaked at the top and flat at the bottom, as waves are. */
const wave = (x: number, time: number, [turn, speed, start]: Row["waves"][number]) => (0.5 + 0.5 * Math.sin(x * turn - time * speed + start)) ** 2.5;
export const heightAt = ({ low, high, waves: [short, long] }: Row, x: number, time = 0) => low + high * (0.62 * wave(x, time, short) + 0.38 * wave(x, time, long));

const float = (n: number) => n.toFixed(6);
/** The same heights for the graphics card: `crest0` and so on, each a function of the place. Needs uniforms `reach` and `time`. */
export const crests: string =
  "float wave(float at) { float h = 0.5 + 0.5 * sin(at); return h * h * sqrt(h); }\n" +
  rows(1)
    .map(({ low, high, waves: [short, long] }, i) => {
      const part = ([turn, speed, start]: Row["waves"][number]) => `wave(x * ${float(turn)} - time * ${float(speed)} + ${float(start)})`;
      return `float crest${i}(float x) { return reach * (${float(low)} + ${float(high)} * (0.62 * ${part(short)} + 0.38 * ${part(long)})); }`;
    })
    .join("\n");

/** From the front row to the horizon, as red, green and blue between 0 and 1. */
const near = [0.4, 0.66, 0.86];
const far = [0.84, 0.92, 0.97];
export const shades = range(ROWS).map((i) => near.map((n, k) => n + (far[k] - n) * (i / (ROWS - 1)) ** 0.8));

/** The outline of a row's crest over a scene this wide, as it stands before anything moves, with the waterline at zero. */
export const outline = (row: Row, width: number): string => range(-8, width + 16, 8).map((x) => `${x} ${(-heightAt(row, x)).toFixed(1)}`).join("L");
export const css = (shade: readonly number[]) => `rgb(${shade.map((n) => Math.round(n * 255)).join(" ")})`;
