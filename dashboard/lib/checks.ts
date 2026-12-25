/** The checks in the order they are shown, with what each one looks at and where its limits are. */

import type { Check, CheckId } from "./types";

export const CHECKS: { id: CheckId; title: string; about: string }[] = [
  {
    id: "signature",
    title: "File type",
    about: "Compares the ending of the file name with the first bytes of the content.",
  },
  {
    id: "software",
    title: "Device and software",
    about:
      "Looks for the names that cameras, editing programs and encoders leave in the metadata. Metadata is easy to remove or forge, so a clean result proves little.",
  },
  {
    id: "dates",
    title: "Dates",
    about:
      "Compares the dates for recording, writing and finishing the file. A camera sets them within minutes of each other.",
  },
  {
    id: "timing",
    title: "Frame timing",
    about:
      "Looks for gaps between the times of the frames, and for frames from before the start, which players hide. Both are left when a video is cut without encoding it again. A busy camera or a bad connection leaves gaps too.",
  },
  {
    id: "keyframes",
    title: "Key frame rhythm",
    about:
      "Most cameras store a full picture at fixed intervals. A piece that was joined without encoding again breaks this rhythm.",
  },
  {
    id: "jumps",
    title: "Cuts and jumps",
    about:
      "Looks for frames where the picture changes far more than around them. If the scene stays the same, frames were probably removed, inserted or replaced. Where little moves, a cut leaves no jump and stays unnoticed.",
  },
  {
    id: "repeats",
    title: "Repeated footage",
    about:
      "Looks for moving sections that show up twice, as when a loop covers something up. Instant replays look the same.",
  },
  {
    id: "grain",
    title: "Grain",
    about:
      "The fine grain of a camera changes slowly. A section with other grain was often processed separately. Platforms that encode a video in pieces can leave such steps too.",
  },
  {
    id: "frozen",
    title: "Frozen frames",
    about:
      "Looks for a picture that stops from one frame to the next, although the video moves before and after. Title cards and dropped frames look the same.",
  },
  {
    id: "conversion",
    title: "Frame rate",
    about:
      "Looks for copies at a fixed interval. They are left when a video gets a higher frame rate, which cameras don't do.",
  },
];

/** The deciding number next to its limit, for the checks that have one. */
export const measurement = ({ value, limit, suspicious, unit }: Omit<Check, "findings">): string =>
  value === null || limit === null
    ? ""
    : `Measured ${value} ${unit}. Suspicious ${suspicious === "above" ? "from" : "up to"} ${limit}.`;
