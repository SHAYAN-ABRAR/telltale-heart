"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronFirst,
  ChevronLast,
  Keyboard,
  Pause,
  Play,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback } from "react";
import { count } from "@/lib/format";
import type { FramePlayer } from "@/lib/player";
import type { AudioTrack, VideoTrack } from "@/lib/protocol";
import { timecode } from "@/lib/timecode";
import type { Finding, Frames } from "@/lib/types";
import { neighbour, usePlayerState } from "@/lib/use-player";
import { IconButton, LevelIcon } from "./ui";

const SHORTCUTS = [
  ["Space", "Play or pause"],
  ["← →", "One frame back or forward"],
  ["Shift ← →", "Ten frames back or forward"],
  ["↑ ↓", "Previous or next finding"],
  ["Home End", "First or last frame"],
];

interface Props {
  player: FramePlayer;
  video: VideoTrack;
  audio: AudioTrack | null;
  frames: Frames;
  findings: Finding[];
}

export function Viewer({ player, video, audio, frames, findings }: Props) {
  const { frame, shown, playing, muted, error } = usePlayerState(player);
  const attach = useCallback(
    (canvas: HTMLCanvasElement) => {
      player.attach(canvas);
      return () => player.attach(null);
    },
    [player],
  );
  const here = findings.filter((e) => e.from <= frame && frame <= e.to);
  const last = frames.count - 1;

  return (
    <section id="viewer" aria-label="Video" className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-64 flex-1 bg-black">
        <canvas
          ref={attach}
          data-shown={shown ?? undefined}
          role="img"
          aria-label={`Frame ${frame} of the video`}
          className={`absolute inset-0 size-full object-contain ${video.decoder ? "" : "hidden"}`}
        />
        {!video.decoder && (
          <div className="absolute inset-0 grid place-items-center p-8">
            <div className="max-w-md">
              <h2 className="text-base">This browser can’t decode {video.codecName}</h2>
              <p className="mt-2 text-soft">
                So there is no picture here and the pixels weren’t measured. The hash, the metadata and the
                size and time of every frame are complete. To get the rest, open the file in a browser that
                plays this codec, or audit a copy in H.264, VP9 or AV1, which counts as a new file.
              </p>
            </div>
          </div>
        )}
        {(here.length > 0 || error) && (
          <ul className="absolute top-3 left-3 max-w-[calc(100%-24px)] space-y-1">
            {error && <li className="rounded-md bg-panel px-2.5 py-1.5 text-soft">{error}</li>}
            {here.map((e) => (
              <li key={`${e.title}${e.from}`} className="flex w-fit items-center gap-2 rounded-md bg-panel px-2.5 py-1.5">
                <LevelIcon level={e.level} size={14} />
                {e.title}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-line bg-panel px-3 py-2">
        <div className="flex">
          <IconButton label="First frame (Home)" disabled={frame === 0} onClick={() => player.go(0)}>
            <ChevronFirst size={18} />
          </IconButton>
          <IconButton label="Previous frame (←)" disabled={frame === 0} onClick={() => player.step(-1)}>
            <StepBack size={16} />
          </IconButton>
          <IconButton
            label={playing ? "Pause (Space)" : "Play (Space)"}
            disabled={!video.decoder}
            onClick={() => player.toggle()}
            className="text-ink"
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </IconButton>
          <IconButton label="Next frame (→)" disabled={frame === last} onClick={() => player.step(1)}>
            <StepForward size={16} />
          </IconButton>
          <IconButton label="Last frame (End)" disabled={frame === last} onClick={() => player.go(last)}>
            <ChevronLast size={18} />
          </IconButton>
        </div>

        <output className="figures text-xl leading-none" aria-label="Timecode" data-testid="timecode">
          {timecode(frames.time, frame)}
        </output>
        <span className="text-soft">
          Frame <span className="figures text-ink">{count(frame)}</span> of{" "}
          <span className="figures">{count(last)}</span>
          {frames.key[frame] === 1 && ", key frame"}
        </span>

        <div className="ml-auto flex items-center">
          {findings.length > 0 && (
            <>
              <span className="mr-1 text-soft">Findings</span>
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
            </>
          )}
          {audio?.decodable && video.decoder && (
            <IconButton label={muted ? "Turn sound on" : "Turn sound off"} onClick={() => player.setMuted(!muted)}>
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </IconButton>
          )}
          <IconButton label="Keyboard shortcuts" popoverTarget="shortcuts">
            <Keyboard size={16} />
          </IconButton>
          <div
            id="shortcuts"
            popover="auto"
            className="m-auto rounded-lg border border-edge bg-panel p-5 text-ink backdrop:bg-black/60"
          >
            <h2 className="mb-3 text-sm font-medium">Keyboard shortcuts</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              {SHORTCUTS.map(([keys, meaning]) => (
                <div key={keys} className="contents">
                  <dt className="figures text-ink">{keys}</dt>
                  <dd className="text-soft">{meaning}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
