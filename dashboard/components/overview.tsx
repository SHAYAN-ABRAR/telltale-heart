"use client";

import { FileVideo, LoaderCircle, Trash2, Upload } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { CUT, EXAMPLES, loadExample } from "@/lib/examples";
import { bytes, count, duration } from "@/lib/format";
import type { VideoEntry } from "@/lib/history";
import { ONLINE, publicFile } from "@/lib/site";
import type { Level } from "@/lib/types";
import type { Verdict } from "@/lib/verdict";
import { useApp } from "./app-provider";
import { Confirm } from "./confirm";
import { Button, IconButton, LevelIcon, Shot, SignalBars } from "./ui";

export function Overview() {
  const { open, videos, storageError } = useApp();
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openExample = async (name: string) => {
    setLoading(name);
    setError(null);
    try {
      open(await loadExample(name));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setLoading(null);
  };

  return (
    <main className="mx-auto w-full max-w-[1480px] space-y-9 p-3 pb-12 md:p-5">
      {videos?.length ? <Start /> : <Hero ready={videos !== null} onExample={openExample} />}
      {storageError && (
        <p role="alert" className="flex items-center gap-2 text-soft">
          <LevelIcon level="notice" /> This browser doesn’t let the page store results, so they are gone when you close it. ({storageError})
        </p>
      )}
      {videos && videos.length > 0 && <Videos videos={videos} />}
      {videos && ( // the list comes first, and the examples shouldn't jump when it appears
        <section aria-labelledby="examples">
          <h2 id="examples" className="text-lg font-semibold tracking-tight">
            Examples
          </h2>
          <p className="mt-0.5 text-soft">Real NASA footage. The first two were edited for this page. Each one is checked like your own video.</p>
          {error && (
            <p role="alert" className="mt-2 text-flag">
              {error}
            </p>
          )}
          <ul className="mt-4 grid gap-4 md:grid-cols-3">
            {EXAMPLES.map(({ name, title, about }) => (
              <li key={name}>
                <button
                  type="button"
                  onClick={() => openExample(name)}
                  disabled={loading !== null}
                  className="group flex h-full w-full flex-col overflow-hidden rounded-xl border border-line bg-panel text-left hover:border-edge"
                >
                  <span className="relative block aspect-video w-full overflow-hidden bg-black">
                    <Image
                      src={publicFile(`examples/${name.replace("mp4", "webp")}`)}
                      alt=""
                      fill
                      loading="eager"
                      sizes="(min-width: 768px) 33vw, 100vw"
                      className="object-cover opacity-85 group-hover:opacity-100"
                    />
                    {loading === name && (
                      <span className="absolute inset-0 grid place-items-center bg-canvas/60">
                        <LoaderCircle className="motion-safe:animate-spin" aria-label="Loading" />
                      </span>
                    )}
                  </span>
                  <span className="block p-4">
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="mt-1 block text-soft">{about}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

const FILES = `MP4, MOV, WebM or MKV. The video is measured in this browser and isn’t uploaded. ${
  ONLINE
    ? "Faces aren’t checked for deepfakes in this online version."
    : "Only the face check hands it on, to the service you run yourself."
}`;

/** For people who have checked a video before. Their list follows right below. */
function Start() {
  const { choose } = useApp();
  return (
    <section aria-label="Check a video" className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 pt-2">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Was this video edited?</h1>
        <p className="mt-2 text-soft">{FILES}</p>
      </div>
      <div className="flex items-center gap-4">
        <span className="text-soft max-md:hidden">Drop it anywhere, or</span>
        <Button kind="primary" className="h-11 px-5 text-sm" onClick={choose}>
          <Upload size={16} /> Choose a video
        </Button>
      </div>
    </section>
  );
}

/** For everyone else. It stays invisible until it is known who is there, so that it never flashes up. */
function Hero({ ready, onExample }: { ready: boolean; onExample: (name: string) => void }) {
  const { choose } = useApp();
  return (
    <section
      aria-label="Check a video"
      className={`grid overflow-hidden rounded-xl border border-line bg-panel lg:grid-cols-[minmax(400px,5fr)_7fr] ${ready ? "" : "invisible"}`}
    >
      <div className="flex flex-col justify-center p-6 md:p-10">
        <h1 className="text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] md:text-[46px]">Was this video edited?</h1>
        <p className="mt-4 max-w-[50ch] text-[15px] leading-6 text-soft">
          Open it, and every single frame is measured for cuts, repeated footage and other traces of editing.
          {!ONLINE && " If it shows a face, that can be checked for a pulse."}
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-3">
          <Button kind="primary" className="h-11 px-5 text-sm" onClick={choose}>
            <Upload size={16} /> Choose a video
          </Button>
          <span className="text-soft max-md:hidden">or drop it anywhere on this page</span>
        </div>
        <p className="mt-7 max-w-[56ch] text-soft">{FILES}</p>
      </div>
      <Cut onOpen={() => onExample("launch.mp4")} />
    </section>
  );
}

/** Eight frames in a row from the first example, with the place where it was cut. */
function Cut({ onOpen }: { onOpen: () => void }) {
  const { frames, seconds } = CUT;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative flex min-h-64 flex-col bg-black outline-offset-[-3px] max-lg:h-80"
    >
      <span className="grid w-full flex-1 grid-cols-8 gap-[3px]">
        {frames.map((frame) => (
          <span key={frame} className="relative overflow-hidden">
            <Image
              src={publicFile(`examples/cut-${frame}.webp`)}
              alt=""
              fill
              loading="eager"
              sizes="(min-width: 1024px) 8vw, 13vw"
              className="object-cover object-[50%_60%]"
            />
          </span>
        ))}
      </span>
      <span aria-hidden="true" className="figures grid h-8 w-full shrink-0 grid-cols-8 items-center text-center text-[11px] text-soft">
        {frames.map((frame) => (
          <span key={frame}>{frame}</span>
        ))}
      </span>
      <span className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-flag" />
      <span className="absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-canvas px-3 py-2 whitespace-nowrap">
        <LevelIcon level="flag" /> {seconds} seconds are missing here
      </span>
      <span className="absolute right-4 bottom-12 rounded-lg bg-canvas px-3 py-2 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
        Open this example
      </span>
    </button>
  );
}

const GROUPS: [Level, string][] = [
  ["flag", "Manipulated"],
  ["anomaly", "With anomalies"],
  ["verified", "Nothing found"],
  ["skipped", "Not fully checked"],
];

/** The columns of the list, from large screens on. */
const COLUMNS = ONLINE
  ? "lg:grid-cols-[112px_minmax(0,1.5fr)_minmax(0,1fr)_128px_32px]"
  : "lg:grid-cols-[112px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_128px_32px]";

function Videos({ videos }: { videos: VideoEntry[] }) {
  const { remove } = useApp();
  const [group, setGroup] = useState<Level | null>(null);
  /** What is about to be removed. */
  const [leaving, setLeaving] = useState<VideoEntry | "all" | null>(null);
  const groups = GROUPS.map(([level, name]) => ({ level, name, size: videos.filter((video) => video.integrity.level === level).length }));
  const filled = groups.filter(({ size }) => size > 0);
  const shown = filled.some(({ level }) => level === group) ? videos.filter((video) => video.integrity.level === group) : videos;

  return (
    <section aria-labelledby="videos">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <h2 id="videos" className="text-lg font-semibold tracking-tight">
          Your videos
        </h2>
        {filled.length > 1 && (
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
            {[{ level: null, name: "All", size: videos.length }, ...filled].map(({ level, name, size }) => {
              const on = level === group || (level === null && shown === videos);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setGroup(level)}
                  className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 ${on ? "bg-raised text-ink" : "text-soft hover:text-ink"}`}
                >
                  <span aria-hidden="true">{level && <LevelIcon level={level} size={14} />}</span>
                  {name} <span className="figures text-xs text-faint">{size}</span>
                </button>
              );
            })}
          </div>
        )}
        <Button kind="quiet" className="ml-auto h-8 px-2.5" onClick={() => setLeaving(videos.length === 1 ? videos[0] : "all")}>
          Clear list
        </Button>
      </div>

      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-panel">
        <div aria-hidden="true" className={`hidden gap-6 border-b border-line px-4 py-2 text-xs text-faint lg:grid ${COLUMNS}`}>
          <span className="col-span-2">Video</span>
          <span>File integrity</span>
          {!ONLINE && <span>Face</span>}
          <span>Checked</span>
        </div>
        <ul className="divide-y divide-line">
          {shown.map((video) => (
            <Row key={video.id} video={video} onRemove={() => setLeaving(video)} />
          ))}
        </ul>
      </div>

      <Confirm
        open={leaving !== null}
        title={leaving === "all" ? `Remove all ${count(videos.length)} results?` : `Remove the result of ${leaving?.name}?`}
        no="Keep"
        yes="Remove"
        onAnswer={(yes) => {
          if (yes) void remove(leaving === "all" ? undefined : leaving?.id);
          setLeaving(null);
        }}
      >
        {leaving === "all"
          ? "The videos stay where they are. You can check them again at any time."
          : "The video stays where it is. You can check it again at any time."}
      </Confirm>
    </section>
  );
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

function Row({ video, onRemove }: { video: VideoEntry; onRemove: () => void }) {
  const { id, name, size, seconds, width, height, checkedAt, poster, integrity, face, levels } = video;
  return (
    <li
      className={`relative grid grid-cols-[96px_minmax(0,1fr)_32px] items-center gap-x-4 gap-y-2 p-3 hover:bg-raised lg:gap-6 lg:px-4 ${COLUMNS}`}
    >
      <span className="grid aspect-video w-full place-items-center overflow-hidden rounded-md bg-black text-faint max-lg:row-span-3 max-lg:self-start">
        {poster ? <Shot image={poster} className="size-full" /> : <FileVideo size={20} />}
      </span>
      <div className="min-w-0">
        <h3 className="truncate text-sm font-medium">
          {/* The link covers the whole row. */}
          <Link href={`/video?id=${id}`} className="after:absolute after:inset-0">
            {name}
          </Link>
        </h3>
        <p className="figures mt-0.5 flex flex-wrap gap-x-4 text-xs text-soft">
          <span>{duration(seconds)}</span>
          <span>
            {width} × {height}
          </span>
          <span>{bytes(size)}</span>
        </p>
      </div>
      <div className="min-w-0 max-lg:col-start-2">
        <Result verdict={integrity} />
        <SignalBars levels={levels} className="mt-2 h-5 max-w-36" />
      </div>
      {!ONLINE && (
        <div className="min-w-0 max-lg:col-start-2">
          <Result verdict={face} name="Face" />
        </div>
      )}
      <p className="text-soft max-lg:hidden">
        {DATE.format(checkedAt)}
        <span className="block text-faint">{TIME.format(checkedAt)}</span>
      </p>
      <IconButton
        label={`Remove ${name}`}
        onClick={onRemove}
        className="relative z-10 max-lg:col-start-3 max-lg:row-start-1"
      >
        <Trash2 size={16} />
      </IconButton>
    </li>
  );
}

function Result({ verdict: { level, headline }, name }: { verdict: Verdict; name?: string }) {
  return (
    <p className={`flex items-center gap-2 ${level === "skipped" ? "text-soft" : ""}`}>
      <LevelIcon level={level} />
      <span className="truncate">
        {name && <span className="lg:sr-only">{name}: </span>}
        {headline}
      </span>
    </p>
  );
}
