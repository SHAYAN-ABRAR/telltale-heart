import { CircleCheck, CircleDashed, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import type { Level } from "@/lib/types";

export const LEVELS: Record<Level, { icon: LucideIcon; color: string; label: string }> = {
  flag: { icon: OctagonAlert, color: "text-flag", label: "Manipulation" },
  anomaly: { icon: TriangleAlert, color: "text-anomaly", label: "Anomaly" },
  notice: { icon: Info, color: "text-soft", label: "Note" },
  verified: { icon: CircleCheck, color: "text-verified", label: "Passed" },
  skipped: { icon: CircleDashed, color: "text-faint", label: "Not judged" },
};

export function LevelIcon({ level, size = 16 }: { level: Level; size?: number }) {
  const { icon: Icon, color, label } = LEVELS[level];
  return <Icon size={size} className={`shrink-0 ${color}`} role="img" aria-label={label} />;
}

export function Button({ className = "", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-2 rounded-md border border-edge bg-line px-3 whitespace-nowrap hover:border-faint disabled:opacity-40 disabled:hover:border-edge ${className}`}
      {...props}
    />
  );
}

export function IconButton({ label, className = "", ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md text-soft hover:bg-line hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent ${className}`}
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
