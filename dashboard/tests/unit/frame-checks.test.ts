import { describe, expect, test } from "vitest";
import { checkFrames, checkPixels } from "@/lib/frame-checks";
import type { CheckId } from "@/lib/types";
import { film, measure, random, WIDTH, type Plane } from "./film";

type Measured = ReturnType<typeof measure>;
const audit = ({ frames, areas }: Measured) => [...checkFrames(frames), ...checkPixels(frames, areas)];
const run = (id: CheckId, measured: Measured) => audit(measured).find((check) => check.id === id)!;
const places = (id: CheckId, measured: Measured) => run(id, measured).findings.map(({ level, from, to }) => [level, from, to]);
const every = (n: number, length: number) => Array.from({ length: Math.ceil(length / n) }, (_, i) => i * n);

const scene = film();
const other = film({ scene: 2 });
const smooth = film({ noise: 0.6 });
/** A copy that was encoded again: a tenth of the pixels is off by one level. */
const again = (plane: Plane, seed: number) => {
  const next = random(seed);
  return plane.map((value) => value + Number(next() < 0.1));
};

test("an untouched film passes every check", () => {
  const checks = audit(measure(scene, { keys: every(12, scene.length) }));
  expect(checks.map(({ id, level, findings }) => [id, level, findings.length])).toEqual([
    ["timing", "verified", 0],
    ["keyframes", "verified", 0],
    ["jumps", "verified", 0],
    ["repeats", "verified", 0],
    ["grain", "verified", 0],
    ["frozen", "verified", 0],
    ["conversion", "verified", 0],
  ]);
});

test("the same film gives the same result every time", () => {
  expect(audit(measure(film()))).toEqual(audit(measure(film())));
});

describe("timing", () => {
  const steady = scene.map((_, i) => i / 30);
  test("names the frame after a gap and how many are missing", () => {
    for (const [missing, title] of [[1, "1 frame missing"], [5, "5 frames missing"]] as const) {
      const check = run("timing", measure(scene, { times: steady.map((t, i) => t + (i >= 50 ? missing / 30 : 0)) }));
      expect(check.findings).toMatchObject([{ level: "anomaly", title, from: 50, to: 50 }]);
      expect(check.value).toBe(missing + 1);
    }
  });
  test("reports two frames at the same time", () => {
    expect(places("timing", measure(scene, { times: steady.map((t, i) => (i === 40 ? steady[39] : t)) }))).toContainEqual(["anomaly", 40, 40]);
  });
  test("doesn't take a variable frame rate for missing frames", () => {
    const check = run("timing", measure(scene, { times: steady.map((t, i) => t + (i % 7 === 0 ? 0.02 : 0)) }));
    expect(check).toMatchObject({ level: "notice", findings: [] });
  });
  test("shows frames from before the start, which players skip", () => {
    const check = run("timing", measure(scene, { times: steady.map((t) => t - 20 / 30) }));
    expect(check.findings).toMatchObject([{ level: "anomaly", title: "20 hidden frames", from: 0, to: 19 }]);
  });
});

describe("key frames", () => {
  const keys = [0, 12, 24, 36, 48, 55, 67, 79, 91, 103, 115];
  test("out of rhythm show where a piece was joined", () => {
    expect(places("keyframes", measure(scene, { keys }))).toEqual([["anomaly", 55, 55]]);
  });
  test("may break the rhythm at a cut, where encoders add one", () => {
    expect(places("keyframes", measure([...scene.slice(0, 55), ...other.slice(0, 65)], { keys }))).toEqual([]);
  });
  test("are only judged where the picture was measured, because a cut may explain them", () => {
    const { frames, areas } = measure(scene, { keys });
    const until = (measured: number) => ({ frames: { ...frames, measured }, areas });
    expect(run("keyframes", until(0))).toMatchObject({ level: "skipped", findings: [] });
    expect(run("keyframes", until(50))).toMatchObject({ level: "skipped", findings: [] });
    expect(places("keyframes", until(60))).toEqual([["anomaly", 55, 55]]);
  });
  test("without a rhythm are not judged", () => {
    for (const keys of [[0, 9, 31, 44, 80, 95, 110], [0, 8, 16, 24, 32, 40, 53, 60, 75, 90]])
      expect(run("keyframes", measure(scene, { keys })).level).toBe("skipped");
  });
});

