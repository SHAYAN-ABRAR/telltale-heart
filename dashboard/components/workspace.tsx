"use client";

import { FileJson, Printer, Upload, X } from "lucide-react";
import { useMemo } from "react";
import { bytes } from "@/lib/format";
import { buildReport, downloadJson } from "@/lib/report";
import { useAudit, type Audit } from "@/lib/use-audit";
import { useShortcuts } from "@/lib/use-player";
import { integrity } from "@/lib/verdict";
import { CheckList, DropOverlay, DropZone } from "./drop-zone";
import { ErrorView } from "./error-view";
import { Inspector } from "./inspector";
import { ReportSheet } from "./report-sheet";
import { CurrentStep } from "./steps";
import { Timeline } from "./timeline";
import { Button } from "./ui";
import { Viewer } from "./viewer";

export function Workspace() {
  const { audit, start, reset, runFace } = useAudit();
  const checks = audit?.checks;
  const findings = useMemo(
    () => (checks ?? []).flatMap((check) => check.findings).sort((a, b) => a.from - b.from || a.to - b.to),
    [checks],
  );
  useShortcuts(audit?.player ?? null, findings);

  return (
    <>
      <div className="flex min-h-dvh flex-col lg:h-dvh print:hidden">
        <Header audit={audit} onReset={reset} />
        <main className="grid flex-1 lg:min-h-0 lg:grid-cols-[minmax(0,7fr)_minmax(340px,3fr)]">
          <div className="flex min-w-0 flex-col border-line lg:min-h-0 lg:border-r">
            {!audit ? (
              <DropZone onFile={start} />
            ) : audit.error ? (
              <ErrorView error={audit.error} file={audit.file} onFile={start} />
            ) : audit.player && audit.video && audit.frames ? (
              <>
                <Viewer player={audit.player} video={audit.video} audio={audit.audio} frames={audit.frames} findings={findings} />
                <Timeline player={audit.player} frames={audit.frames} findings={findings} />
              </>
            ) : (
              <CurrentStep audit={audit} />
            )}
          </div>
          <aside
            aria-label="Inspector"
            tabIndex={audit ? undefined : 0} // the list of checks has nothing else to focus, so the keyboard couldn't scroll it
            className="min-w-0 bg-panel max-lg:border-t max-lg:border-line lg:min-h-0 lg:overflow-y-auto"
          >
            {audit ? <Inspector audit={audit} findings={findings} onRetryFace={() => runFace(audit.file)} /> : <CheckList />}
          </aside>
        </main>
        <DropOverlay onFile={start} />
      </div>
      {audit?.status === "done" && (
        <div className="hidden print:block">
          <ReportSheet report={buildReport(audit)} />
        </div>
      )}
    </>
  );
}

function Header({ audit, onReset }: { audit: Audit | null; onReset: () => void }) {
  const done = audit?.status === "done";
  return (
    <header className="flex h-12 shrink-0 items-center gap-6 border-b border-line bg-panel px-4">
      <h1 className="whitespace-nowrap max-sm:sr-only">
        <span className="font-medium">Telltale Heart</span> <span className="text-soft">Video forensics</span>
      </h1>
      {audit && (
        <p className="min-w-0 truncate" title={audit.file.name}>
          {audit.file.name} <span className="figures ml-1 text-xs text-soft">{bytes(audit.file.size)}</span>
        </p>
      )}
      <p role="status" className="sr-only">
        {done && `Audit finished. ${integrity(audit.checks, audit.partial).headline}.`}
      </p>
      {audit && (
        <div className="ml-auto flex gap-2">
          {audit.status === "running" ? (
            <Button onClick={onReset}>
              <X size={14} /> Cancel
            </Button>
          ) : (
            <>
              <Button disabled={!done} onClick={() => downloadJson(audit)}>
                <FileJson size={14} /> <span className="max-md:sr-only">Export JSON</span>
              </Button>
              <Button disabled={!done} onClick={() => window.print()}>
                <Printer size={14} /> <span className="max-md:sr-only">Print report</span>
              </Button>
              <Button onClick={onReset}>
                <Upload size={14} /> <span className="max-md:sr-only">New file</span>
              </Button>
            </>
          )}
        </div>
      )}
    </header>
  );
}
