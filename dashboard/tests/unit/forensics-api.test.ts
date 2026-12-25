import { afterEach, expect, test, vi } from "vitest";
import { integrity, faceVerdict } from "@/lib/verdict";
import type { Check, Level } from "@/lib/types";
import { analyseFace, checkService, type FaceReport, type FaceState } from "@/services/forensicsApi";

const report: FaceReport = {
  verdict: "real",
  score: 86,
  summary: "One pulse.",
  bpm: 76,
  method: "pos",
  evidence: [{ title: "Step", meaning: "m", value: 0.5, expected: 0.5, digits: 2, better: "higher", unit: "", vote: 0.3, weight: 0.4 }],
  issues: [],
  seconds: 12,
  readable_seconds: 11,
  needed_seconds: 5,
};

/** Answers the next request with these pieces, which may break anywhere, as they do on a network. */
function answer(pieces: string[], status = 200) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece));
      controller.close();
    },
  });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
}

async function analyse() {
  const states: FaceState[] = [];
  const result = analyseFace(new File(["x"], "a.mp4"), (state) => states.push(state), new AbortController().signal);
  return { report: await result, states };
}

afterEach(() => vi.unstubAllGlobals());

test("reads the progress and the report, wherever the network splits them", async () => {
  const text = `{"type":"queued"}\n{"type":"progress","seconds":3,"total":12}\n${JSON.stringify({ type: "report", ...report, signals: [1, 2] })}\n`;
  answer(text.match(/[^]{1,7}/g)!);
  const result = await analyse();
  expect(result.states).toEqual([{ status: "sending" }, { status: "running", seconds: 3, total: 12 }]);
  expect(result.report).toEqual(report); // without the parts only the other page needs
});

test("passes on what went wrong instead of a result", async () => {
  answer(['{"detail":"This is not a video."}'], 415);
  await expect(analyse()).rejects.toThrow("This is not a video.");
  answer(['{"type":"error","message":"The video could not be decoded."}\n']);
  await expect(analyse()).rejects.toThrow("The video could not be decoded.");
  answer(['{"type":"progress","seconds":3,"total":12}\n']);
  await expect(analyse()).rejects.toThrow("stopped before it had a result");
});

test("refuses a report it doesn't know", async () => {
  for (const change of [{ verdict: "fake" }, { score: "86" }, { evidence: [{ title: 1 }] }, { issues: null }, { seconds: undefined }]) {
    answer([JSON.stringify({ type: "report", ...report, ...change })]);
    await expect(analyse()).rejects.toThrow("format this page doesn’t know");
  }
});

test("a service that isn't there is offline, never a verdict", async () => {
  answer(['{"connected":false,"reason":"Nothing runs at its address."}']);
  const { connected, reason } = await checkService();
  expect(connected).toBe(false);
  const states: FaceState[] = [
    { status: "checking" },
    { status: "offline", reason },
    { status: "sending" },
    { status: "running", seconds: 1, total: null },
    { status: "failed", reason: "x" },
    { status: "done", report: { ...report, verdict: "inconclusive", score: null } },
  ];
  for (const state of states) expect(faceVerdict(state).level).toBe("skipped");
  expect(faceVerdict({ status: "done", report }).level).toBe("verified");
  expect(faceVerdict({ status: "done", report: { ...report, verdict: "deepfake" } }).level).toBe("flag");
});

test("the worst check decides about the file, and an unfinished audit never passes", () => {
  const checks = (...levels: Level[]) => levels.map((level) => ({ level }) as Check);
  expect(integrity(checks("verified", "notice"), null).headline).toBe("No manipulation found");
  expect(integrity(checks("verified", "skipped"), null).detail).toContain("1 check could not be judged");
  expect(integrity(checks("verified", "anomaly"), null).headline).toBe("Anomalies found");
  expect(integrity(checks("flag", "anomaly"), "Stopped.").headline).toBe("Signs of manipulation");
  expect(integrity(checks("verified"), "Stopped.")).toMatchObject({ level: "skipped", headline: "Not fully checked" });
});

test("never claims more usable face than there is video", async () => {
  // The service counts whole frames for the one, and up to the time of the last frame for the other.
  answer([JSON.stringify({ type: "report", ...report, seconds: 7.97, readable_seconds: 8 })]);
  expect((await analyse()).report).toMatchObject({ seconds: 7.97, readable_seconds: 7.97 });
});