describe("jumps", () => {
  test("missing frames inside a scene are a flag at the exact frame", () => {
    expect(places("jumps", measure([...scene.slice(0, 50), ...scene.slice(58)]))).toEqual([["flag", 50, 50]]);
  });
  test("a cut to another scene is only a note", () => {
    expect(places("jumps", measure([...scene.slice(0, 60), ...other.slice(0, 60)]))).toEqual([["notice", 60, 60]]);
  });
  test("a cut between two scenes with black bars is no jump inside one scene", () => {
    const wide = (plane: Plane) => plane.map((value, k) => (k < 30 * WIDTH || k >= 60 * WIDTH ? 16 : value));
    expect(places("jumps", measure([...scene.slice(0, 60), ...other.slice(0, 60)].map(wide)))).toEqual([["notice", 60, 60]]);
  });
  test("a slide that changes in one step is only a note", () => {
    const [slide] = film({ frames: 1 });
    const later = slide.map((value, k) => (k % WIDTH < 20 ? value + 20 : value));
    const { findings } = run("jumps", measure(scene.map((_, i) => (i < 60 ? slide : later))));
    expect(findings).toMatchObject([{ level: "notice", title: "Change in one step", from: 60, to: 60 }]);
  });
  test("one quicker movement is nothing", () => {
    expect(places("jumps", measure([...scene.slice(0, 50), ...scene.slice(51)]))).toEqual([]);
  });
  test("foreign frames are a flag from the first to the last one", () => {
    const planes = [...scene.slice(0, 70), ...other.slice(0, 5), ...scene.slice(75)];
    expect(places("jumps", measure(planes))).toEqual([["flag", 70, 74]]);
  });
});

test("a repeated section is found, and where it comes from, even if it was made brighter", () => {
  const copy = scene.slice(20, 60).map((plane, i) => again(plane, i).map((value) => value + 6));
  const planes = [...scene.slice(0, 80), ...copy, ...scene.slice(80)];
  const [finding] = run("repeats", measure(planes)).findings;
  expect(finding).toMatchObject({ level: "flag", title: "40 frames shown before", from: 80, to: 119, twin: 20 });
  expect(finding.detail).toContain("frames 20 to 59");
});

describe("grain", () => {
  const grain = (planes: Plane[]) => places("grain", measure(planes));
  test("that differs in one section is a flag from start to end", () => {
    expect(grain(scene.map((plane, i) => (i >= 40 && i < 80 ? smooth[i] : plane)))).toEqual([["flag", 40, 79]]);
    expect(grain(scene.map((plane, i) => (i >= 60 ? smooth[i] : plane)))).toEqual([["anomaly", 60, 60]]);
  });
  test("may change little by little", () => {
    expect(grain(smooth.map((plane, i) => plane.map((value, k) => value + (i / 60) * (scene[i][k] - value))))).toEqual([]);
  });
  test("may change with the light", () => {
    expect(grain(scene.map((plane, i) => (i >= 60 ? smooth[i].map((value) => value + 20) : plane)))).toEqual([]);
  });
  test("may change when the camera starts to move", () => {
    const [slow, fast] = [film({ speed: 0.5 }), film({ speed: 6, noise: 0.6 })];
    expect(grain([...slow.slice(0, 60), ...fast.slice(5, 65)])).toEqual([]);
  });
});

test("a frozen picture is found, a still scene isn't judged", () => {
  const planes = scene.map((plane, i) => (i > 50 && i <= 60 ? again(scene[50], i) : plane));
  expect(places("frozen", measure(planes))).toEqual([["anomaly", 51, 60]]);
  expect(run("frozen", measure(film({ speed: 0, noise: 0 }))).level).toBe("skipped");
});

