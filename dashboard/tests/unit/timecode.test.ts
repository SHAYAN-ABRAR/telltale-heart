import { expect, test } from "vitest";
import { frameAt, timecode } from "@/lib/timecode";

const steady = (rate: number, count: number, start = 0) => Float64Array.from({ length: count }, (_, i) => start + i / rate);

test("counts the frames since the last full second", () => {
  const time = steady(30, 200_000);
  expect(timecode(time, 0)).toBe("00:00:00:00");
  expect(timecode(time, 29)).toBe("00:00:00:29");
  expect(timecode(time, 30)).toBe("00:00:01:00");
  expect(timecode(time, 30 * 3725 + 7)).toBe("01:02:05:07");
});

test("starts at the first frame, whenever that is", () => {
  expect(timecode(steady(25, 100, 7.3), 26)).toBe("00:00:01:01");
  expect(timecode(steady(25, 100, -0.4), 25)).toBe("00:00:01:00");
});

test("holds for a variable rate and for times that are rounded to milliseconds", () => {
  const time = Float64Array.of(0, 0.5, 0.9, 1.2, 1.25, 2.8, 4.1);
  expect([...time.keys()].map((i) => timecode(time, i).slice(6))).toEqual(["00:00", "00:01", "00:02", "01:00", "01:01", "02:00", "04:00"]);
  const rounded = steady(30, 100).map((seconds) => Math.floor(1000 * seconds) / 1000);
  expect(timecode(rounded, 90)).toBe("00:00:03:00");
});

test("finds the frame that is on screen at a time", () => {
  const time = steady(30, 100);
  expect(frameAt(time, -1)).toBe(0);
  expect(frameAt(time, 0.05)).toBe(1);
  expect(frameAt(time, time[42])).toBe(42);
  expect(frameAt(time, 1000)).toBe(99);
});
