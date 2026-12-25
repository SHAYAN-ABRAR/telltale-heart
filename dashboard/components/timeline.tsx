"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { bytes, count } from "@/lib/format";
import { quantile } from "@/lib/frame-checks";
import type { FramePlayer } from "@/lib/player";
import { frameAt, timecode } from "@/lib/timecode";
import { measured, type Finding, type Frames, type PixelColumn } from "@/lib/types";
import { usePlayerState } from "@/lib/use-player";

/** Width of one frame in the lower strip, height of one lane, both in CSS pixels. */
const CELL = 8;
const LANE = 26;
const GAP = 6;
const RULER = 18;
const MARKS = 5;
const OVERVIEW = { ruler: 18, findings: 10, change: 26 };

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
const SEVERITY_COLORS = ["", "--color-faint", "--color-anomaly", "--color-flag"];

export function Timeline({ player, frames, findings }: { player: FramePlayer; frames: Frames; findings: Finding[] }) {
  const { frame } = usePlayerState(player);
  const [hover, setHover] = useState<number | null>(null);
  /** While someone drags in the strip, it must not move under the pointer. */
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
    const height = OVERVIEW.ruler + OVERVIEW.findings + GAP + OVERVIEW.change;
    const { context, color } = prepare(canvas, width, height);
    drawRuler(context, color, width, total);

    // One bar per pixel column with the largest change in it.
    const base = height;
    const bars = new Float32Array(Math.ceil(width));
    for (let i = 0; i < frames.measured; i++) {
      const x = Math.min(bars.length - 1, Math.floor(((time[i] - start) / total) * width));
      bars[x] = Math.max(bars[x], frames.change[i]);
    }
    const spread = Math.ceil(width / frames.count);
    context.fillStyle = color("--color-faint");
    bars.forEach((value, x) => {
      const bar = Math.min(1, value / scales[1].high) * OVERVIEW.change;
      if (value) context.fillRect(x, base - bar, spread, bar);
    });

    for (const { level, from, to } of [...findings].sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level])) {
      const x = ((time[from] - start) / total) * width;
      const end = ((time[to] + duration[to] - start) / total) * width;
      context.fillStyle = color(SEVERITY_COLORS[SEVERITY[level]]);
      context.fillRect(x, OVERVIEW.ruler, Math.max(2, end - x), OVERVIEW.findings);
    }
  }, [frames, findings, scales, width, time, duration, start, total]);

  useEffect(() => {
    const canvas = strip.current;
    if (!canvas || !width) return;
    const height = RULER + MARKS + LANES.length * (LANE + GAP);
    const { context, color } = prepare(canvas, width, height);
    context.font = `10px ${getComputedStyle(canvas).fontFamily}`;
    for (let i = first; i < Math.min(frames.count, first + visible); i++) {
      const x = (i - first) * CELL;
      if (i === frame || i === hover) {
        context.fillStyle = color(i === frame ? "--color-edge" : "--color-line");
        context.fillRect(x, 0, CELL, height);
      }
      if (i % 10 === 0) {
        context.fillStyle = color("--color-faint");
        context.fillRect(x, RULER - 4, 1, 4);
        if (i % 20 === 0) context.fillText(String(i), x + 3, RULER - 5);
      }
      if (marks[i]) {
        context.fillStyle = color(SEVERITY_COLORS[marks[i]]);
        context.fillRect(x, RULER, CELL, MARKS - 1);
      }
      LANES.forEach(({ column, line }, lane) => {
        const value = valueAt(frames, column, i);
        if (value === null) return;
        const { low, high } = scales[lane];
        const y = Math.max(2, Math.min(1, (value - low) / (high - low)) * LANE);
        const base = RULER + MARKS + (lane + 1) * (LANE + GAP);
        const bright = i === frame || (column === "bytes" && frames.key[i] === 1);
        context.fillStyle = color(bright ? "--color-ink" : "--color-faint");
        if (line) context.fillRect(x, base - y, CELL, 2);
        else context.fillRect(x + 1, base - y, CELL - 2, y);
      });
    }
  }, [frames, marks, scales, width, first, visible, frame, hover]);

  const share = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  };
  const inOverview = (event: PointerEvent<HTMLElement>) => frameAt(time, start + share(event) * total);
  const inStrip = (event: PointerEvent<HTMLElement>) => Math.min(last, first + Math.floor((share(event) * width) / CELL));
  const position = (i: number) => `${(100 * (time[Math.min(last, i)] - start)) / total}%`;

  return (
    <section aria-label="Timeline" className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 bg-panel px-3 py-3 select-none">
      <div className="text-xs leading-none" style={{ paddingTop: OVERVIEW.ruler }}>
        <div style={{ height: OVERVIEW.findings + GAP }} className="text-soft">Findings</div>
        <div style={{ height: OVERVIEW.change }} className="flex items-end text-soft">Change</div>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Position in the video"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={frame}
        aria-valuetext={`Frame ${frame}, ${timecode(time, frame)}`}
        className="relative touch-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          player.seek(inOverview(event));
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) player.seek(inOverview(event));
          else setHover(inOverview(event));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <canvas ref={overview} className="figures block w-full" />
        <div
          className="pointer-events-none absolute inset-y-0 border-x border-faint bg-white/5"
          style={{ top: OVERVIEW.ruler, left: position(first), right: `calc(100% - ${position(first + visible - 1)})` }}
        />
        <div className="pointer-events-none absolute inset-y-0 w-px bg-ink" style={{ left: position(frame) }} />
      </div>

      <dl className="mt-3 text-xs leading-none" style={{ paddingTop: 2 }}>
        <div className="flex items-center justify-between" style={{ height: RULER + MARKS - 2 }}>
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
        className="mt-3 touch-none"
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
        <canvas ref={strip} className="figures block w-full" />
      </div>
    </section>
  );
}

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
  canvas.style.height = `${height}px`;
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
    context.fillRect(x, OVERVIEW.ruler - 8, 1, 5);
    if (x + 50 < width) context.fillText(`${seconds >= 3600 ? `${whole[0]}:` : ""}${whole[1]}:${rest}`, x + 4, OVERVIEW.ruler - 8);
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
