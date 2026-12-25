import { memo } from "react";
import { bytes, count, duration, plural } from "@/lib/format";
import { DATE_FIELDS } from "@/lib/file-checks";
import type { AudioTrack, VideoTrack } from "@/lib/protocol";
import { findSources, KIND_LABELS, texts, type MediaTrack } from "@/lib/signatures";
import { frameAt, timecode } from "@/lib/timecode";
import type { Audit } from "@/lib/use-audit";
import { Facts, Section } from "./section";

type OnSeek = (frame: number) => void;

/** A field of MediaInfo as text, or an empty text if the file doesn't have it. */
const read = (track: MediaTrack | undefined, field: string) => String(track?.[field] ?? "");
const join = (parts: (string | false | undefined)[], by = ", ") => parts.filter(Boolean).join(by);

function bitRate(track: MediaTrack | undefined, field = "BitRate"): string {
  const value = Number(track?.[field]);
  if (!value) return "";
  return value < 1e6 ? `${(value / 1e3).toFixed(0)} kb/s` : `${(value / 1e6).toFixed(2)} Mb/s`;
}

function pictureSize(track: MediaTrack | undefined, video: VideoTrack | null): string {
  const [width, height] = [Number(track?.Width), Number(track?.Height)];
  const stored = width && height ? `${width} × ${height}` : "";
  const shown = video ? `${video.width} × ${video.height}` : stored;
  return join([stored || shown, stored !== "" && shown !== stored && `shown as ${shown}`, !!video?.rotation && `turned by ${video.rotation}°`]);
}

const MODES: Record<string, string> = { CFR: "constant", VFR: "variable" };

