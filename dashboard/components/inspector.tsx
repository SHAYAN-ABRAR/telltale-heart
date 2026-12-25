"use client";

import { useCallback, useRef, useState } from "react";
import type { Finding } from "@/lib/types";
import type { Audit } from "@/lib/use-audit";
import { HashTab } from "./hash-tab";
import { MetadataTab } from "./metadata-tab";
import { TelemetryTab } from "./telemetry-tab";
import { VerdictTab } from "./verdict-tab";

/** The short names stand in where the full ones don't fit. */
const TABS = [
  { title: "Verdict & Signals", short: "Verdict" },
  { title: "Container Metadata", short: "Metadata" },
  { title: "Frame Telemetry", short: "Telemetry" },
  { title: "Cryptographic Hash", short: "Hash" },
];

interface Props {
  audit: Audit;
  findings: Finding[];
  onRetryFace?: () => void;
}

export function Inspector({ audit, findings, onRetryFace }: Props) {
  const [selected, setSelected] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const { player, frames } = audit;
  const seek = useCallback(
    (frame: number) => {
      player?.go(frame);
      document.getElementById("viewer")?.scrollIntoView({ block: "nearest" }); // on small screens it's above
    },
    [player],
  );

  return (
    <div className="@container flex h-full flex-col">
      <div role="tablist" aria-label="Inspector" className="grid shrink-0 grid-cols-4 gap-1 border-b border-line p-1.5">
        {TABS.map(({ title, short }, i) => (
          <button
            key={title}
            ref={(element) => void (tabs.current[i] = element)}
            type="button"
            role="tab"
            id={`tab-${i}`}
            aria-label={title}
            aria-selected={i === selected}
            aria-controls="tab-panel"
            tabIndex={i === selected ? 0 : -1}
            onClick={() => setSelected(i)}
            onKeyDown={(event) => {
              const target = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: TABS.length - 1 }[event.key];
              if (target === undefined) return;
              event.preventDefault(); // the same keys step through the frames elsewhere
              const next = (target + TABS.length) % TABS.length;
              setSelected(next);
              tabs.current[next]?.focus();
            }}
            className={`h-8 rounded-lg px-1 whitespace-nowrap ${i === selected ? "bg-raised font-medium text-ink" : "text-soft hover:text-ink"}`}
          >
            <span className="@min-[540px]:hidden">{short}</span>
            <span className="hidden @min-[540px]:inline">{title}</span>
          </button>
        ))}
      </div>
      <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${selected}`} className="min-h-0 flex-1 lg:overflow-y-auto">
        {selected === 0 && <VerdictTab audit={audit} findings={findings} onSeek={seek} onRetryFace={onRetryFace} />}
        {selected === 1 && <MetadataTab audit={audit} onSeek={seek} />}
        {selected === 2 &&
          (player && frames ? (
            <TelemetryTab player={player} frames={frames} findings={findings} />
          ) : (
            <p className="p-4 text-soft">{audit.status === "failed" ? "No frame could be read." : "The frames haven’t been read yet."}</p>
          ))}
        {selected === 3 && <HashTab audit={audit} />}
      </div>
    </div>
  );
}
