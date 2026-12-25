/** The audit as data. The JSON export and the printed sheet are both made from it. */

import { version } from "@/package.json";
import { CHECKS } from "./checks";
import { LIMITS } from "./frame-checks";
import { findSources } from "./signatures";
import { timecode } from "./timecode";
import { measured, type Finding, type Frames, type PixelColumn } from "./types";
import type { Audit } from "./use-audit";
import { faceVerdict, integrity } from "./verdict";

/** Raise the number when a field changes its name or meaning. */
const SCHEMA = "telltale-heart/video-audit/1";

export type Report = ReturnType<typeof buildReport>;

export function buildReport(audit: Audit, created = new Date()) {
  const { file, frames, face } = audit;
  return {
    schema: SCHEMA,
    created: created.toISOString(),
    software: { name: "Telltale Heart dashboard", version, browser: navigator.userAgent },
    file: {
      name: file.name,
      bytes: file.size,
      modified: new Date(file.lastModified).toISOString(),
      sha256: audit.hash,
      container: audit.container,
    },
    video: audit.video,
    audio: audit.audio,
    integrity: { ...integrity(audit.checks, audit.partial), incomplete: audit.partial },
    checks: CHECKS.flatMap(({ id, title }) => {
      const check = audit.checks.find((candidate) => candidate.id === id);
      return check ? [{ ...check, title, findings: check.findings.map((finding) => place(finding, frames!)) }] : [];
    }),
    limits: LIMITS,
    face: { ...faceVerdict(face), report: face.status === "done" ? face.report : null },
    sources: findSources(audit.tracks),
    metadata: audit.tracks,
    frames: frames && { count: frames.count, measured: frames.measured },
  };
}

function place(finding: Finding, frames: Frames) {
  const at = (frame: number) => ({ frame, seconds: frames.time[frame], timecode: timecode(frames.time, frame) });
  const { from, to, twin } = finding;
  return { ...finding, from: at(from), to: at(to), twin: twin === undefined ? undefined : at(twin) };
}

/** One array per measurement. A frame without a value gets null, not 0. */
function columns(frames: Frames) {
  const list = (column: PixelColumn) =>
    Array.from({ length: frames.count }, (_, i) => {
      const value = measured(frames, column, i);
      return value === null ? null : Number(value.toFixed(3));
    });
  return {
    seconds: Array.from(frames.time),
    duration: Array.from(frames.duration),
    bytes: Array.from(frames.bytes),
    key: Array.from(frames.key),
    brightness: list("brightness"),
    change: list("change"),
    jump: list("jump"),
    grain: list("noise"),
    blockiness: list("blockiness"),
  };
}

/** Indented for people, but with each long list of numbers on a single line. */
export function toJson(audit: Audit): string {
  const text = JSON.stringify(buildReport(audit), null, 2).slice(0, -2); // without the closing brace
  const lines = audit.frames
    ? Object.entries(columns(audit.frames)).map(([name, list]) => `    "${name}": ${JSON.stringify(list)}`)
    : [];
  return `${text},\n  "perFrame": ${lines.length ? `{\n${lines.join(",\n")}\n  }` : "null"}\n}\n`;
}

export function downloadJson(audit: Audit) {
  const url = URL.createObjectURL(new Blob([toJson(audit)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${audit.file.name}.audit.json`;
  link.click();
  URL.revokeObjectURL(url);
}
