"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { bytes, count } from "@/lib/format";
import type { FramePlayer } from "@/lib/player";
import { timecode } from "@/lib/timecode";
import { measured, type Finding, type Frames, type PixelColumn } from "@/lib/types";
import { usePlayerState } from "@/lib/use-player";
import { Facts, Section, type FactRow } from "./section";
import { LEVELS } from "./ui";

const ROW = 24;
const HEADER = 28;
/** Rows kept ready above and below the visible ones. */
const SPARE = 10;

const COLUMNS: [title: string, about: string][] = [
  ["Frame", "K marks a key frame."],
  ["Seconds", "The time stored in the file."],
  ["Size", "Bytes this frame takes in the file."],
  ["Change", "Mean difference to the frame before, in levels of 255."],
  ["Grain", "Strength of the fine grain, in levels of 255."],
  ["Blocks", "Steps at the edges of 8×8 blocks compared with steps inside them. 1 means none are visible."],
];

const LEVELS_OF = " of 255";
const PIXEL_ROWS: [name: string, column: PixelColumn, unit: string][] = [
  ["Brightness", "brightness", LEVELS_OF],
  ["Change", "change", LEVELS_OF],
  ["New content", "jump", LEVELS_OF],
  ["Grain", "noise", LEVELS_OF],
  ["Blocks", "blockiness", " times"],
];

export function TelemetryTab({ player, frames, findings }: { player: FramePlayer; frames: Frames; findings: Finding[] }) {
  const { frame } = usePlayerState(player);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });

  /** The most serious finding at every frame that has one. */
  const levels = useMemo(() => {
    const result = new Map<number, Finding["level"]>();
    for (const level of ["notice", "anomaly", "flag"] as const)
      for (const { from, to } of findings.filter((finding) => finding.level === level))
        for (let i = from; i <= to; i++) result.set(i, level);
    return result;
  }, [findings]);
  const flagged = useMemo(() => [...levels.keys()].sort((a, b) => a - b), [levels]);
  const total = flaggedOnly ? flagged.length : frames.count;
  const row = flaggedOnly ? flagged.indexOf(frame) : frame;
  const first = Math.max(0, Math.floor(view.top / ROW) - SPARE);
  const rows = Array.from({ length: Math.max(0, Math.min(total - first, Math.ceil(view.height / ROW) + 2 * SPARE)) }, (_, i) =>
    flaggedOnly ? flagged[first + i] : first + i,
  );

  useEffect(() => {
    const element = scroller.current!;
    const observer = new ResizeObserver(() => setView({ top: element.scrollTop, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Follows the player, but only once its frame leaves the visible part.
  useEffect(() => {
    const element = scroller.current!;
    const space = element.clientHeight - HEADER;
    const y = row * ROW;
    if (row >= 0 && (y < element.scrollTop || y + ROW > element.scrollTop + space)) element.scrollTop = y - space / 2;
  }, [row]);

  return (
    <div className="flex h-full flex-col">
      <Section title={`Frame ${count(frame)}`}>
        <Facts rows={describe(frames, frame)} />
      </Section>
      <label className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-soft">
        <input
          type="checkbox"
          checked={flaggedOnly}
          onChange={(event) => setFlaggedOnly(event.target.checked)}
          disabled={!flagged.length && !flaggedOnly}
          className="accent-ink"
        />
        Only frames with findings <span className="figures">({count(flagged.length)})</span>
      </label>
      <div
        ref={scroller}
        data-testid="frame-table"
        className="min-h-80 flex-1 overflow-y-auto border-t border-line max-lg:h-[60dvh] max-lg:flex-none"
        onScroll={(event) => setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
      >
        <table className="figures w-full table-fixed text-right text-xs" aria-rowcount={total + 1}>
          <thead className="sticky top-0 z-10 bg-panel">
            <tr style={{ height: HEADER }}>
              {COLUMNS.map(([title, about]) => (
                <th key={title} title={about} scope="col" className="px-1 font-sans font-normal text-soft first:pl-4 last:pr-4">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr style={{ height: first * ROW }} />}
            {rows.map((i) => {
              const show = (column: PixelColumn) => measured(frames, column, i)?.toFixed(2) ?? "–";
              const level = levels.get(i);
              return (
                <tr
                  key={i}
                  style={{ height: ROW }}
                  aria-current={i === frame || undefined}
                  onClick={() => player.go(i)}
                  className={`cursor-pointer ${i === frame ? "bg-edge" : "hover:bg-line"}`}
                >
                  <td className="relative px-1 pl-4">
                    {level && <span title={LEVELS[level].label} className={`absolute inset-y-0.5 left-1 w-1 rounded-full ${LEVELS[level].fill}`} />}
                    {frames.key[i] === 1 && <span className="float-left text-soft">K</span>}
                    <button type="button" aria-label={`Go to frame ${i}`}>
                      {i}
                    </button>
                  </td>
                  <td className={`px-1 ${i === frame ? "" : "text-soft"}`}>{frames.time[i].toFixed(3)}</td>
                  <td className="px-1">{bytes(frames.bytes[i])}</td>
                  <td className="px-1">{show("change")}</td>
                  <td className="px-1">{show("noise")}</td>
                  <td className="px-1 pr-4">{show("blockiness")}</td>
                </tr>
              );
            })}
            {first + rows.length < total && <tr style={{ height: (total - first - rows.length) * ROW }} />}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function describe(frames: Frames, frame: number): FactRow[] {
  return [
    ["Timecode", timecode(frames.time, frame)],
    ["Time", `${frames.time[frame].toFixed(6)} s`],
    ["Shown for", `${(1000 * frames.duration[frame]).toFixed(2)} ms`],
    ["Type", frames.key[frame] ? "Key frame" : "Built on other frames"],
    ["Size", `${count(frames.bytes[frame])} bytes`],
    ...PIXEL_ROWS.map(([name, column, unit]): FactRow => {
      const value = measured(frames, column, frame);
      return [name, value === null ? "–" : `${value.toFixed(3)}${unit}`];
    }),
  ];
}
