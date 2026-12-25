/**
 * Rules on the numbers of each frame. They compare a video only with itself, because no fixed
 * value fits every camera, scene and codec. The limits were set on real clips and on manipulated
 * copies of them; the README says how well they did on clips they had not seen.
 */

import { AREAS, AREA_SCALE } from "./metrics";
import type { Check, Finding, Frames, Level } from "./types";

/** Frames on each side that a frame is compared with: about half a second. */
const NEAR = 12;

export const LIMITS = {
  /** Distance to the frame before, in times the usual distance. */
  gap: 1.5,
  /** A video counts as having a variable rate if this share of distances is off by this much. */
  variable: 0.02,
  uneven: 0.25,
  /** Equal distances between key frames that make a rhythm: how many, and which share of all. */
  rhythm: 5,
  rhythmShare: 0.8,
  /** Change of the scene in one frame, in times the largest change nearby and in levels of 255. */
  jump: 3,
  jumpLevels: 0.8,
  /** The same for a change to a foreign scene, which is certain enough at less. */
  cut: 1.5,
  /** Correlation of the areas of two frames: above, the same scene; below, a foreign one. */
  sameScene: 0.6,
  foreign: 0.4,
  /** Areas darker than this in both frames are black bars or night and say nothing. */
  black: 20,
  /** Frames that hardly differ from the one before: share of the change around, and how many. */
  frozen: 0.1,
  frozenRun: 3,
  /** Usual change in levels of 255 below which a copy can't be told from a still scene. */
  still: 0.5,
  /** Change at every nth frame, as a share of the usual change. */
  copied: 0.3,
  /** Frames at each place of such a pattern. With fewer, chance makes up patterns. */
  place: 15,
  /** Mean difference between the areas of two frames, in levels of 255 and as a share of motion. */
  repeat: 0.5,
  repeatRun: 12,
  /** Change of the grain that stays: in times its own variation, and as a share of its strength. */
  grain: 1.2,
  grainShare: 0.2,
  /** Light and motion change the grain too: levels of 255, and times as much motion. */
  grainLight: 5,
  grainMotion: 3,
};

/** Repeated footage is searched in this many frames: 11 minutes at 30 frames per second. */
const REPEAT_FRAMES = 20_000;

type Result = Pick<Check, "level" | "summary"> & Partial<Check>;

const SERIOUS_FIRST: Level[] = ["flag", "anomaly", "notice", "verified", "skipped"];
export const worst = (levels: Level[]): Level =>
  SERIOUS_FIRST.find((level) => levels.includes(level)) ?? "verified";

const number = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, noun: string) => `${number(n)} ${noun}${n === 1 ? "" : "s"}`;
const ms = (seconds: number) => `${(1000 * seconds).toFixed(1)} ms`;
const round = (value: number) => Number(value.toFixed(2));

export function quantile(values: ArrayLike<number>, share: number): number {
  const sorted = Float64Array.from(values).sort();
  if (!sorted.length) return 0;
  const at = share * (sorted.length - 1);
  const low = sorted[Math.floor(at)];
  return low + (sorted[Math.ceil(at)] - low) * (at % 1);
}
export const median = (values: ArrayLike<number>) => quantile(values, 0.5);

function largest(values: Float32Array, from: number, to: number, least = 0): number {
  let most = least;
  for (let i = Math.max(1, from); i <= Math.min(values.length - 1, to); i++)
    if (values[i] > most) most = values[i];
  return most;
}

/** Frames that end before time 0, where every player starts. */
function hiddenFrames(f: Frames): Finding[] {
  let hidden = 0;
  while (hidden < f.count && f.time[hidden] + f.duration[hidden] < 0.001) hidden++;
  if (!hidden) return [];
  return [
    {
      level: "anomaly",
      title: plural(hidden, "hidden frame"),
      detail: `The file holds them, but players start ${ms(-f.time[0])} later. They are left when a video is trimmed without encoding it again. Timecodes on this page include them.`,
      from: 0,
      to: hidden - 1,
    },
  ];
}

