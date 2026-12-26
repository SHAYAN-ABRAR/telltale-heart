"use client";

import { BookOpen, Check, Copy, FileVideo, HeartPulse, LayoutGrid, RotateCw } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ONLINE } from "@/lib/site";
import type { Audit } from "@/lib/use-audit";
import { integrity } from "@/lib/verdict";
import { checkService } from "@/services/forensicsApi";
import { useApp } from "./app-provider";
import { Button, LevelIcon, Progress, Shot } from "./ui";

const ITEM = "relative flex w-16 flex-col items-center gap-1 rounded-lg px-0.5 py-1 text-[11px] leading-4 whitespace-nowrap md:py-2";
const item = (active: boolean) => `${ITEM} ${active ? "bg-raised text-ink" : "text-soft hover:bg-panel hover:text-ink"}`;

/** Where everything is reached from: a rail on the left, or a bar on top of small screens. */
export function Shell({ children }: { children: React.ReactNode }) {
  const { audit } = useApp();
  const path = usePathname();
  const guide = path.startsWith("/guide"); // online there is a slash at the end
  return (
    <div className="flex min-h-dvh max-md:flex-col print:block">
      <header className="sticky top-0 z-30 flex shrink-0 items-center gap-1 border-line bg-canvas max-md:h-16 max-md:border-b max-md:px-2 md:h-dvh md:w-20 md:flex-col md:border-r md:py-3 print:hidden">
        <Link href="/" aria-label="Telltale Heart" title="Telltale Heart" className="rounded-lg max-md:mr-1 md:mb-4">
          <Logo />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 md:flex-col">
          <Link href="/" className={item(path === "/")} aria-current={path === "/" ? "page" : undefined}>
            <LayoutGrid size={18} /> Videos
          </Link>
          {audit && <OpenVideo audit={audit} />}
          <Link href="/guide" className={item(guide)} aria-current={guide ? "page" : undefined}>
            <BookOpen size={18} /> Guide
          </Link>
        </nav>
        {!ONLINE && <FaceService />}
      </header>
      <div className="min-w-0 flex-1">{children}</div>
      <DropOverlay />
    </div>
  );
}

function Logo() {
  return (
    <svg width="36" height="36" viewBox="0 0 32 32" aria-hidden="true" className="fill-raised stroke-ink">
      <rect width="32" height="32" rx="8" stroke="none" />
      <path d="M5 17.500h5.500l2.500-7 4.500 12 3-7.500 1.200 2.500H27" fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function OpenVideo({ audit }: { audit: Audit }) {
  const { status, file, hash, pictures, steps, checks, partial } = audit;
  const id = useSearchParams().get("id");
  const active = usePathname().startsWith("/video") && (!id || id === hash);
  const picture = pictures[pictures.length >> 1];
  const { done, total } = steps.pixels;
  return (
    <Link
      href={status === "done" ? `/video?id=${hash}` : "/video"}
      className={item(active)}
      aria-current={active ? "page" : undefined}
      aria-label={`Open video: ${file.name}`}
      title={file.name}
    >
      {picture ? (
        <Shot image={picture.image} className="h-7 w-14 rounded-sm bg-black md:h-8" />
      ) : (
        <FileVideo size={18} />
      )}
      <span className="w-full truncate text-center">{file.name}</span>
      {status === "running" && (
        <span className="w-14">
          <Progress done={done} total={total} label="Check" />
        </span>
      )}
      {status === "done" && (
        <span className="absolute top-1 right-1 rounded-full bg-canvas p-0.5">
          <LevelIcon level={integrity(checks, partial).level} size={12} />
        </span>
      )}
    </Link>
  );
}

const COMMAND = "uv run telltale-heart serve";

/** Whether the face check can run, and what to do if it can't. */
function FaceService() {
  const [service, setService] = useState<{ connected: boolean; reason: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const look = useCallback((signal?: AbortSignal) => {
    checkService(signal).then(setService, () => {});
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const again = () => look(controller.signal); // someone may have started it in the meantime
    again();
    window.addEventListener("focus", again);
    return () => {
      controller.abort();
      window.removeEventListener("focus", again);
    };
  }, [look]);
  const connected = service?.connected ?? false;
  const state = !service ? "Looking for it" : connected ? "Connected" : "Not connected";

  return (
    <div className="ml-auto md:mt-auto md:ml-0">
      <button type="button" className={item(false)} popoverTarget="face-service" onClick={() => look()} aria-label={`Face check: ${state}`}>
        <span className="relative">
          <HeartPulse size={18} />
          <span className={`absolute -top-0.5 -right-1 size-2 rounded-full ring-2 ring-canvas ${connected ? "bg-verified" : "bg-faint"}`} />
        </span>
        Face check
      </button>
      <div
        id="face-service"
        popover="auto"
        className="fixed inset-auto m-0 w-80 rounded-xl border border-edge bg-panel p-4 text-ink max-md:top-17 max-md:right-2 md:bottom-3 md:left-[88px]"
      >
        <h2 className="text-sm font-medium">Face check</h2>
        <p className="mt-1.5 flex items-center gap-2">
          <LevelIcon level={connected ? "verified" : "skipped"} size={14} /> {state}
        </p>
        <p className="mt-2 text-soft">
          It looks for the pulse that colours real skin with every heartbeat.{" "}
          {connected ? "Videos you open are checked for it as well." : "It needs the Python service of this project. All other checks work without it."}
        </p>
        {service && !connected && (
          <>
            <p className="mt-3 text-soft">Start it in the main folder of the project:</p>
            <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas py-1 pr-1 pl-3">
              <code className="figures text-xs">{COMMAND}</code>
              <Button
                kind="quiet"
                className="h-7 px-2"
                aria-label={copied ? "Copied" : "Copy command"}
                onClick={() => navigator.clipboard.writeText(COMMAND).then(() => setCopied(true), () => {})}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </Button>
            </div>
            <Button className="mt-3" onClick={() => look()}>
              <RotateCw size={14} /> Look again
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** Takes files dropped anywhere in the window, also while another one is open. */
function DropOverlay() {
  const { open } = useApp();
  /** How many files are held over the window. */
  const [over, setOver] = useState(0);
  useEffect(() => {
    const enter = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) setOver(event.dataTransfer.items.length);
    };
    // Without this, a file that misses the overlay would replace the page.
    const keep = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);
  if (!over) return null;
  return (
    <div
      data-testid="drop-overlay"
      className="fixed inset-0 z-50 bg-canvas/90 p-3"
      onDragLeave={() => setOver(0)}
      onDrop={(event) => {
        setOver(0);
        const file = event.dataTransfer.files[0];
        if (file) open(file);
      }}
    >
      <p className="pointer-events-none grid h-full place-items-center rounded-xl border-2 border-dashed border-ink text-3xl font-semibold tracking-tight">
        {over > 1 ? `Drop to check the first of ${over} files` : "Drop to check this video"}
      </p>
    </div>
  );
}
