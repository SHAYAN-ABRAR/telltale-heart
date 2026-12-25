/** Rules on the file as a whole: its type, the names it carries and its dates. */

import { expected, type Container } from "./container";
import { findSources, type MediaTrack, type Source, type SourceKind } from "./signatures";
import type { Check } from "./types";

const check = (id: Check["id"], level: Check["level"], summary: string): Check => ({
  id,
  level,
  summary,
  value: null,
  limit: null,
  suspicious: "above",
  unit: "",
  findings: [],
});

export function checkSignature(name: string, container: Container): Check {
  const ending = expected(name);
  if (!ending) return check("signature", "notice", `The content is ${container}. The file name has no ending that says so.`);
  return ending.includes(container)
    ? check("signature", "verified", `The content is ${container}, as the name says.`)
    : check("signature", "anomaly", `The name says ${ending[0]}, but the content is ${container}.`);
}

export function checkSoftware(tracks: MediaTrack[]): Check {
  const sources = findSources(tracks);
  const names = (...kinds: SourceKind[]) =>
    sources.filter((source: Source) => kinds.includes(source.kind)).map((source) => source.name).join(", ");
  const camera = names("camera");
  const processed = names("editor", "platform", "converter");
  if (processed)
    return check(
      "software",
      "anomaly",
      `${names("editor") ? "Went through an editing program" : "Written by software, not by a camera"}: ${processed}.${camera ? ` It also names a device: ${camera}.` : ""}`,
    );
  if (camera) return check("software", "verified", `Names a device and no other program: ${camera}.`);
  const neutral = names("recorder", "library");
  return neutral
    ? check("software", "notice", `Written with ${neutral}, which says nothing about a camera.`)
    : check("software", "notice", "Neither a device nor a program left its name.");
}

/** Reads a date only if it has a time and a zone, because anything less can't be compared. */
export function readDate(text: unknown): number | null {
  const match = /(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)? ?(UTC|Z|[+-]\d\d:?\d\d)/.exec(String(text ?? ""));
  if (!match) return null;
  const zone = /^[+-]/.test(match[3]) ? match[3].replace(/(\d\d):?(\d\d)/, "$1:$2") : "Z";
  const time = Date.parse(`${match[1]}T${match[2]}${zone}`);
  return Number.isNaN(time) ? null : time;
}

export const DATE_FIELDS = { Recorded_Date: "recorded", Encoded_Date: "created", Tagged_Date: "last written" } as const;
const MINUTE = 60_000;

/** `seconds` is the length of the video: some cameras set one date at the start, one at the end. */
export function checkDates(tracks: MediaTrack[], seconds: number): Check {
  const general = tracks.find((track) => track["@type"] === "General");
  const dates = Object.entries(DATE_FIELDS)
    .map(([field, meaning]) => ({ meaning, time: readDate(general?.[field]) }))
    .filter((date): date is { meaning: (typeof date)["meaning"]; time: number } => date.time !== null)
    .sort((a, b) => a.time - b.time);
  if (!dates.length) return check("dates", "notice", "The file has no usable date.");
  const [first, last] = [dates[0], dates[dates.length - 1]];
  const apart = last.time - first.time;
  const length = 1000 * seconds;
  if (apart <= 5 * MINUTE + length)
    return dates.length > 1
      ? check("dates", "verified", "All dates in the file agree.")
      : check("dates", "skipped", "The file has only one date, so there is nothing to compare it with.");
  const summary = `${last.meaning[0].toUpperCase()}${last.meaning.slice(1)} ${span(apart)} after it was ${first.meaning}.`;
  // Some cameras write local time where the format asks for UTC.
  const fromHalfHour = Math.abs(apart - 30 * MINUTE * Math.round(apart / (30 * MINUTE)));
  return apart <= 14 * 60 * MINUTE && fromHalfHour <= MINUTE + length
    ? check("dates", "notice", `${summary} The difference fits a time zone that was ignored.`)
    : check("dates", "anomaly", summary);
}

function span(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 120) return `${minutes} minutes`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.round(minutes / 60 / 24).toLocaleString("en-US")} days`;
}