function timing(f: Frames): Result {
  if (f.count < 3) return { level: "skipped", summary: "Too few frames to compare." };
  const hidden = hiddenFrames(f);
  const before = hidden.length ? "The file holds frames from before its start. " : "";
  const steps = f.time.slice(1).map((time, i) => time - f.time[i]);
  const usual = median(steps);
  const findings: Finding[] = [];
  steps.forEach((step, i) => {
    const event = { level: "anomaly", from: i + 1, to: i + 1 } as const;
    if (step <= 0) {
      const detail = "This frame has the same time as the one before.";
      findings.push({ ...event, title: "Two frames at the same time", detail });
    } else if (step >= LIMITS.gap * usual) {
      const missing = Math.max(1, Math.round(step / usual) - 1);
      const detail = `${ms(step)} pass before this frame; the usual distance is ${ms(usual)}.`;
      findings.push({ ...event, title: `${plural(missing, "frame")} missing`, detail });
    }
  });
  const value = usual > 0 ? round(steps.reduce((a, b) => Math.max(a, b)) / usual) : null;
  const uneven = steps.filter((step) => Math.abs(step - usual) > LIMITS.uneven * usual).length;
  if (uneven > 3 && uneven > LIMITS.variable * steps.length)
    return {
      level: worst(["notice", ...hidden.map((e) => e.level)]),
      summary: `${before}Variable frame rate: ${number(uneven)} of ${number(steps.length)} distances are far from the usual ${ms(usual)}, so a single gap proves nothing.`,
      value,
      findings: hidden,
    };
  const rhythm = findings.length
    ? `${plural(findings.length, "break")} in a steady rhythm of one frame every ${ms(usual)}.`
    : `Steady: one frame every ${ms(usual)}, without a gap.`;
  findings.unshift(...hidden);
  return { level: worst(findings.map((e) => e.level)), summary: before + rhythm, value, findings };
}

function keyframes(f: Frames, areas: Uint16Array, jumps: Jump[]): Result {
  const keys: number[] = [];
  f.key.forEach((key, i) => key && keys.push(i));
  if (keys.length === f.count)
    return { level: "verified", summary: "Every frame is a key frame, so there is no rhythm to break." };
  const distances = keys.slice(1).map((key, i) => key - keys[i]);
  const counts = new Map<number, number>();
  for (const distance of distances) counts.set(distance, (counts.get(distance) ?? 0) + 1);
  const [usual, times] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  if (distances.length < LIMITS.rhythm)
    return { level: "skipped", summary: `Only ${plural(keys.length, "key frame")}: too few to know the rhythm.` };
  if (times < LIMITS.rhythm || times < LIMITS.rhythmShare * distances.length)
    return {
      level: "skipped",
      summary: `No fixed rhythm: key frames are ${Math.min(...distances)} to ${Math.max(...distances)} frames apart.`,
    };
  const cuts = new Set(jumps.map((jump) => jump.at));
  const findings: Finding[] = [];
  let unknown = 0;
  distances.forEach((distance, i) => {
    const at = keys[i + 1];
    if (distance >= usual || cuts.has(at)) return;
    if (at >= f.measured) {
      unknown++;
      return;
    }
    findings.push({
      level: "anomaly",
      title: "Key frame out of rhythm",
      detail: `It comes ${plural(distance, "frame")} after the last one instead of ${usual}, and no cut in the picture explains it.`,
      from: at,
      to: at,
    });
  });
  if (unknown && !findings.length)
    return {
      level: "skipped",
      summary: `${plural(unknown, "key frame")} out of a rhythm of ${usual} frames, where the picture wasn’t measured. A cut may explain that.`,
    };
  return {
    level: worst(findings.map((e) => e.level)),
    summary: findings.length
      ? `${plural(findings.length, "key frame")} out of a rhythm of ${usual} frames.`
      : `One key frame every ${usual} frames, without a break.`,
    findings,
  };
}

