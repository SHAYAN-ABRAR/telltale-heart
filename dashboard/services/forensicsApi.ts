/**
 * Client for the face check, the one part of the audit that doesn't run in the browser.
 *
 * It looks for the pulse in a face, which needs the Python service of this repository
 * (`telltale-heart serve`). The page never talks to it directly: `app/api/face` passes the
 * requests on to the address in FORENSICS_API_URL. As long as nothing answers there, the check
 * reports "offline" and the audit says "not assessed". It never makes up a result.
 *
 *   GET  /api/face/health  { connected: boolean, reason?: string }
 *   POST /api/face         the video file as the body; answers with one JSON object per line:
 *                          { type: "queued" }
 *                          { type: "progress", seconds, total }
 *                          { type: "report", ... }   see FaceReport
 *                          { type: "error", message }
 *
 * Any other model can take its place if it speaks this format.
 */

export type FaceVerdict = "real" | "deepfake" | "inconclusive";

/** One measurement behind the verdict, with the value that is normal for a real person. */
export interface FaceEvidence {
  title: string;
  meaning: string;
  value: number;
  expected: number;
  digits: number;
  better: "higher" | "lower";
  unit: string;
  /** From -1 (speaks for a deepfake) to 1 (speaks for a real person). */
  vote: number;
  weight: number;
}

/** Something about the recording that limits the check. */
export interface FaceIssue {
  code: string;
  message: string;
  /** The verdict it casts doubt on: "real", "deepfake", "all", or "" for none. */
  blocks: string;
}

export interface FaceReport {
  verdict: FaceVerdict;
  /** 0 to 100, or null if the check could not decide. This is not a probability. */
  score: number | null;
  summary: string;
  /** Beats per minute of the clearest wave. It is a heart rate only if the verdict is "real". */
  bpm: number | null;
  /** How the pulse was read from the colours: "pos", "chrom", or null if it couldn't be. */
  method: string | null;
  evidence: FaceEvidence[];
  issues: FaceIssue[];
  /** Length of the video, and how much of it showed a usable face. */
  seconds: number;
  readable_seconds: number;
  needed_seconds: number;
}

/** From this score on, and up to that one, the service calls a face real or a deepfake. */
export const FACE_LIMITS = { real: 65, deepfake: 35 };

/**
 * The service refuses larger files. The page checks this before it sends one, because browsers
 * lose an answer that arrives while they are still uploading.
 */
export const MAX_MEGABYTES = 500;

export type FaceState =
  | { status: "checking" }
  | { status: "offline"; reason: string }
  | { status: "sending" }
  | { status: "running"; seconds: number; total: number | null }
  | { status: "done"; report: FaceReport }
  | { status: "failed"; reason: string }
  /** Not started, and trying again wouldn't change that. */
  | { status: "skipped"; reason: string };

export async function checkService(signal?: AbortSignal): Promise<{ connected: boolean; reason: string }> {
  try {
    const response = await fetch("/api/face/health", { signal, cache: "no-store" });
    const answer: unknown = await response.json();
    if (isRecord(answer) && answer.connected === true) return { connected: true, reason: "" };
    return { connected: false, reason: isRecord(answer) ? String(answer.reason ?? "") : "" };
  } catch (error) {
    signal?.throwIfAborted();
    return { connected: false, reason: String(error) };
  }
}

/** Sends the video and waits for the report. `onState` gets every step on the way. */
export async function analyseFace(
  file: File,
  onState: (state: FaceState) => void,
  signal: AbortSignal,
): Promise<FaceReport> {
  onState({ status: "sending" });
  const response = await fetch("/api/face", { method: "POST", body: file, signal });
  if (!response.ok || !response.body) {
    const answer: unknown = await response.json().catch(() => null);
    const detail = isRecord(answer) && typeof answer.detail === "string" ? answer.detail : response.statusText;
    throw new Error(detail || `The service answered with status ${response.status}.`);
  }
  for await (const line of readLines(response.body)) {
    const message: unknown = JSON.parse(line);
    if (!isRecord(message)) continue;
    if (message.type === "progress" && typeof message.seconds === "number")
      onState({
        status: "running",
        seconds: message.seconds,
        total: typeof message.total === "number" ? message.total : null,
      });
    if (message.type === "error") throw new Error(String(message.message));
    if (message.type === "report") {
      if (!isFaceReport(message)) throw new Error("The service answered in a format this page doesn’t know.");
      // The service also sends everything its own page draws, which is several megabytes.
      const { verdict, score, summary, bpm, method, evidence, issues, seconds, readable_seconds, needed_seconds } = message;
      // One counts whole frames, the other up to the last one, so a face throughout gives a little more.
      const readable = Math.min(readable_seconds, seconds);
      return { verdict, score, summary, bpm, method, evidence, issues, seconds, readable_seconds: readable, needed_seconds };
    }
  }
  throw new Error("The service stopped before it had a result.");
}

async function* readLines(body: ReadableStream<Uint8Array<ArrayBuffer>>): AsyncGenerator<string> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    const lines = (rest + (value ?? "")).split("\n");
    rest = done ? "" : (lines.pop() ?? "");
    for (const line of lines) if (line.trim()) yield line;
    if (done) return;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isNumber = (value: unknown): value is number => typeof value === "number";

/** Checks everything the page shows, because the answer comes from outside. */
export function isFaceReport(value: unknown): value is FaceReport {
  if (!isRecord(value)) return false;
  const { verdict, score, summary, bpm, method, evidence, issues } = value;
  return (
    (verdict === "real" || verdict === "deepfake" || verdict === "inconclusive") &&
    (score === null || isNumber(score)) &&
    (bpm === null || isNumber(bpm)) &&
    (method === null || typeof method === "string") &&
    typeof summary === "string" &&
    [value.seconds, value.readable_seconds, value.needed_seconds].every(isNumber) &&
    Array.isArray(evidence) &&
    evidence.every(
      (item) =>
        isRecord(item) &&
        [item.title, item.meaning, item.unit].every((text) => typeof text === "string") &&
        [item.value, item.expected, item.digits, item.vote].every(isNumber),
    ) &&
    Array.isArray(issues) &&
    issues.every((item) => isRecord(item) && typeof item.message === "string")
  );
}
