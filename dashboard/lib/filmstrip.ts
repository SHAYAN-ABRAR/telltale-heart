/** The strip of small pictures on the timeline: the worker takes them, the page lays them out. */

import type { FrameIndex, Picture } from "./protocol";
import { evidence, type Finding } from "./types";

/** Height of the strip on the page, in CSS pixels. */
export const STRIP_HEIGHT = 60;
/** The pictures are enough to fill a strip of this width. */
const WIDEST = 1800;

/** Width of one picture in the strip. Extremely wide or tall ones are cropped. */
export const cellWidth = (aspect: number) => Math.round(STRIP_HEIGHT * Math.min(2.4, Math.max(0.5, aspect)));

/** When to take a picture: in the middle of equal parts of the video. */
export function stripTimes({ count, time, duration }: Pick<FrameIndex, "count" | "time" | "duration">, aspect: number): number[] {
  const parts = Math.min(count, Math.ceil(WIDEST / cellWidth(aspect)));
  const total = time[count - 1] + duration[count - 1] - time[0];
  return Array.from({ length: parts }, (_, i) => time[0] + ((i + 0.5) / parts) * total);
}

/** The picture nearest to a time. */
export const pictureAt = (pictures: Picture[], time: number): Picture | undefined =>
  pictures.reduce<Picture | undefined>(
    (best, picture) => (best && Math.abs(best.time - time) <= Math.abs(picture.time - time) ? best : picture),
    undefined,
  );

/** The pictures that show a finding. One of another frame, however near, would be no evidence. */
export const shotsOf = (finding: Pick<Finding, "from" | "twin">, time: Float64Array, pictures: Picture[]): { frame: number; image: string }[] =>
  evidence(finding).flatMap((frame) => {
    const picture = pictureAt(pictures, time[frame]);
    return picture && Math.abs(picture.time - time[frame]) < 1e-4 ? [{ frame, image: picture.image }] : [];
  });