export function MetadataTab({ audit, onSeek }: { audit: Audit; onSeek: OnSeek }) {
  const { tracks, video, audio, frames, file } = audit;
  if (!tracks.length) return <p className="p-4 text-soft">There is no metadata to show{audit.status === "running" ? " yet" : ""}.</p>;
  const [general, picture, sound] = ["General", "Video", "Audio"].map((type) => tracks.find((track) => track["@type"] === type));
  const sources = findSources(tracks);
  const decoders = { software: "decoded in software", hardware: "decoded by the graphics card" };

  return (
    <div className="divide-y divide-line">
      <Section title="Names left by devices and software">
        {sources.length ? (
          <ul className="space-y-2.5">
            {sources.map(({ kind, name, field }) => (
              <li key={kind + name}>
                <span className="figures break-words">{name}</span>
                <span className="block text-soft">
                  {KIND_LABELS[kind]}, found in <span className="figures text-xs">{field}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-soft">None.</p>
        )}
      </Section>

      <Section title="Dates">
        <Facts
          rows={[
            ...Object.entries(DATE_FIELDS).map(([field, meaning]): [string, string] => [
              meaning[0].toUpperCase() + meaning.slice(1),
              read(general, field),
            ]),
            ["On this disk", new Date(file.lastModified).toISOString().replace("T", " ").replace(/\.\d+Z/, " UTC")],
          ]}
        />
        <p className="mt-2 text-soft">
          The date on this disk belongs to this copy, not to the recording: copying or downloading changes it.
        </p>
      </Section>

      <Section title="File">
        <Facts
          rows={[
            ["Container", join([audit.container ?? "", read(general, "Format_Profile"), read(general, "CodecID_Compatible") || read(general, "CodecID")])],
            ["Size", `${count(file.size)} bytes`],
            ["Length", Number(general?.Duration) ? duration(Number(general?.Duration)) : ""],
            ["Bit rate", bitRate(general, "OverallBitRate")],
            ["Streams", plural(tracks.length - 1, "stream")],
          ]}
        />
      </Section>

      <Section title="Video">
        <Facts
          rows={[
            ["Codec", join([read(picture, "Format"), read(picture, "Format_Profile"), read(picture, "Format_Level") && `level ${read(picture, "Format_Level")}`])],
            ["Codec string", video?.codec],
            ["Resolution", pictureSize(picture, video)],
            ["Frame rate", join([read(picture, "FrameRate") && `${read(picture, "FrameRate")} per second`, MODES[read(picture, "FrameRate_Mode")]])],
            ["Bit rate", bitRate(picture)],
            ["Color", join([read(picture, "ColorSpace"), read(picture, "ChromaSubsampling"), read(picture, "BitDepth") && `${read(picture, "BitDepth")} bit`, read(picture, "colour_primaries")])],
            ["Key frames", read(picture, "Format_Settings_GOP")],
            ["Without picture", video?.withoutPicture ? `${plural(video.withoutPicture, "frame")}, not counted here` : ""],
            ["Encoder", read(picture, "Encoded_Library")],
            ["This browser", video && (video.decoder ? decoders[video.decoder] : "can’t decode it")],
          ]}
        />
      </Section>

      {sound && (
        <Section title="Sound">
          <Facts
            rows={[
              ["Codec", join([read(sound, "Format"), read(sound, "Format_AdditionalFeatures")])],
              ["Codec string", audio?.codec],
              ["Sample rate", Number(sound.SamplingRate) ? `${count(Number(sound.SamplingRate))} Hz` : ""],
              ["Channels", read(sound, "Channels")],
              ["Bit rate", bitRate(sound)],
            ]}
          />
        </Section>
      )}

      {frames && <Places time={frames.time} size={frames.bytes} isKey={frames.key} audio={audio} onSeek={onSeek} />}

      <Section title="All fields">
        {tracks.map((track, i) => (
          <details key={i} className="group">
            <summary className="py-1 hover:text-white">
              {track["@type"]} <span className="text-soft">({[...texts(track)].length})</span>
            </summary>
            <dl className="mt-1 mb-3 space-y-1.5 border-l border-edge pl-3 text-xs">
              {[...texts(track)].map(([field, text]) => (
                <div key={field}>
                  <dt className="figures text-soft">{field}</dt>
                  <dd className="figures break-words">{text}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </Section>
    </div>
  );
}

/** More buttons than this would slow the page down. The frame telemetry marks them all. */
const MOST_KEYS = 2000;

interface PlacesProps {
  time: Float64Array;
  size: Uint32Array;
  isKey: Uint8Array;
  audio: AudioTrack | null;
  onSeek: OnSeek;
}

/** Places in the streams that are worth a look. Each one leads to its frame. */
const Places = memo(function Places({ time, size, isKey, audio, onSeek }: PlacesProps) {
  const largest = size.indexOf(size.reduce((a, b) => Math.max(a, b)));
  let slowest = 0;
  for (let i = 1; i < time.length; i++)
    if (!slowest || time[i] - time[i - 1] > time[slowest] - time[slowest - 1]) slowest = i;
  const keys = Array.from(isKey.keys()).filter((i) => isKey[i] === 1);
  const places: [name: string, frame: number, detail: string][] = [];
  if (audio)
    places.push(
      ["Sound starts", frameAt(time, audio.start), `${audio.start.toFixed(3)} s`],
      ["Sound ends", frameAt(time, audio.end), `${audio.end.toFixed(3)} s`],
    );
  if (slowest) places.push(["Longest wait for a frame", slowest, `${(1000 * (time[slowest] - time[slowest - 1])).toFixed(1)} ms`]);
  places.push(["Largest frame", largest, bytes(size[largest])]);
  return (
    <Section title="Places in the streams">
      <ul className="-mx-2">
        {places.map(([name, frame, detail]) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => onSeek(frame)}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-4 rounded-md px-2 py-1 text-left hover:bg-line"
            >
              {name}
              <span className="figures text-xs text-soft">{detail}</span>
              <span className="figures text-xs">{timecode(time, frame)}</span>
            </button>
          </li>
        ))}
      </ul>
      {keys.length === time.length || keys.length > MOST_KEYS ? (
        <p className="mt-1 text-soft">{keys.length === time.length ? "Every frame is a key frame." : plural(keys.length, "key frame")}</p>
      ) : (
        <details className="mt-1">
          <summary className="py-1 hover:text-white">{plural(keys.length, "key frame")}</summary>
          <ul className="-mx-1 mt-1 flex max-h-60 flex-wrap gap-x-1 overflow-y-auto">
            {keys.map((frame) => (
              <li key={frame}>
                <button
                  type="button"
                  className="figures rounded-sm px-1 text-xs hover:bg-line"
                  onClick={() => onSeek(frame)}
                  aria-label={`Key frame ${frame}`}
                >
                  {timecode(time, frame)}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
});
