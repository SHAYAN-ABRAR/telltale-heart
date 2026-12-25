/** Turns the results of all checks into one sentence. It adds no judgement of its own. */

import { FACE_LIMITS, type FaceState } from "@/services/forensicsApi";
import { plural } from "./format";
import type { Check, Level } from "./types";

export interface Verdict {
  level: Level;
  headline: string;
  detail: string;
}

export function integrity(checks: Check[], partial: string | null): Verdict {
  const having = (level: Level) => checks.filter((check) => check.level === level).length;
  const [flags, anomalies, skipped] = [having("flag"), having("anomaly"), having("skipped")];
  const rest = skipped ? ` ${plural(skipped, "check")} could not be judged.` : "";
  if (flags)
    return {
      level: "flag",
      headline: "Signs of manipulation",
      detail: `${plural(flags, "check")} found an edit in the picture itself${anomalies ? `, ${plural(anomalies, "more check")} found an anomaly` : ""}.${rest}`,
    };
  if (anomalies)
    return {
      level: "anomaly",
      headline: "Anomalies found",
      detail: `${plural(anomalies, "check")} found something that cameras don't usually leave. None found an edit in the picture itself.${rest}`,
    };
  if (partial) return { level: "skipped", headline: "Not fully checked", detail: `${partial}${rest}` };
  return {
    level: "verified",
    headline: "No manipulation found",
    detail: `No check found a manipulation. That is no proof: a careful edit can pass all of them.${rest}`,
  };
}

export function faceVerdict(face: FaceState): Verdict {
  switch (face.status) {
    case "checking":
      return { level: "skipped", headline: "Not assessed yet", detail: "Looking for the face-pulse service." };
    case "offline":
      return {
        level: "skipped",
        headline: "Not assessed",
        detail: `This check needs the face-pulse service, which isn't connected. ${face.reason}`.trim(),
      };
    case "sending":
      return { level: "skipped", headline: "Not assessed yet", detail: "Sending the video to the face-pulse service." };
    case "running":
      return { level: "skipped", headline: "Not assessed yet", detail: "The service is reading the pulse in the face." };
    case "failed":
    case "skipped":
      return { level: "skipped", headline: "Not assessed", detail: face.reason };
    case "done": {
      const { verdict, summary } = face.report;
      if (verdict === "deepfake") return { level: "flag", headline: "Likely a deepfake", detail: summary };
      if (verdict === "real") return { level: "verified", headline: "Likely a real person", detail: summary };
      return { level: "skipped", headline: "Can't tell", detail: summary };
    }
  }
}

export const faceScale = `Real from ${FACE_LIMITS.real}, deepfake up to ${FACE_LIMITS.deepfake}. The score is not a probability.`;