/** Correlation of the area averages of two frames: 1 for the same scene, near 0 for another one. */
export function likeness(areas: Uint16Array, a: number, b: number): number {
  let [n, x, y, xy, xx, yy] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < AREAS; i++) {
    const left = areas[a * AREAS + i] / AREA_SCALE;
    const right = areas[b * AREAS + i] / AREA_SCALE;
    if (left < LIMITS.black && right < LIMITS.black) continue;
    n += 1;
    x += left;
    y += right;
    xy += left * right;
    xx += left * left;
    yy += right * right;
  }
  const [spreadX, spreadY] = [n * xx - x * x, n * yy - y * y];
  // A single tone, such as a white or black frame, is not a scene.
  if (n < 20 || spreadX < n * n || spreadY < n * n) return 0;
  return (n * xy - x * y) / Math.sqrt(spreadX * spreadY);
}

/**
 * Looks for copies at a fixed interval, by comparing the places in groups of 2 to 12 frames.
 * `usual` is what a frame that is no copy changes by. Most frames may be copies, so in a pattern
 * it is what four of five frames at the liveliest place exceed.
 */
function findCopies(change: Float32Array) {
  let ratio = Infinity;
  for (let period = 2; period <= Math.min(NEAR, change.length / LIMITS.place); period++) {
    const places = Array.from({ length: period }, (_, place) => change.filter((_, i) => i > 0 && i % period === place));
    const usual = Math.max(...places.map((values) => quantile(values, 0.2)));
    if (!usual) continue;
    const ratios = places.map((values) => quantile(values, 0.8) / usual);
    const hits = ratios.filter((ratio) => ratio <= LIMITS.copied).length;
    const copies = change.reduce((sum, value, i) => sum + Number(i > 0 && value <= LIMITS.copied * usual), 0);
    if (!hits) ratio = Math.min(ratio, ...ratios);
    // The shortest interval that fits is the right one: its multiples fit as well. If it explains
    // less than half of the copies, they come by chance or only in a part of the video.
    else if (hits / period >= copies / change.length / 2) return { ratio: Math.min(...ratios), hits, period, copies, usual };
  }
  return { ratio, hits: 0, period: 1, copies: 0, usual: median(change.subarray(1)) };
}
type Copies = ReturnType<typeof findCopies>;

export interface Jump {
  at: number;
  /** How many times larger than any other change nearby. */
  times: number;
  likeness: number;
  /** Set when a second jump soon after leads back to the scene from before. */
  back?: number;
}

/** Frames where the picture changes far more than in the frames around them. */
export function findJumps(f: Frames, areas: Uint16Array): Jump[] {
  const values = f.jump.subarray(0, f.measured);
  const jumps: Jump[] = [];
  for (let at = 1; at < values.length; at++) {
    const before = largest(values, at - NEAR, at - 1, 0.05);
    if (values[at] < LIMITS.jumpLevels || values[at] < LIMITS.cut * before) continue;
    const alike = likeness(areas, at - 1, at);
    const insert = alike < LIMITS.foreign ? findReturn(values, areas, at, before) : null;
    const times = values[at] / largest(values, at + 1, at + NEAR, before);
    if (insert) {
      jumps.push({ at, likeness: alike, ...insert });
      at = insert.back;
    } else if (times >= LIMITS.jump || (times >= LIMITS.cut && alike < LIMITS.foreign)) {
      jumps.push({ at, likeness: alike, times });
    }
  }
  return jumps;
}

/** Looks for the end of a short insert. How much moves inside it doesn't matter. */
function findReturn(values: Float32Array, areas: Uint16Array, at: number, before: number) {
  for (let back = at + 1; back <= Math.min(values.length - 1, at + NEAR); back++) {
    const around = largest(values, back + 1, back + NEAR, before);
    const times = Math.min(values[at], values[back]) / around;
    if (times >= LIMITS.jump && likeness(areas, at - 1, back) >= LIMITS.sameScene) return { back, times };
  }
  return null;
}

