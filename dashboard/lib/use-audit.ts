"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { analyseFace, checkService, MAX_MEGABYTES, type FaceState } from "@/services/forensicsApi";
import type { Container } from "./container";
import { FramePlayer } from "./player";
import type { AuditMessage, AudioTrack, ErrorCode, Picture, StepId, VideoTrack } from "./protocol";
import type { MediaTrack } from "./signatures";
import { ONLINE } from "./site";
import { PIXEL_COLUMNS, type Check, type Frames } from "./types";

export interface StepState {
  status: "waiting" | "running" | "done" | "failed";
  done: number;
  total: number | null;
  ms: number;
}

export interface Audit {
  file: Pick<File, "name" | "size" | "lastModified">;
  /** The video itself, or null if this is a saved result, which doesn't hold it. */
  source: File | null;
  startedAt: Date;
  status: "running" | "done" | "failed";
  steps: Record<StepId, StepState>;
  container: Container | null;
  hash: string | null;
  tracks: MediaTrack[];
  video: VideoTrack | null;
  audio: AudioTrack | null;
  /** The columns grow in place; every batch hands out a new object around them. */
  frames: Frames | null;
  player: FramePlayer | null;
  /** Small copies of some frames, in no particular order. */
  pictures: Picture[];
  checks: Check[];
  /** Why not every frame was measured, if so. */
  partial: string | null;
  error: { code: ErrorCode; detail: string } | null;
  face: FaceState;
}

/** Everything about an audit that can be stored. */
export type SavedAudit = Omit<Audit, "source" | "player">;

/**
 * Turns a saved result into an open video again. Without the video itself there is nothing to decode,
 * but every frame can still be looked up.
 */
export function reopen(saved: SavedAudit, source: File | null): Audit {
  const { frames, video } = saved;
  const player =
    frames && video ? new FramePlayer(source ?? new Blob(), frames, source ? video : { ...video, decoder: null }) : null;
  return { ...saved, source, player };
}

/** Whether something would be lost if it ended now. */
export const isBusy = ({ status, face }: Audit) => status === "running" || face.status === "sending" || face.status === "running";

const WAITING: StepState = { status: "waiting", done: 0, total: null, ms: 0 };
export const STEP_IDS: StepId[] = ["type", "hash", "container", "index", "pixels"];

const FACE_AT_START: FaceState = ONLINE
  ? { status: "skipped", reason: "The online version doesn’t check faces, so this result can’t rule out a deepfake." }
  : { status: "checking" };

type Action =
  | { type: "start"; file: File; at: Date }
  | { type: "restore"; audit: Audit }
  | { type: "reset" }
  | { type: "step"; id: StepId; state: Partial<StepState> }
  | { type: "face"; face: FaceState }
  | { type: "change"; change: Partial<Audit> }
  | { type: "fail"; error: NonNullable<Audit["error"]> }
  | { type: "checks"; checks: Check[] }
  | { type: "pictures"; pictures: Picture[] };

function reduce(audit: Audit | null, action: Action): Audit | null {
  if (action.type === "restore") return action.audit;
  if (action.type === "start") {
    const { name, size, lastModified } = action.file;
    return {
      file: { name, size, lastModified },
      source: action.file,
      startedAt: action.at,
      status: "running",
      steps: Object.fromEntries(STEP_IDS.map((id) => [id, WAITING])) as Record<StepId, StepState>,
      container: null,
      hash: null,
      tracks: [],
      video: null,
      audio: null,
      frames: null,
      player: null,
      pictures: [],
      checks: [],
      partial: null,
      error: null,
      face: FACE_AT_START,
    };
  }
  if (action.type === "reset" || !audit) return null;
  switch (action.type) {
    case "step":
      return { ...audit, steps: { ...audit.steps, [action.id]: { ...audit.steps[action.id], ...action.state } } };
    case "face":
      return { ...audit, face: action.face };
    case "change":
      return { ...audit, ...action.change };
    case "fail": {
      const at = STEP_IDS.find((id) => audit.steps[id].status !== "done");
      return {
        ...audit,
        status: "failed",
        steps: at ? { ...audit.steps, [at]: { ...audit.steps[at], status: "failed" } } : audit.steps,
        error: action.error,
        face: { status: "skipped", reason: "The audit stopped before this check had a result." },
      };
    }
    case "pictures":
      return { ...audit, pictures: [...audit.pictures, ...action.pictures] };
    case "checks": {
      const newer = new Set(action.checks.map((check) => check.id));
      return { ...audit, checks: [...audit.checks.filter((check) => !newer.has(check.id)), ...action.checks] };
    }
  }
}

