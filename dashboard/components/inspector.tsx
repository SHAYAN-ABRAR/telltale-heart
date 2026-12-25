"use client";

import { useCallback, useRef, useState } from "react";
import type { Finding } from "@/lib/types";
import type { Audit } from "@/lib/use-audit";
import { HashTab } from "./hash-tab";
import { MetadataTab } from "./metadata-tab";
import { TelemetryTab } from "./telemetry-tab";
import { VerdictTab } from "./verdict-tab";

const TABS = ["Verdict & Signals", "Container Metadata", "Frame Telemetry", "Cryptographic Hash"] as const;

interface Props {
  audit: Audit;
  findings: Finding[];
  onRetryFace: () => void;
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
    <div className="flex h-full flex-col">
      <div role="tablist" aria-label="Inspector" className="grid shrink-0 grid-cols-4 border-b border-line">
        {TABS.map((title, i) => (
          <button
            key={title}
            ref={(element) => void (tabs.current[i] = element)}
            type="button"
            role="tab"
            id={`tab-${i}`}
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
            className={`-mb-px border-b-2 px-1.5 py-2 text-xs leading-4 text-balance ${i === selected ? "border-ink text-ink" : "border-transparent text-soft hover:text-ink"}`}
          >
            {title}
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
