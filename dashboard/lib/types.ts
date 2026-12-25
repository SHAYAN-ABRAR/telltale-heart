/** What the audit measures and concludes. Everything here is computed from the file itself. */

/**
 * `verified`: measured and within its limit. `notice`: worth knowing, but common in untouched files.
 * `anomaly`: the file is not as a camera leaves it. `flag`: the picture itself shows an edit.
 * `skipped`: could not be judged; the summary says why.
 */
export type Level = "verified" | "notice" | "anomaly" | "flag" | "skipped";

export type CheckId =
  | "signature"
  | "software"
  | "dates"
  | "timing"
  | "keyframes"
  | "jumps"
  | "repeats"
  | "grain"
  | "frozen"
  | "conversion";

/** One event at an exact place. Frame numbers start at 0, and `to` is included. */
export interface Finding {
  level: "notice" | "anomaly" | "flag";
  title: string;
  detail: string;
  from: number;
  to: number;
  /** First frame of the earlier footage, if this is a repeat of it. */
  twin?: number;
}

/** The frames that show a finding best: the one before it, or the one it repeats, and its own first one. */
export const evidence = ({ from, twin = from - 1 }: Pick<Finding, "from" | "twin">): number[] => [twin, from].filter((frame) => frame >= 0);

export interface Check {
  id: CheckId;
  level: Level;
  /** One sentence with the measured result. */
  summary: string;
  /** The number that decides, the limit it is held against, and what both count. */
  value: number | null;
  limit: number | null;
  /** On which side of the limit a value is suspicious. */
  suspicious: "above" | "below";
  unit: string;
  findings: Finding[];
}

/** One entry per frame in every column, in the order the frames are shown. */
export interface Frames {
  count: number;
  /** How many frames, counted from the first one, have had their pixels measured. */
  measured: number;
  /** Seconds, exactly as stored in the file. */
  time: Float64Array;
  duration: Float64Array;
  bytes: Uint32Array;
  /** 1 for key frames, which are stored without reference to other frames. */
  key: Uint8Array;
  brightness: Float32Array;
  change: Float32Array;
  jump: Float32Array;
  noise: Float32Array;
  blockiness: Float32Array;
}

export const PIXEL_COLUMNS = ["brightness", "change", "jump", "noise", "blockiness"] as const;
export type PixelColumn = (typeof PIXEL_COLUMNS)[number];

/** A measured value, or null where there is none. The first frame has nothing to differ from. */
export function measured(frames: Frames, column: PixelColumn, frame: number): number | null {
  if (frame >= frames.measured || (frame === 0 && (column === "change" || column === "jump"))) return null;
  return frames[column][frame];
}