describe("a raised frame rate", () => {
  /** Shows some frames several times, `times(i)` in all. */
  const raise = (planes: Plane[], rate: number, times: (i: number) => number) => {
    const raised = planes.flatMap((plane, i) => Array.from({ length: times(i) }, (_, k) => (k ? again(plane, 9 * i + k) : plane)));
    return measure(raised, { times: raised.map((_, i) => i / rate) });
  };
  test.each([
    [24, 30, 4, 30, "1 of every 5 frames repeats", (i: number) => (i % 4 === 3 ? 2 : 1)],
    [30, 60, 1, 120, "1 of every 2 frames repeats", () => 2],
    [24, 60, 1, 180, "3 of every 5 frames repeat", (i: number) => 2 + (i % 2)],
    [15, 60, 1, 360, "3 of every 4 frames repeat", () => 4],
  ])("from %i to %i shows by its copies", (from, to, first, copies, pattern, times) => {
    const check = run("conversion", raise(scene, to, times));
    expect(check.summary).toBe(`${pattern} the one before: converted from about ${from} to ${to} frames per second.`);
    expect(check).toMatchObject({ level: "anomaly", findings: [{ from: first }] });
    expect(check.findings[0].detail).toContain(`like ${copies - 1} others`);
  });
  test("is counted by its pattern, even if the scene comes to rest for a while", () => {
    const planes = scene.map((plane, i) => (i > 40 && i < 60 ? again(scene[40], i) : plane));
    const check = run("conversion", raise(planes, 30, (i) => (i % 4 === 3 ? 2 : 1)));
    expect(check.summary).toBe("1 of every 5 frames repeats the one before: converted from about 24 to 30 frames per second.");
  });
  test.each([
    [40, "verified", "No pattern of repeated frames runs through the whole video."],
    [61, "skipped", "The picture changes too little or too unevenly to tell repeated frames apart."],
    [64, "skipped", "The picture changes too little or too unevenly to tell repeated frames apart."],
  ])("isn't given a wrong number if only the first %i pictures have it", (part, level, summary) => {
    expect(run("conversion", raise(scene, 30, (i) => (i < part ? 3 : 1)))).toMatchObject({ level, summary, findings: [] });
  });
  test("doesn't hide a jump", () => {
    const planes = [...scene.slice(0, 50), ...scene.slice(58)];
    expect(places("jumps", raise(planes, 60, () => 2))).toEqual([["flag", 100, 100]]);
  });
  test("is not assumed when copies come irregularly, where a large step proves nothing", () => {
    const planes = [...scene.slice(0, 20), ...scene.slice(28, 48)];
    const next = random(3); // with this one, chance almost makes up a pattern
    const uneven = raise(planes, 30, () => 1 + Math.floor(4 * next()));
    expect(places("conversion", uneven)).toEqual([]);
    expect(run("jumps", uneven).findings).toMatchObject([{ level: "notice", title: "Change in one step" }]);
  });
});

test("a check that has seen only a part of the video doesn't pass it, but shows what it found", () => {
  const partly = (planes: Plane[], measured = 100) => {
    const { frames, areas } = measure(planes, { keys: every(12, planes.length) });
    return Object.fromEntries(checkPixels({ ...frames, measured }, areas).map((check) => [check.id, check]));
  };
  const { keyframes, ...rest } = partly(scene);
  expect(keyframes.level).toBe("verified"); // the list of key frames is complete
  for (const { id, level, summary } of Object.values(rest))
    expect([id, level, summary]).toEqual([id, "skipped", expect.stringMatching(/ Only the first 100 frames were checked\.$/)]);
  expect(partly([...scene.slice(0, 50), ...scene.slice(58)]).jumps).toMatchObject({ level: "flag", findings: [{ from: 50 }] });
  expect(partly(scene, 0).jumps).toMatchObject({ level: "skipped", summary: "Too few frames to compare." });
});

test("a clip that is too short is not judged instead of passed", () => {
  for (const check of audit(measure(scene.slice(0, 2)))) expect([check.id, check.level]).toEqual([check.id, "skipped"]);
});
