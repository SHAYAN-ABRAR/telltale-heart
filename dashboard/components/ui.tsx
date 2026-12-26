import { CircleCheck, CircleDashed, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { CHECKS } from "@/lib/checks";
import { plural } from "@/lib/format";
import type { Level } from "@/lib/types";

interface Look {
  icon: LucideIcon;
  label: string;
  /** What a number of them is called. */
  tally: (count: number) => string;
  text: string;
  fill: string;
  card: string;
  /** Height of the signal bar in percent. */
  height: number;
}

/** From the most to the least serious. */
export const LEVELS: Record<Level, Look> = {
  flag: {
    icon: OctagonAlert,
    label: "Manipulation",
    tally: (count) => plural(count, "manipulation"),
    text: "text-flag",
    fill: "bg-flag",
    card: "border-flag/35 bg-flag/10",
    height: 100,
  },
  anomaly: {
    icon: TriangleAlert,
    label: "Anomaly",
    tally: (count) => (count === 1 ? "1 anomaly" : `${count} anomalies`),
    text: "text-anomaly",
    fill: "bg-anomaly",
    card: "border-anomaly/35 bg-anomaly/10",
    height: 62,
  },
  notice: {
    icon: Info,
    label: "Note",
    tally: (count) => plural(count, "note"),
    text: "text-soft",
    fill: "bg-soft",
    card: "border-line bg-raised",
    height: 38,
  },
  verified: {
    icon: CircleCheck,
    label: "Passed",
    tally: (count) => `${count} passed`,
    text: "text-verified",
    fill: "bg-verified",
    card: "border-verified/35 bg-verified/10",
    height: 20,
  },
  skipped: {
    icon: CircleDashed,
    label: "Not judged",
    tally: (count) => `${count} not judged`,
    text: "text-faint",
    fill: "bg-edge",
    card: "border-line bg-raised",
    height: 9,
  },
};

export function LevelIcon({ level, size = 16 }: { level: Level; size?: number }) {
  const { icon: Icon, text, label } = LEVELS[level];
  return <Icon size={size} className={`shrink-0 ${text}`} role="img" aria-label={label} />;
}

/** "1 manipulation, 1 anomaly, 6 passed": how many checks came to which result. */
export const tally = (levels: Level[]): [Level, string][] =>
  (Object.keys(LEVELS) as Level[]).flatMap((level): [Level, string][] => {
    const count = levels.filter((candidate) => candidate === level).length;
    return count ? [[level, LEVELS[level].tally(count)]] : [];
  });

/**
 * All checks at a glance: one bar each, in the order of `CHECKS`, and the more serious the higher.
 * A file without a finding gives a flat line.
 */
export function SignalBars({ levels, className = "", rise = false }: { levels: Level[]; className?: string; rise?: boolean }) {
  return (
    <div role="img" aria-label={tally(levels).map(([, text]) => text).join(", ")} className={`flex ${className}`}>
      {levels.map((level, i) => (
        <span key={CHECKS[i].id} title={`${CHECKS[i].title}: ${LEVELS[level].label}`} className="flex h-full flex-1 items-end">
          <span
            className={`w-2 origin-bottom rounded-xs ${LEVELS[level].fill} ${rise ? "motion-safe:animate-rise" : ""}`}
            style={{ height: `${LEVELS[level].height}%`, animationDelay: `${45 * i}ms` }}
          />
        </span>
      ))}
    </div>
  );
}

const BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 font-medium whitespace-nowrap disabled:opacity-40";
const KINDS = {
  primary: "bg-ink text-canvas hover:bg-white",
  secondary: "border border-line bg-raised hover:border-edge disabled:hover:border-line",
  quiet: "text-soft hover:bg-raised hover:text-ink",
};

/** For links that look like a button. */
export const buttonClass = (kind: keyof typeof KINDS = "secondary") => `${BUTTON} ${KINDS[kind]}`;

export function Button({ kind, className = "", ...props }: ComponentProps<"button"> & { kind?: keyof typeof KINDS }) {
  return <button type="button" className={`${buttonClass(kind)} ${className}`} {...props} />;
}

/** Opens beside the app, because leaving it would end a check that is still running. */
export function OutLink(props: { href: string; children: React.ReactNode }) {
  return <a target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-soft" {...props} />;
}

export function IconButton({ label, className = "", ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-soft hover:bg-raised hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-soft ${className}`}
      {...props}
    />
  );
}

/** A real share of work done, or an empty bar while the total is unknown. */
export function Progress({ done, total, label }: { done: number; total: number | null; label: string }) {
  const share = total ? Math.min(1, done / total) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={total ? Math.floor(100 * share) : undefined}
      className="h-1 overflow-hidden rounded-full bg-edge"
    >
      <div className="h-full bg-ink" style={{ width: `${100 * share}%` }} />
    </div>
  );
}

/** A small picture out of a video. It is part of the page's own data, so there is nothing to optimise. */
export function Shot({ image, alt = "", fit = "object-cover", className = "" }: { image: string; alt?: string; fit?: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={image} alt={alt} draggable={false} className={`${fit} ${className}`} />;
}
