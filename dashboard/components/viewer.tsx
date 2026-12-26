"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronFirst,
  ChevronLast,
  FolderOpen,
  Keyboard,
  Pause,
  Play,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback } from "react";
import { pictureAt } from "@/lib/filmstrip";
import { count, plural } from "@/lib/format";
import type { FramePlayer } from "@/lib/player";
import type { AudioTrack, Picture, VideoTrack } from "@/lib/protocol";
import { frameAt, timecode } from "@/lib/timecode";
import type { Finding, Frames } from "@/lib/types";
import { neighbour, SHORTCUTS, usePlayerState } from "@/lib/use-player";
import { Button, IconButton, LevelIcon, Shot } from "./ui";

interface Props {
  player: FramePlayer;
  video: VideoTrack;
  audio: AudioTrack | null;
  frames: Frames;
  findings: Finding[];
  pictures: Picture[];
  /** Set for a saved result, which comes without the video: lets someone open it again. */
  onChoose: (() => void) | null;
}

export function Viewer({ player, video, audio, frames, findings, pictures, onChoose }: Props) {
  const { frame, shown, playing, muted, error } = usePlayerState(player);
  const attach = useCallback(
    (canvas: HTMLCanvasElement) => {
      player.attach(canvas);
      return () => player.attach(null);
    },
    [player],
  );
  const here = findings.filter((e) => e.from <= frame && frame <= e.to);
  const worst = (["flag", "anomaly"] as const).find((level) => here.some((e) => e.level === level));
  const still = onChoose ? pictureAt(pictures, frames.time[frame]) : undefined;
  const last = frames.count - 1;
  const noDecoder = typeof VideoDecoder === "undefined"; // as in Firefox on Android

  return (
    <section id="viewer" aria-label="Video" className="flex min-h-0 flex-1 scroll-mt-18 flex-col overflow-hidden rounded-xl border border-line bg-panel">
      <div className="relative min-h-64 flex-1 bg-black">
        <canvas
          ref={attach}
          data-shown={shown ?? undefined}
          role="img"
          aria-label={`Frame ${frame} of the video`}
          className={`absolute inset-0 size-full object-contain ${video.decoder && !onChoose ? "" : "hidden"}`}
        />
        {still && <Shot image={still.image} fit="object-contain" className="absolute inset-0 size-full" />}
        {!video.decoder && (
          <div className="absolute inset-0 grid place-items-center overflow-y-auto p-8">
            <div className="max-w-md">
              <h2 className="text-lg font-semibold tracking-tight">This browser can’t decode {noDecoder ? "video" : video.codecName}</h2>
              <p className="mt-2 text-soft">
                So there is no picture here and the pixels weren’t measured. The hash, the metadata and the
                size and time of every frame are complete. To get the rest,{" "}
                {noDecoder
                  ? "use a current version of Chrome, Edge or Safari, or Firefox on a computer."
                  : "open the file in a browser that plays this codec, or check a copy in H.264, VP9 or AV1, which counts as a new file."}
              </p>
            </div>
          </div>
        )}
        {worst && <div className={`pointer-events-none absolute inset-0 ring-2 ring-inset ${worst === "flag" ? "ring-flag" : "ring-anomaly"}`} />}
        {(here.length > 0 || error) && (
          <ul className="absolute top-3 left-3 max-w-[calc(100%-24px)] space-y-1">
            {error && <li className="rounded-lg bg-canvas px-3 py-2 text-soft">{error}</li>}
            {here.map((e) => (
              <li key={`${e.title}${e.from}`} className="flex w-fit items-center gap-2 rounded-lg bg-canvas px-3 py-2">
                <LevelIcon level={e.level} size={14} />
                {e.title}
              </li>
            ))}
          </ul>
        )}
      </div>

      {onChoose && video.decoder && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line bg-raised py-2 pr-2 pl-4">
          <p className="text-soft">
            {still ? (
              <>
                A saved result keeps only a few small pictures. The nearest one is frame{" "}
                <span className="figures text-ink">{count(frameAt(frames.time, still.time))}</span>.
              </>
            ) : (
              "A saved result comes without the video."
            )}
          </p>
          <Button onClick={onChoose}>
            <FolderOpen size={14} /> Open the video again
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line px-4 py-2.5 xl:grid xl:grid-cols-[1fr_auto_1fr]">
        <div className="flex items-baseline gap-x-4">
          <output className="figures text-xl leading-none font-medium" aria-label="Timecode" data-testid="timecode">
            {timecode(frames.time, frame)}
          </output>
          <span className="text-soft">
            Frame <span className="figures text-ink">{count(frame)}</span> of <span className="figures">{count(last)}</span>
            {frames.key[frame] === 1 && ", key frame"}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <IconButton label="First frame (Home)" disabled={frame === 0} onClick={() => player.go(0)}>
            <ChevronFirst size={18} />
          </IconButton>
          <IconButton label="Previous frame (←)" disabled={frame === 0} onClick={() => player.step(-1)}>
            <StepBack size={16} />
          </IconButton>
          <button
            type="button"
            aria-label={playing ? "Pause (Space)" : "Play (Space)"}
            title={playing ? "Pause (Space)" : "Play (Space)"}
            disabled={!video.decoder || onChoose !== null}
            onClick={() => player.toggle()}
            className="mx-1 grid size-10 place-items-center rounded-full bg-ink text-canvas hover:bg-white disabled:bg-raised disabled:text-faint"
          >
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="translate-x-px" />}
          </button>
          <IconButton label="Next frame (→)" disabled={frame === last} onClick={() => player.step(1)}>
            <StepForward size={16} />
          </IconButton>
          <IconButton label="Last frame (End)" disabled={frame === last} onClick={() => player.go(last)}>
            <ChevronLast size={18} />
          </IconButton>
        </div>

        <div className="flex items-center justify-end">
          {findings.length > 0 && (
            <div className="flex items-center sm:mr-2 sm:border-r sm:border-line sm:pr-2">
              <span className="mr-1.5 text-soft max-sm:sr-only">
                {here.length ? `Finding ${findings.indexOf(here[0]) + 1} of ${count(findings.length)}` : plural(findings.length, "finding")}
              </span>
              <IconButton
                label="Previous finding (↑)"
                disabled={!neighbour(findings, frame, -1)}
                onClick={() => player.go(neighbour(findings, frame, -1)!.from)}
              >
                <ArrowUp size={16} />
              </IconButton>
              <IconButton
                label="Next finding (↓)"
                disabled={!neighbour(findings, frame, 1)}
                onClick={() => player.go(neighbour(findings, frame, 1)!.from)}
              >
                <ArrowDown size={16} />
              </IconButton>
            </div>
          )}
          {audio?.decodable && video.decoder && !onChoose && (
            <IconButton label={muted ? "Turn sound on" : "Turn sound off"} onClick={() => player.setMuted(!muted)}>
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </IconButton>
          )}
          <IconButton label="Keyboard shortcuts" popoverTarget="shortcuts" className="max-sm:hidden">
            <Keyboard size={16} />
          </IconButton>
          <div id="shortcuts" popover="auto" className="m-auto rounded-xl border border-edge bg-panel p-5 text-ink backdrop:bg-black/70">
            <h2 className="mb-4 text-base font-semibold">Keyboard shortcuts</h2>
            <Shortcuts />
          </div>
        </div>
      </div>
    </section>
  );
}

export function Shortcuts() {
  return (
    <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-2.5">
      {SHORTCUTS.map(([keys, meaning]) => (
        <div key={meaning} className="contents">
          <dt className="flex gap-1">
            {keys.map((key) => (
              <kbd key={key} className="figures min-w-7 rounded-md border border-edge bg-raised px-1.5 py-0.5 text-center text-xs">
                {key}
              </kbd>
            ))}
          </dt>
          <dd className="text-soft">{meaning}</dd>
        </div>
      ))}
    </dl>
  );
}
