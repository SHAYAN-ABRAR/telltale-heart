/** The messages the audit worker sends to the page. */

import type { Container } from "./container";
import type { MediaTrack } from "./signatures";
import type { Check, Frames, PixelColumn } from "./types";

export type StepId = "type" | "hash" | "container" | "index" | "pixels";

export interface VideoTrack {
  /** Codec as RFC 6381 string if known, otherwise the code stored in the container. */
  codec: string;
  /** The same for people, such as "ProRes (apch)". */
  codecName: string;
  /** Size of the picture as shown, with rotation and pixel shape applied. */
  width: number;
  height: number;
  rotation: number;
  /** Frames in the file that hold no picture. They are left out of every list and number. */
  withoutPicture: number;
  /** How this browser decodes the codec, or null if it can't. */
  decoder: "software" | "hardware" | null;
}

export interface AudioTrack {
  codec: string;
  start: number;
  end: number;
  decodable: boolean;
}

/** A small copy of one frame. */
export interface Picture {
  /** Time of the frame in seconds, as stored in the file. */
  time: number;
  /** The picture itself, as a data URL. */
  image: string;
}

/** The columns that are known from the packets alone. */
export type FrameIndex = Pick<Frames, "count" | "time" | "duration" | "bytes" | "key">;

export type ErrorCode = "empty" | "unreadable" | "type" | "video" | "broken";

export type AuditMessage =
  | { type: "progress"; step: StepId; done: number; total: number | null }
  | { type: "step"; step: StepId; ms: number; done: number }
  | { type: "container"; container: Container }
  | { type: "hash"; hash: string }
  | { type: "media"; tracks: MediaTrack[] }
  | { type: "index"; index: FrameIndex; video: VideoTrack; audio: AudioTrack | null }
  | { type: "pixels"; from: number; columns: Record<PixelColumn, Float32Array> }
  | { type: "checks"; checks: Check[] }
  /** Some for the filmstrip come while measuring, those of the findings after "done". */
  | { type: "pictures"; pictures: Picture[] }
  /** Set when not every frame could be measured, with the reason. */
  | { type: "partial"; reason: string }
  | { type: "done" }
  | { type: "failed"; code: ErrorCode; detail: string };
