"use client";

import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CHECKS } from "@/lib/checks";
import { checkService } from "@/services/forensicsApi";
import { LevelIcon } from "./ui";

const ACCEPT = ".mp4,.m4v,.mov,.webm,.mkv";

type OnFile = (file: File) => void;

/** Opens the file dialog. Choosing the same file twice in a row works as well. */
export function FileButton({ onFile, children, className }: { onFile: OnFile; children: React.ReactNode; className: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        aria-label="Video file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

export const PRIMARY = "inline-flex h-9 items-center gap-2 rounded-md bg-ink px-4 font-medium text-canvas hover:bg-white";

export function DropZone({ onFile }: { onFile: OnFile }) {
  return (
    <section aria-label="Choose a video" className="flex flex-1 p-4 max-lg:min-h-[60dvh]">
      <div className="flex flex-1 flex-col justify-end rounded-lg border border-dashed border-faint/60 p-8 sm:p-12">
        <h2 className="text-3xl leading-tight font-medium tracking-tight">Drop a video here</h2>
        <p className="mt-3 max-w-[56ch] text-base leading-6 text-soft">
          MP4, MOV, WebM or MKV. It is hashed and measured frame by frame in this browser and isn’t uploaded. Only
          the face check hands it to the face-pulse service, if that is connected.
        </p>
        <div className="mt-6">
          <FileButton onFile={onFile} className={PRIMARY}>
            <Upload size={16} /> Choose file
          </FileButton>
        </div>
      </div>
    </section>
  );
}

/** Takes files dropped anywhere in the window, also while another one is open. */
export function DropOverlay({ onFile }: { onFile: OnFile }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const enter = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) setOver(true);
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
      className="fixed inset-0 z-50 grid place-items-center border-2 border-ink bg-canvas/90"
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}
    >
      <p className="pointer-events-none text-3xl font-medium tracking-tight">Drop to inspect this video</p>
    </div>
  );
}

/** What the inspector shows as long as there is no file. */
export function CheckList() {
  const [service, setService] = useState<{ connected: boolean; reason: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    checkService(controller.signal).then(setService, () => {});
    return () => controller.abort();
  }, []);
  return (
    <div className="p-4">
      <h2 className="mb-3 text-xs text-soft">What gets checked</h2>
      <dl className="space-y-3">
        <div>
          <dt className="flex items-center justify-between gap-3">
            Face pulse
            {service && (
              <span className="flex items-center gap-1.5 text-soft">
                <LevelIcon level={service.connected ? "verified" : "skipped"} size={14} />
                {service.connected ? "Service connected" : "Service not connected"}
              </span>
            )}
          </dt>
          <dd className="text-soft">
            Looks for the pulse that colours real skin with every heartbeat. It needs the Python service of this
            project.
            {service && !service.connected && (
              <>
                {" "}
                Start it with <code className="figures text-ink">uv run telltale-heart serve</code>.
              </>
            )}
          </dd>
        </div>
        {CHECKS.map(({ id, title, about }) => (
          <div key={id}>
            <dt>{title}</dt>
            <dd className="text-soft">{about}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
