"use client";

import { FileJson, Printer, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { bytes, duration } from "@/lib/format";
import { buildReport, downloadJson } from "@/lib/report";
import type { Audit } from "@/lib/use-audit";
import { useShortcuts } from "@/lib/use-player";
import { integrity } from "@/lib/verdict";
import { useApp } from "./app-provider";
import { ErrorView } from "./error-view";
import { Inspector } from "./inspector";
import { ReportSheet } from "./report-sheet";
import { CurrentStep } from "./steps";
import { Timeline } from "./timeline";
import { Button, buttonClass } from "./ui";
import { Viewer } from "./viewer";

/** Shows the open video, or the saved result whose hash is in the address. */
export function VideoPage() {
  const { audit, aside, restore, retryFace } = useApp();
  const id = useSearchParams().get("id");
  const [missing, setMissing] = useState<string | null>(null);
  const shown = id ? [audit, aside].find((candidate) => candidate?.hash === id) : audit;

  const lookUp = useEffectEvent((wanted: string) => {
    if (audit?.hash !== wanted) void restore(wanted).then((found) => setMissing(found ? null : wanted));
  });
  useEffect(() => {
    if (id) lookUp(id);
  }, [id]);

  // From now on the address leads to this result, also after a reload.
  const finished = !id && audit?.status === "done" ? audit.hash : null;
  useEffect(() => {
    if (finished) window.history.replaceState(null, "", `/video?id=${finished}`);
  }, [finished]);

  const name = shown?.file.name;
  useEffect(() => {
    if (name) document.title = `${name} | Telltale Heart`; // also names the file of a printed report
  }, [name]);

  if (shown)
    return <Workspace key={shown.startedAt.getTime()} audit={shown} onRetryFace={shown === audit ? retryFace : undefined} />;
  if (id && missing !== id) return <main aria-busy="true" />;
  return <Nothing title={id ? "This result isn’t stored here" : "No video is open"} />;
}

function Nothing({ title }: { title: string }) {
  const { choose } = useApp();
  return (
    <main className="grid min-h-[80dvh] place-items-center p-8">
      <div className="max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 text-[15px] leading-6 text-soft">
          Results stay in the browser that made them until you remove them. Choose the video to check it again.
        </p>
        <div className="mt-6 flex gap-2">
          <Button kind="primary" onClick={choose}>
            <Upload size={14} /> Choose a video
          </Button>
          <Link href="/" className={buttonClass()}>
            All videos
          </Link>
        </div>
      </div>
    </main>
  );
}

function Workspace({ audit, onRetryFace }: { audit: Audit; onRetryFace?: () => void }) {
  const { choose } = useApp();
  const { checks, player, video, frames, source, error, pictures } = audit;
  const findings = useMemo(
    () => checks.flatMap((check) => check.findings).sort((a, b) => a.from - b.from || a.to - b.to),
    [checks],
  );
  useShortcuts(player, findings);

  return (
    <>
      <main className="flex min-h-dvh flex-col gap-2 p-2 lg:h-dvh print:hidden">
        <Header audit={audit} />
        <div className="grid flex-1 gap-2 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_clamp(360px,30%,560px)]">
          <div className="flex min-w-0 flex-col gap-2 lg:min-h-0 lg:overflow-y-auto">
            {error ? (
              <ErrorView error={error} source={source} />
            ) : player && video && frames ? (
              <>
                <Viewer
                  player={player}
                  video={video}
                  audio={audit.audio}
                  frames={frames}
                  findings={findings}
                  pictures={pictures}
                  onChoose={source ? null : choose}
                />
                <Timeline player={player} frames={frames} findings={findings} pictures={pictures} aspect={video.width / video.height} />
              </>
            ) : (
              <CurrentStep audit={audit} />
            )}
          </div>
          <aside aria-label="Inspector" className="min-w-0 overflow-hidden rounded-xl border border-line bg-panel lg:min-h-0">
            <Inspector audit={audit} findings={findings} onRetryFace={onRetryFace} />
          </aside>
        </div>
      </main>
      {audit.status === "done" && (
        <div className="hidden print:block">
          <ReportSheet report={buildReport(audit)} time={frames!.time} pictures={pictures} />
        </div>
      )}
    </>
  );
}

function Header({ audit }: { audit: Audit }) {
  const { choose, close } = useApp();
  const router = useRouter();
  const { file, video, frames, status, checks, partial } = audit;
  const seconds = frames ? frames.time[frames.count - 1] + frames.duration[frames.count - 1] - frames.time[0] : 0;
  const facts = [
    bytes(file.size),
    video && `${video.width} × ${video.height}`,
    seconds > 0 && duration(seconds),
    seconds > 0 && `${Number((frames!.count / seconds).toFixed(2))} frames per second`,
  ].filter(Boolean);
  const done = status === "done";
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 px-2 py-1">
      <div className="min-w-0 flex-1 basis-60">
        <h1 className="truncate text-base leading-6 font-semibold tracking-tight" title={file.name}>
          {file.name}
        </h1>
        <p className="flex flex-wrap gap-x-4 text-soft">
          {facts.map((fact) => (
            <span key={String(fact)}>{fact}</span>
          ))}
        </p>
      </div>
      <p role="status" className="sr-only">
        {done && `Audit finished. ${integrity(checks, partial).headline}.`}
      </p>
      <div className="flex gap-2">
        {status === "running" ? (
          <Button
            onClick={() => {
              close();
              router.push("/");
            }}
          >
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
            <Button kind="primary" onClick={choose}>
              <Upload size={14} /> <span className="max-md:sr-only">Check another video</span>
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
