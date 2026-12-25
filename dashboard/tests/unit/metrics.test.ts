import { expect, test } from "vitest";
import { FrameMeter } from "@/lib/metrics";
import { film, HEIGHT, random, WIDTH } from "./film";

const measureOne = (plane: Uint8Array, stride?: number) => new FrameMeter(WIDTH, HEIGHT).measure(plane, stride);
const fill = (value: (x: number, y: number) => number) =>
  Uint8Array.from({ length: WIDTH * HEIGHT }, (_, i) => value(i % WIDTH, Math.floor(i / WIDTH)));

test("an exact copy has no change, a brighter picture is no new content", () => {
  const meter = new FrameMeter(WIDTH, HEIGHT);
  const [plane] = film({ frames: 1 });
  // The first frame has nothing to differ from.
  for (let i = 0; i < 2; i++) expect(meter.measure(plane)).toMatchObject({ change: 0, jump: 0 });
  const brighter = meter.measure(plane.map((value) => value + 10));
  expect(brighter.change).toBeCloseTo(10, 5);
  expect(brighter.jump).toBeCloseTo(0, 3);
});

test("brightness is the mean of the plane", () => {
  expect(measureOne(fill((x) => (x < WIDTH / 2 ? 40 : 80))).brightness).toBeCloseTo(60, 5);
});

test("the grain is the standard deviation of the noise", () => {
  for (const noise of [1.5, 4]) {
    const { noise: measured } = measureOne(film({ frames: 1, noise })[0]);
    expect(Math.abs(measured - noise) / noise).toBeLessThan(0.1);
  }
});

test("blocks show up only on the grid of the codec", () => {
  const next = random(3);
  const levels = Array.from({ length: 21 * 13 }, () => 100 + next() * 20);
  const noise = Array.from({ length: WIDTH * HEIGHT }, () => next() * 4);
  const blocks = (shift: number) =>
    fill((x, y) => levels[((x + shift) >> 3) + 21 * ((y + shift) >> 3)] + noise[x + y * WIDTH]);
  expect(measureOne(blocks(0)).blockiness).toBeGreaterThan(2);
  expect(measureOne(film({ frames: 1 })[0]).blockiness).toBeCloseTo(1, 1);
  // A cropped picture starts inside a block.
  expect(new FrameMeter(WIDTH, HEIGHT, 3, 3).measure(blocks(3)).blockiness).toBeGreaterThan(2);
  expect(measureOne(blocks(3)).blockiness).toBeLessThan(1);
});

test("the padding at the end of each row is ignored", () => {
  const [plane] = film({ frames: 1 });
  const stride = WIDTH + 32;
  const padded = new Uint8Array(stride * HEIGHT).fill(255);
  for (let y = 0; y < HEIGHT; y++) padded.set(plane.subarray(y * WIDTH, (y + 1) * WIDTH), y * stride);
  expect(measureOne(padded, stride)).toEqual(measureOne(plane));
});
