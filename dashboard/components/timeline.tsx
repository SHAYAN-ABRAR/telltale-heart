"use client";

import { memo, useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { cellWidth, pictureAt, STRIP_HEIGHT } from "@/lib/filmstrip";
import { bytes, count, plural } from "@/lib/format";
import { quantile } from "@/lib/frame-checks";
import type { FramePlayer } from "@/lib/player";
import type { Picture } from "@/lib/protocol";
import { frameAt, timecode } from "@/lib/timecode";
import { measured, type Finding, type Frames, type PixelColumn } from "@/lib/types";
import { usePlayerState } from "@/lib/use-player";
import { LevelIcon, Shot } from "./ui";

/** The upper part shows the whole video. Heights from top to bottom, in CSS pixels. */
const RULER = 20;
const MARKS = 13;
const CHANGE = 26;
const FILM = RULER + MARKS;
const OVERVIEW = FILM + STRIP_HEIGHT + 4 + CHANGE;

/** The lower part shows single frames: width of one, height of one lane. */
const CELL = 8;
const LANE = 24;
const GAP = 7;
const NUMBERS = 18;
const BAND = 5;
const DETAIL = NUMBERS + BAND + 4 * (LANE + GAP);

/** Grain and blocks hardly vary, so they are drawn as a line in their own range instead of bars from 0. */
const LANES: { label: string; about: string; column: "bytes" | PixelColumn; line?: true }[] = [
  { label: "Size", about: "Bytes this frame takes in the file. Key frames are brighter.", column: "bytes" },
  { label: "Change", about: "Mean difference to the frame before, in levels of 255.", column: "change" },
  { label: "Grain", about: "Strength of the fine grain, in levels of 255.", column: "noise", line: true },
  { label: "Blocks", about: "Steps at the edges of 8×8 blocks compared with steps inside them.", column: "blockiness", line: true },
];

const valueAt = (frames: Frames, column: "bytes" | PixelColumn, frame: number) =>
  column === "bytes" ? frames.bytes[frame] : measured(frames, column, frame);

function show(frames: Frames, column: "bytes" | PixelColumn, frame: number): string {
  const value = valueAt(frames, column, frame);
  if (value === null) return "–";
  return column === "bytes" ? bytes(value) : value.toFixed(2);
}

const SEVERITY = { notice: 1, anomaly: 2, flag: 3 };
const COLORS = ["--color-faint", "--color-soft", "--color-anomaly", "--color-flag"];
/** How near to a mark a click still leads to it, in CSS pixels. */
const REACH = 8;

interface Props {
  player: FramePlayer;
  frames: Frames;
  findings: Finding[];
  pictures: Picture[];
  aspect: number;
}

export function Timeline({ player, frames, findings, pictures, aspect }: Props) {
  const { frame } = usePlayerState(player);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState(false);
  /** While someone drags in the lower part, it must not move under the pointer. */
  const [held, setHeld] = useState<number | null>(null);
  const overview = useRef<HTMLCanvasElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  const width = useWidth(overview);

  const { time, duration } = frames;
  const last = frames.count - 1;
  const start = time[0];
  const total = Math.max(1e-6, time[last] + duration[last] - start);
  const visible = Math.max(1, Math.floor(width / CELL));
  const first = held ?? Math.max(0, Math.min(frame - (visible >> 1), frames.count - visible));
  const pointed = hover ?? frame;

  /** The most serious finding at every frame. */
  const marks = useMemo(() => {
    const result = new Uint8Array(time.length);
    for (const { level, from, to } of findings)
      for (let i = from; i <= to; i++) result[i] = Math.max(result[i], SEVERITY[level]);
    return result;
  }, [findings, time]);
  const scales = useMemo(() => LANES.map(({ column, line }) => scale(frames, column, line)), [frames]);

  useEffect(() => {
    const canvas = overview.current;
    if (!canvas || !width) return;
    const { context, color } = prepare(canvas, width, OVERVIEW);
    const at = (seconds: number) => ((seconds - start) / total) * width;
    drawRuler(context, color, width, total);

    // One bar per pixel column, with the largest change and the most serious finding in it.
    const bars = new Float32Array(Math.ceil(width));
    const worst = new Uint8Array(bars.length);
    for (let i = 0; i < frames.measured; i++) {
      const x = Math.min(bars.length - 1, Math.floor(at(time[i])));
      bars[x] = Math.max(bars[x], frames.change[i]);
      worst[x] = Math.max(worst[x], marks[i]);
    }
    const spread = Math.ceil(width / frames.count);
    bars.forEach((value, x) => {
      const bar = Math.min(1, value / scales[1].high) * CHANGE;
      context.fillStyle = color(COLORS[worst[x] > 1 ? worst[x] : 0]);
      if (value) context.fillRect(x, OVERVIEW - bar, spread, bar);
    });

    for (const { level, from, to, twin } of [...findings].sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level])) {
      const [x, end] = [at(time[from]), at(time[to] + duration[to])];
      context.fillStyle = context.strokeStyle = color(COLORS[SEVERITY[level]]);
      if (end - x < 6) {
        // One moment: a pointer above the film and a line through it.
        context.beginPath();
        context.moveTo(x - 5, RULER + 2);
        context.lineTo(x + 5, RULER + 2);
        context.lineTo(x, RULER + 10);
        context.fill();
        context.fillRect(x - 0.75, RULER + 8, 1.5, FILM + STRIP_HEIGHT - RULER - 8);
        continue;
      }
      context.beginPath();
      context.roundRect(x, RULER + 4, end - x, 5, 2.5);
      context.fill();
      context.globalAlpha = 0.35;
      context.fillRect(x, FILM, end - x, STRIP_HEIGHT);
      context.globalAlpha = 1;
      context.fillRect(x, FILM, 1.5, STRIP_HEIGHT);
      context.fillRect(end - 1.5, FILM, 1.5, STRIP_HEIGHT);
      if (twin === undefined) continue;
      // The earlier footage that it repeats is only outlined.
      const [source, sourceEnd] = [at(time[twin]), at(time[twin + to - from] + duration[twin + to - from])];
      context.beginPath();
      context.roundRect(source + 0.75, RULER + 4.75, sourceEnd - source - 1.5, 3.5, 1.75);
      context.stroke();
      context.setLineDash([3, 3]);
      context.strokeRect(source + 0.75, FILM + 0.75, sourceEnd - source - 1.5, STRIP_HEIGHT - 1.5);
      context.setLineDash([]);
    }
  }, [frames, findings, marks, scales, width, time, duration, start, total]);

  useEffect(() => {
    const canvas = strip.current;
    if (!canvas || !width) return;
    const { context, color } = prepare(canvas, width, DETAIL);
    context.font = `10px ${getComputedStyle(canvas).fontFamily}`;
    const base = (lane: number) => NUMBERS + BAND + (lane + 1) * (LANE + GAP);
    context.fillStyle = color("--color-line");
    LANES.forEach((_, lane) => context.fillRect(0, base(lane), width, 1));
    for (let i = first; i < Math.min(frames.count, first + visible); i++) {
      const x = (i - first) * CELL;
      if (i === frame || i === hover) {
        context.fillStyle = color(i === frame ? "--color-edge" : "--color-line");
        context.fillRect(x, 0, CELL, DETAIL);
      }
      if (i % 10 === 0) {
        context.fillStyle = color("--color-faint");
        context.fillRect(x, NUMBERS - 4, 1, 4);
        if (i % 20 === 0) context.fillText(String(i), x + 4, NUMBERS - 5);
      }
      if (marks[i]) {
        context.fillStyle = color(COLORS[marks[i]]);
        context.fillRect(x, NUMBERS, CELL, BAND - 1);
      }
      LANES.forEach(({ column, line }, lane) => {
        const value = valueAt(frames, column, i);
        if (value === null) return;
        const { low, high } = scales[lane];
        const y = Math.max(2, Math.min(1, (value - low) / (high - low)) * LANE);
        const bright = i === frame || (column === "bytes" && frames.key[i] === 1);
        context.fillStyle = color(marks[i] > 1 ? COLORS[marks[i]] : bright ? "--color-ink" : "--color-faint");
        if (line) context.fillRect(x, base(lane) - y, CELL, 2);
        else context.fillRect(x + 1, base(lane) - y, CELL - 2, y);
      });
    }
  }, [frames, marks, scales, width, first, visible, frame, hover]);

  const share = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  };
  const inOverview = (event: PointerEvent<HTMLElement>) => frameAt(time, start + share(event) * total);
  const inStrip = (event: PointerEvent<HTMLElement>) => Math.min(last, first + Math.floor((share(event) * width) / CELL));
  const placeOf = (i: number) => (time[Math.min(last, i)] - start) / total;
  const position = (i: number) => `${100 * placeOf(i)}%`;
  /** The finding whose mark is under the pointer. One frame is often narrower than a pixel. */
  const markAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientY - box.top > FILM) return undefined;
    const x = event.clientX - box.left;
    const distance = ({ from }: Finding) => Math.abs(placeOf(from) * box.width - x);
    const nearest = findings.reduce<Finding | undefined>((best, e) => (best && distance(best) <= distance(e) ? best : e), undefined);
    return nearest && distance(nearest) <= REACH ? nearest : undefined;
  };
  const tips = tip && hover !== null ? findings.filter((e) => e.from <= hover && hover <= e.to) : [];

  return (
    <section
      aria-label="Timeline"
      className="grid shrink-0 grid-cols-[84px_minmax(0,1fr)] gap-x-3 rounded-xl border border-line bg-panel px-4 pt-2 pb-3 select-none sm:grid-cols-[104px_minmax(0,1fr)]"
    >
      <div className="text-xs leading-none text-soft" style={{ paddingTop: RULER }}>
        <div style={{ height: MARKS + STRIP_HEIGHT + 4 }}>{findings.length ? plural(findings.length, "finding") : "Whole video"}</div>
        <div style={{ height: CHANGE }} className="flex items-end" title={LANES[1].about}>
          Change
        </div>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Position in the video"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={frame}
        aria-valuetext={`Frame ${frame}, ${timecode(time, frame)}`}
        className="relative cursor-pointer touch-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          const mark = markAt(event);
          if (mark) player.go(mark.from);
          else player.seek(inOverview(event));
        }}
        onPointerMove={(event) => {
          const at = markAt(event)?.from ?? inOverview(event);
          setHover(at);
          setTip(true);
          if (event.currentTarget.hasPointerCapture(event.pointerId)) player.seek(at);
        }}
        onPointerLeave={() => {
          setHover(null);
          setTip(false);
        }}
      >
        <Filmstrip pictures={pictures} frames={frames} aspect={aspect} width={width} />
        <canvas ref={overview} className="figures relative block w-full" style={{ height: OVERVIEW }} />
        <div
          className="pointer-events-none absolute bottom-0 rounded-sm border border-ink/45 bg-white/5"
          style={{ top: FILM, left: position(first), right: `calc(100% - ${position(first + visible - 1)})` }}
        />
        <div className="pointer-events-none absolute inset-y-0" style={{ left: position(frame) }}>
          <div className="absolute inset-y-0 -left-px w-0.5 bg-white" />
          <div className="absolute top-0 -left-[5px] h-3 w-2.5 rounded-xs rounded-b-full bg-white" />
        </div>
        {tip && hover !== null && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-72 -translate-x-1/2 rounded-lg border border-edge bg-canvas px-3 py-2"
            style={{ left: `clamp(56px, ${position(hover)}, calc(100% - 56px))` }}
          >
            <span className="figures">{timecode(time, hover)}</span> <span className="ml-2 text-soft">Frame {count(hover)}</span>
            {tips.slice(0, 3).map((e) => (
              <span key={`${e.title}${e.from}`} className="mt-1 flex items-center gap-2">
                <LevelIcon level={e.level} size={14} /> {e.title}
              </span>
            ))}
          </div>
        )}
      </div>

      <dl className="mt-3 text-xs leading-none">
        <div className="flex items-center justify-between" style={{ height: NUMBERS + BAND }}>
          <dt className="text-soft">Frame</dt>
          <dd className="figures">{count(pointed)}</dd>
        </div>
        {LANES.map(({ label, about, column }) => (
          <div key={label} title={about} className="flex items-end justify-between" style={{ height: LANE + GAP }}>
            <dt className="text-soft">{label}</dt>
            <dd className="figures">{show(frames, column, pointed)}</dd>
          </div>
        ))}
      </dl>
      <div
        className="mt-3 cursor-pointer touch-none"
        data-testid="strip"
        data-first={first}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setHeld(first);
          player.go(inStrip(event));
        }}
        onPointerMove={(event) => {
          if (held === null) setHover(inStrip(event));
          else player.seek(inStrip(event));
        }}
        onPointerUp={() => setHeld(null)}
        onPointerCancel={() => setHeld(null)}
        onPointerLeave={() => setHover(null)}
      >
        <canvas ref={strip} className="figures block w-full" style={{ height: DETAIL }} />
      </div>
    </section>
  );
}