function jumps(f: Frames, areas: Uint16Array, found: Jump[], { usual }: Copies): Result {
  if (f.measured <= NEAR) return { level: "skipped", summary: "Too few frames to compare." };
  let cuts = 0;
  const findings = found.map(({ at, times, back, likeness }): Finding => {
    const event = { from: at, to: back ? back - 1 : at };
    const size = `The picture changes ${times.toFixed(1)} times more than in the frames around it`;
    if (back)
      return {
        ...event,
        level: "flag",
        title: `${plural(back - at, "foreign frame")} inserted`,
        detail: `${size}, and then returns to the scene from before.`,
      };
    if (likeness < LIMITS.sameScene) {
      cuts++;
      return { ...event, level: "notice", title: "Cut to another picture", detail: `${size}.` };
    }
    // Slides and screen recordings stand still and then change in one step.
    if (usual < LIMITS.still / 2)
      return { ...event, level: "notice", title: "Change in one step", detail: `${size}. Between such steps it stands almost still.` };
    return {
      ...event,
      level: "flag",
      title: "Jump inside a scene",
      detail: `${size}, but the scene stays the same. Frames were probably removed or replaced here.`,
    };
  });
  const flags = findings.filter((e) => e.level === "flag").length;
  return {
    level: worst(findings.map((e) => e.level)),
    summary: flags
      ? `${plural(flags, "jump")} that no movement in the scene explains.`
      : cuts
        ? `${plural(cuts, "cut")} to another picture, as in any edited video, and no jump inside a scene.`
        : findings.length
          ? `${plural(findings.length, "change")} in one step, as in slides and screen recordings.`
          : "No sudden jump. A cut where nothing moves would stay unnoticed.",
    value: found.length ? round(found.reduce((most, jump) => Math.max(most, jump.times), 0)) : null,
    findings,
  };
}

/** Footage that shows up twice although something moves in it. */
function repeats(f: Frames, areas: Uint16Array): Result {
  const count = Math.min(f.measured, REPEAT_FRAMES);
  if (count < 3 * LIMITS.repeatRun) return { level: "skipped", summary: "Too short to hold a repeat." };
  // Overall brightness is left out, so that a copy with adjusted exposure still counts.
  const means = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = i * AREAS; k < (i + 1) * AREAS; k++) sum += areas[k];
    means[i] = sum / AREAS;
  }
  const SCALE = AREA_SCALE * AREAS;
  /** Mean difference in levels, or infinity as soon as it is certain to exceed `most`. */
  const distance = (a: number, b: number, most = Infinity): number => {
    const shift = means[a] - means[b];
    const stop = most * SCALE;
    let sum = 0;
    // In strides, so that a difference in one corner shows up early.
    for (let start = 0; start < 8; start++) {
      for (let k = start; k < AREAS; k += 8) sum += Math.abs(areas[a * AREAS + k] - areas[b * AREAS + k] - shift);
      if (sum > stop) return Infinity;
    }
    return sum / SCALE;
  };
  /** How much the picture changes within 2 to 4 frames: what a real copy is compared with. */
  const motion = Float32Array.from({ length: count }, (_, i) => {
    let least = Infinity;
    for (const step of [-4, -3, -2, 2, 3, 4])
      if (i + step >= 0 && i + step < count) least = Math.min(least, distance(i, i + step));
    return least;
  });

  const moving = motion.map((m) => (m >= LIMITS.repeat ? 1 : 0));
  if (moving.reduce((a, b) => a + b) < LIMITS.repeatRun)
    return { level: "skipped", summary: "The picture hardly moves, so a repeat can’t be told from standing still." };
  const close = (a: number, b: number) => distance(a, b, 2 * LIMITS.repeat);
  const covered = new Uint8Array(count);
  const findings: Finding[] = [];
  for (let first = 0; first < count; first += LIMITS.repeatRun / 2) {
    if (!moving[first]) continue;
    for (let second = first + LIMITS.repeatRun; second < count; second++) {
      if (!moving[second] || covered[second] || close(first, second) === Infinity) continue;
      const lag = second - first;
      let from = first;
      let to = first;
      let sum = close(first, second);
      let moved = motion[second];
      for (let d; from > 0 && (d = close(from - 1, from - 1 + lag)) < Infinity; from--) {
        sum += d;
        moved += motion[from - 1 + lag];
      }
      for (let d; to + lag < count - 1 && (d = close(to + 1, to + 1 + lag)) < Infinity; to++) {
        sum += d;
        moved += motion[to + 1 + lag];
      }
      const length = to - from + 1;
      if (length < LIMITS.repeatRun || sum > LIMITS.repeat * Math.min(length, moved)) continue;
      covered.fill(1, from + lag, to + lag + 1);
      findings.push({
        level: "flag",
        title: `${plural(length, "frame")} shown before`,
        detail: `The same pictures as in frames ${number(from)} to ${number(to)}. They differ by ${(sum / length).toFixed(2)} of 255 levels, while the scene itself changes by ${(moved / length).toFixed(2)} within a few frames.`,
        from: from + lag,
        to: to + lag,
        twin: from,
      });
    }
  }
  findings.sort((a, b) => a.from - b.from);
  return {
    level: worst(findings.map((e) => e.level)),
    summary: findings.length ? `${plural(findings.length, "section")} repeated from an earlier place.` : "No moving section appears twice.",
    findings,
  };
}

