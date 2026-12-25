import { describe, expect, test } from "vitest";
import { cellWidth, pictureAt, shotsOf, stripTimes } from "@/lib/filmstrip";
import { evidence } from "@/lib/types";

const index = (count: number, step = 1 / 30, start = 0) => ({
  count,
  time: Float64Array.from({ length: count }, (_, i) => start + i * step),
  duration: new Float64Array(count).fill(step),
});

describe("the times of the pictures", () => {
  test("lie in the middle of equal parts, also if the video starts before 0", () => {
    const times = stripTimes(index(300, 1 / 30, -1), 16 / 9);
    const part = 10 / times.length;
    expect(times[0]).toBeCloseTo(-1 + part / 2, 9);
    expect(times.at(-1)).toBeCloseTo(9 - part / 2, 9);
  });
  test("are never more than the frames, and more for tall pictures than for wide ones", () => {
    expect(stripTimes(index(1), 16 / 9)).toHaveLength(1);
    expect(stripTimes(index(5), 16 / 9)).toHaveLength(5);
    expect(stripTimes(index(900), 9 / 16).length).toBeGreaterThan(2 * stripTimes(index(900), 16 / 9).length);
  });
});

test("a picture in the strip is neither a sliver nor wider than a few fingers", () => {
  expect(cellWidth(1 / 10)).toBeGreaterThan(20);
  expect(cellWidth(10)).toBeLessThan(150);
});

test("a place shows the nearest picture, whatever order they came in", () => {
  const pictures = [5, 1, 3].map((time) => ({ time, image: `at ${time}` }));
  expect([0, 1.9, 2.1, 4.2, 9].map((time) => pictureAt(pictures, time)?.time)).toEqual([1, 1, 3, 5, 5]);
  expect(pictureAt([], 1)).toBeUndefined();
});

test("a finding is shown by the frame before it and its first one, or by the frame it repeats", () => {
  const finding = { level: "flag", title: "", detail: "", from: 80, to: 119 } as const;
  expect(evidence(finding)).toEqual([79, 80]);
  expect(evidence({ ...finding, twin: 20 })).toEqual([20, 80]);
  expect(evidence({ ...finding, from: 0 })).toEqual([0]);
});

describe("the pictures of a finding", () => {
  const time = Float64Array.from({ length: 10 }, (_, i) => i / 30);
  const taken = (...frames: number[]) => frames.map((frame) => ({ time: time[frame], image: `picture ${frame}` }));

  test("are the frame before it and its first one", () => {
    expect(shotsOf({ from: 5 }, time, taken(2, 4, 5))).toEqual([
      { frame: 4, image: "picture 4" },
      { frame: 5, image: "picture 5" },
    ]);
  });

  test("are the earlier footage and its first frame, if it is a repeat", () => {
    expect(shotsOf({ from: 5, twin: 2 }, time, taken(2, 4, 5)).map(({ frame }) => frame)).toEqual([2, 5]);
  });

  test("are never those of a frame nearby", () => {
    expect(shotsOf({ from: 5 }, time, taken(3, 6))).toEqual([]);
    expect(shotsOf({ from: 0 }, time, taken(0)).map(({ frame }) => frame)).toEqual([0]);
  });
});
