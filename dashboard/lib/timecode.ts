/**
 * Timecode from the real time of each frame, so that it also holds for videos with a variable
 * frame rate. The last pair counts the frames since the last full second.
 */

/** Times are often rounded to milliseconds, which must not push a frame into the last second. */
const ROUNDING = 0.001;

/** The first frame that starts at `seconds` or later. */
export function firstAt(time: Float64Array, seconds: number): number {
  let low = 0;
  let high = time.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (time[middle] < seconds) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The frame that is on screen at `seconds`. */
export const frameAt = (time: Float64Array, seconds: number): number =>
  Math.max(0, firstAt(time, seconds + ROUNDING) - 1);

export function timecode(time: Float64Array, frame: number): string {
  if (!time.length) return "00:00:00:00";
  const start = time[0];
  const second = Math.floor(time[frame] - start + ROUNDING);
  const frames = frame - firstAt(time, start + second - ROUNDING);
  return [Math.floor(second / 3600), Math.floor(second / 60) % 60, second % 60, frames]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}