function frozen(f: Frames): Result {
  const change = f.change.subarray(0, f.measured);
  if (change.length <= NEAR) return { level: "skipped", summary: "Too few frames to compare." };
  const usual = median(change.subarray(1));
  if (usual < LIMITS.still)
    return { level: "skipped", summary: "At least half of the frames hardly differ from the one before, so frozen ones don’t stand out.", value: round(usual) };
  const limit = Math.min(LIMITS.still, LIMITS.frozen * usual);
  const findings: Finding[] = [];
  for (let from = 2; from < change.length; from++) {
    let to = from;
    let sum = 0;
    while (to < change.length && change[to] < limit) sum += change[to++];
    // A copied frame stops all change at once. A camera that comes to rest does so gradually.
    const abrupt = sum / (to - from) <= LIMITS.frozen * Math.min(change[from - 1], change[to] ?? 0);
    if (to - from >= LIMITS.frozenRun && abrupt)
      findings.push({
        level: "anomaly",
        title: `${plural(to - from, "frozen frame")}`,
        detail: `The picture stands still here, while a frame usually differs from the last one by ${usual.toFixed(1)} of 255 levels.`,
        from,
        to: to - 1,
      });
    from = to;
  }
  return {
    level: worst(findings.map((e) => e.level)),
    summary: findings.length ? `The picture freezes ${findings.length === 1 ? "once" : `${number(findings.length)} times`}.` : "The picture never stands still.",
    findings,
  };
}

/** Copies at a fixed interval, which are left when a video gets a higher frame rate. */
function conversion(f: Frames, _areas: Uint16Array, _jumps: Jump[], { ratio, hits, period, copies, usual }: Copies): Result {
  // From 25 to 30 frames per second, every sixth frame is a copy.
  if (f.measured < 6 * LIMITS.place) return { level: "skipped", summary: "Too few frames to find a pattern." };
  if (usual < LIMITS.still) return { level: "skipped", summary: "The picture changes too little or too unevenly to tell repeated frames apart." };
  const value = Number.isFinite(ratio) ? round(ratio) : null;
  if (!hits) return { level: "verified", summary: "No pattern of repeated frames runs through the whole video.", value };
  const rate = 1 / median(f.time.slice(1).map((time, i) => time - f.time[i]));
  const first = f.change.findIndex((value, i) => i > 0 && value <= LIMITS.copied * usual);
  return {
    level: "anomaly",
    summary: `${hits} of every ${period} frames ${hits === 1 ? "repeats" : "repeat"} the one before: converted from about ${(rate * (1 - hits / period)).toFixed(0)} to ${rate.toFixed(0)} frames per second.`,
    value,
    findings: [
      {
        level: "anomaly",
        title: "First repeated frame",
        detail: `This frame hardly differs from the one before, like ${number(copies - 1)} others.`,
        from: first,
        to: first,
      },
    ],
  };
}

/** The medians on both sides of a frame, smaller one first. */
const beforeAndAfter = (values: Float32Array, at: number) =>
  [median(values.subarray(at - NEAR, at)), median(values.subarray(at, at + NEAR))].sort((a, b) => a - b);