export function useAudit() {
  const [audit, dispatch] = useReducer(reduce, null);
  /** Ends everything that belongs to the current file. */
  const stop = useRef<() => void>(() => {});
  const face = useRef<AbortController | null>(null);

  const runFace = useCallback(async (file: File) => {
    face.current?.abort();
    const { signal } = (face.current = new AbortController());
    const report = (state: FaceState) => {
      if (!signal.aborted) dispatch({ type: "face", face: state });
    };
    if (file.size > MAX_MEGABYTES * 1024 * 1024) {
      const reason = `The face-pulse service takes files up to ${MAX_MEGABYTES} MB. Trim the video to check a face in it.`;
      return report({ status: "skipped", reason });
    }
    try {
      report({ status: "checking" });
      const { connected, reason } = await checkService(signal);
      if (!connected) return report({ status: "offline", reason });
      report({ status: "done", report: await analyseFace(file, report, signal) });
    } catch (error) {
      report({ status: "failed", reason: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  const start = useCallback(
    (file: File) => {
      stop.current();
      dispatch({ type: "start", file, at: new Date() });
      const worker = new Worker(new URL("../workers/audit.worker.ts", import.meta.url), { type: "module" });
      let player: FramePlayer | null = null;
      stop.current = () => {
        stop.current = () => {};
        worker.terminate();
        face.current?.abort();
        player?.dispose();
      };
      const fail = (code: ErrorCode, detail: string) => {
        stop.current();
        dispatch({ type: "fail", error: { code, detail } });
      };
      let frames: Frames | null = null;
      let since = 0;
      worker.onerror = (event) => fail("broken", event.message || "The audit could not start.");
      worker.onmessage = ({ data }: MessageEvent<AuditMessage>) => {
        switch (data.type) {
          case "progress": {
            if (data.done === 0) since = performance.now();
            const { step: id, done, total } = data;
            return dispatch({ type: "step", id, state: { status: "running", done, total, ms: performance.now() - since } });
          }
          case "step":
            return dispatch({ type: "step", id: data.step, state: { status: "done", done: data.done, ms: data.ms } });
          case "container":
            if (!ONLINE) void runFace(file);
            return dispatch({ type: "change", change: { container: data.container } });
          case "hash":
            return dispatch({ type: "change", change: { hash: data.hash } });
          case "media":
            return dispatch({ type: "change", change: { tracks: data.tracks } });
          case "index": {
            const { count, time, duration, bytes, key } = data.index;
            const empty = () => new Float32Array(count);
            frames = { count, measured: 0, time, duration, bytes, key, brightness: empty(), change: empty(), jump: empty(), noise: empty(), blockiness: empty() };
            player?.dispose();
            player = new FramePlayer(file, data.index, data.video);
            return dispatch({ type: "change", change: { frames, player, video: data.video, audio: data.audio } });
          }
          case "pixels": {
            if (!frames) return;
            for (const column of PIXEL_COLUMNS) frames[column].set(data.columns[column], data.from);
            const measured = Math.max(frames.measured, data.from + data.columns.change.length);
            frames = { ...frames, measured };
            return dispatch({ type: "change", change: { frames } });
          }
          case "checks":
            return dispatch({ type: "checks", checks: data.checks });
          case "pictures":
            return dispatch({ type: "pictures", pictures: data.pictures });
          case "partial":
            return dispatch({ type: "change", change: { partial: data.reason } });
          case "done": // the worker still takes pictures of the findings, and then ends itself
            return dispatch({ type: "change", change: { status: "done" } });
          case "failed":
            return fail(data.code, data.detail);
        }
      };
      worker.postMessage(file);
    },
    [runFace],
  );

  const restore = useCallback((audit: Audit) => {
    stop.current();
    stop.current = () => {
      stop.current = () => {};
      face.current?.abort();
      audit.player?.dispose();
    };
    dispatch({ type: "restore", audit });
  }, []);

  const reset = useCallback(() => {
    stop.current();
    dispatch({ type: "reset" });
  }, []);

  useEffect(() => () => stop.current(), []);

  return { audit, start, restore, reset, runFace };
}