/** Pictures from all over the video, side by side. Where no frame was measured, the film stays empty. */
const Filmstrip = memo(function Filmstrip(props: { pictures: Picture[]; frames: Frames; aspect: number; width: number }) {
  const { pictures, frames, aspect, width } = props;
  const { time, duration, count: frameCount, measured: known } = frames;
  const end = (frame: number) => time[frame] + duration[frame];
  const cells = Math.max(1, Math.round(width / cellWidth(aspect)));
  return (
    <div aria-hidden="true" className="absolute inset-x-0 flex overflow-hidden rounded-sm bg-canvas" style={{ top: FILM, height: STRIP_HEIGHT }}>
      {Array.from({ length: cells }, (_, i) => {
        const at = time[0] + ((i + 0.5) / cells) * (end(frameCount - 1) - time[0]);
        const picture = known && at < end(known - 1) ? pictureAt(pictures, at) : undefined;
        return (
          <span key={i} className="h-full min-w-0 flex-1 border-r border-black/70 last:border-0">
            {picture && <Shot image={picture.image} className="size-full" />}
          </span>
        );
      })}
    </div>
  );
});

/** The values at the bottom and top of a lane. Single peaks may stick out, so that they don't flatten the rest. */
function scale(frames: Frames, column: "bytes" | PixelColumn, line = false): { low: number; high: number } {
  const length = column === "bytes" ? frames.count : frames.measured;
  const every = Math.max(1, Math.ceil(length / 4000));
  const sample = Array.from({ length: Math.floor(length / every) }, (_, i) => frames[column][i * every]);
  const most = Math.max(1e-6, 1.1 * quantile(sample, 0.98));
  if (!line) return { low: 0, high: most };
  // At least a third of the value, so that a tiny variation doesn't look like a big one.
  const least = 0.9 * quantile(sample, 0.02);
  const middle = (least + most) / 2;
  const half = Math.max(most - least, most / 3) / 2;
  return { low: middle - half, high: middle + half };
}

function prepare(canvas: HTMLCanvasElement, width: number, height: number) {
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const context = canvas.getContext("2d")!;
  context.scale(density, density);
  const styles = getComputedStyle(canvas);
  return { context, color: (name: string) => styles.getPropertyValue(name) };
}

function drawRuler(context: CanvasRenderingContext2D, color: (name: string) => string, width: number, total: number) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const step = steps.find((seconds) => (seconds / total) * width >= 64) ?? 3600;
  context.font = `10px ${getComputedStyle(context.canvas).fontFamily}`;
  context.fillStyle = color("--color-faint");
  for (let i = 0; i * step < total; i++) {
    const x = ((i * step) / total) * width;
    const seconds = i * step;
    const whole = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60].map((part) => String(part).padStart(2, "0"));
    const rest = (seconds % 60).toFixed(step < 1 ? 1 : 0).padStart(step < 1 ? 4 : 2, "0");
    context.fillRect(x, 3, 1, 9);
    if (x + 50 < width) context.fillText(`${seconds >= 3600 ? `${whole[0]}:` : ""}${whole[1]}:${rest}`, x + 5, 12);
  }
}

function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