function grain(f: Frames, areas: Uint16Array, jumps: Jump[]): Result {
  const noise = f.noise.subarray(0, f.measured);
  if (noise.length < 3 * NEAR) return { level: "skipped", summary: "Too short to compare sections." };
  const steps: { at: number; ratio: number; from: number; to: number }[] = [];
  for (let at = NEAR; at <= noise.length - NEAR; at++) {
    if (jumps.some((jump) => Math.abs(jump.at - at) < NEAR)) continue; // another scene has other grain
    const before = noise.slice(at - NEAR, at).sort();
    const after = noise.slice(at, at + NEAR).sort();
    const space = Math.max(after[0] - before[NEAR - 1], before[0] - after[NEAR - 1]);
    const spread = Math.max(after[NEAR - 1] - after[0], before[NEAR - 1] - before[0], 0.001);
    const [from, to] = [median(before), median(after)];
    if (space < LIMITS.grain * spread || Math.abs(to - from) < LIMITS.grainShare * Math.max(from, to)) continue;
    const [darker, lighter] = beforeAndAfter(f.brightness, at);
    const [calmer, faster] = beforeAndAfter(f.jump, at);
    if (lighter - darker > LIMITS.grainLight || faster > LIMITS.grainMotion * Math.max(calmer, LIMITS.still)) continue;
    const last = steps.at(-1);
    if (last && at - last.at < NEAR) {
      if (space / spread > last.ratio) steps[steps.length - 1] = { at, ratio: space / spread, from, to };
    } else steps.push({ at, ratio: space / spread, from, to });
  }
  const findings: Finding[] = [];
  for (let i = 0; i < steps.length; i++) {
    const [start, end] = [steps[i], steps[i + 1]];
    const levels = `${start.from.toFixed(2)} to ${start.to.toFixed(2)}`;
    if (end && start.to > start.from !== end.to > end.from) {
      findings.push({
        level: "flag",
        title: "Section with other grain",
        detail: `The fine grain goes from ${levels} levels at the first frame and back after the last one, without a cut. This section was probably processed separately.`,
        from: start.at,
        to: end.at - 1,
      });
      i++;
    } else
      findings.push({
        level: "anomaly",
        title: "Grain changes and stays",
        detail: `The fine grain goes from ${levels} levels within one frame, without a cut.`,
        from: start.at,
        to: start.at,
      });
  }
  return {
    level: worst(findings.map((e) => e.level)),
    summary: findings.length ? `${plural(findings.length, "place")} where the fine grain changes from one frame to the next.` : "The fine grain changes only gradually, or at cuts.",
    value: round(median(noise)),
    findings,
  };
}

/** Rules that need only the list of frames, and rules that also need their pixels. */
const FRAME_RULES = { timing };
const PIXEL_RULES = { keyframes, jumps, repeats, grain, frozen, conversion };

const UNITS: Partial<Record<Check["id"], Pick<Check, "limit" | "suspicious" | "unit">>> = {
  timing: { limit: LIMITS.gap, suspicious: "above", unit: "times the usual distance" },
  jumps: { limit: LIMITS.jump, suspicious: "above", unit: "times the largest change nearby" },
  conversion: { limit: LIMITS.copied, suspicious: "below", unit: "of the usual change" },
};

const finish = (id: Check["id"], result: Result): Check => ({
  id,
  value: null,
  ...(UNITS[id] ?? { limit: null, suspicious: "above", unit: "" }),
  findings: [],
  ...result,
});

export const checkFrames = (f: Frames): Check[] => [finish("timing", FRAME_RULES.timing(f))];

export function checkPixels(f: Frames, areas: Uint16Array): Check[] {
  const found = findJumps(f, areas);
  const copies = findCopies(f.change.subarray(0, f.measured));
  return Object.entries(PIXEL_RULES).map(([name, rule]) => {
    const id = name as Check["id"];
    const check = finish(id, rule(f, areas, found, copies));
    // Key frames are known without the pixels.
    const seen = id === "keyframes" ? f.count : id === "repeats" ? Math.min(f.measured, REPEAT_FRAMES) : f.measured;
    if (seen === f.count || check.level === "skipped") return check;
    // A check can't pass what it hasn't seen.
    const level = check.level === "verified" ? "skipped" : check.level;
    return { ...check, level, summary: `${check.summary} Only the first ${number(seen)} frames were checked.` };
  });
}
