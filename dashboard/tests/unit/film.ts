/** Makes small films with a moving scene and camera noise, and measures them like the worker does. */

import { AREAS, AREA_SCALE, FrameMeter } from "@/lib/metrics";
import { PIXEL_COLUMNS, type Frames } from "@/lib/types";

export const WIDTH = 160;
export const HEIGHT = 90;
export type Plane = Uint8Array;

/** Repeatable random numbers (mulberry32), so that a test never fails by chance. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Options {
  frames?: number;
  /** Decides what the scene looks like. */
  scene?: number;
  /** Pixels the camera moves from one frame to the next. */
  speed?: number;
  /** Standard deviation of the camera noise, in levels. */
  noise?: number;
}

export function film({ frames = 120, scene = 1, speed = 2, noise = 2 }: Options = {}): Plane[] {
  const next = random(scene);
  const waves = Array.from({ length: 8 }, () => [0.02 + next() * 0.05, next() * 0.06, next() * 6.3, 8 + next() * 10]);
  const gauss = random(1000 + scene);
  return Array.from({ length: frames }, (_, i) => {
    const picture = new Float64Array(WIDTH * HEIGHT);
    for (const [fx, fy, phase, size] of waves)
      for (let k = 0; k < picture.length; k++)
        picture[k] += size * Math.sin(fx * ((k % WIDTH) + speed * i) + fy * Math.floor(k / WIDTH) + phase);
    // The exposure stays the same, whatever comes into view.
    const light = 128 - picture.reduce((a, b) => a + b) / picture.length;
    const clamped = Uint8ClampedArray.from(picture, (value) => {
      const grain = Math.sqrt(-2 * Math.log(1 - gauss())) * Math.cos(2 * Math.PI * gauss());
      return value + light + noise * grain;
    });
    return new Uint8Array(clamped.buffer);
  });
}

interface Stream {
  times?: number[];
  /** Frame numbers of the key frames. */
  keys?: number[];
}

export function measure(planes: Plane[], { times, keys = [0] }: Stream = {}): { frames: Frames; areas: Uint16Array } {
  const count = planes.length;
  const empty = () => new Float32Array(count);
  const frames: Frames = {
    count,
    measured: count,
    time: Float64Array.from(times ?? planes.map((_, i) => i / 30)),
    duration: new Float64Array(count).fill(1 / 30),
    bytes: new Uint32Array(count).fill(5000),
    key: Uint8Array.from(planes, (_, i) => Number(keys.includes(i))),
    brightness: empty(),
    change: empty(),
    jump: empty(),
    noise: empty(),
    blockiness: empty(),
  };
  const areas = new Uint16Array(count * AREAS);
  const meter = new FrameMeter(WIDTH, HEIGHT);
  planes.forEach((plane, i) => {
    const values = meter.measure(plane);
    for (const column of PIXEL_COLUMNS) frames[column][i] = values[column];
    areas.set(meter.areas.map((value) => value * AREA_SCALE), i * AREAS);
  });
  return { frames, areas };
}
