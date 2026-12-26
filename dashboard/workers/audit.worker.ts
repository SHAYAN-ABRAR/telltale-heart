/**
 * Reads one video from start to end: type, hash, metadata, frame index and the pixels of every
 * frame. It runs in the browser, so the file isn't uploaded. Closing the worker cancels it.
 */

import { createSHA256 } from "hash-wasm";
import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  VideoSampleSink,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoSample,
} from "mediabunny";
import { mediaInfoFactory } from "mediainfo.js";
import { HEAD_BYTES, sniff } from "@/lib/container";
import { checkDates, checkSignature, checkSoftware } from "@/lib/file-checks";
import { stripTimes } from "@/lib/filmstrip";
import { plural } from "@/lib/format";
import { checkFrames, checkPixels } from "@/lib/frame-checks";
import { AREAS, AREA_SCALE, FrameMeter } from "@/lib/metrics";
import type { AuditMessage, AudioTrack, ErrorCode, FrameIndex, Picture, StepId } from "@/lib/protocol";
import type { MediaTrack } from "@/lib/signatures";
import { evidence, PIXEL_COLUMNS, type Check, type Frames, type PixelColumn } from "@/lib/types";

const HASH_CHUNK = 8 * 1024 * 1024;
const BATCH_MS = 120;

/**
 * shortcut: later frames are listed but not measured. They would need more than 230 MB for the
 * area averages alone; measure in sections if longer videos matter.
 */
const MOST_FRAMES = 200_000;

/** Height of the small pictures, which are shown at half of it on sharp screens. */
const PICTURE_HEIGHT = 180;
/** Findings that get pictures. Each one may need a few hundred frames decoded again. */
const MOST_PICTURED = 12;

const send = (message: AuditMessage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

const pixelColumns = (make: (column: PixelColumn) => Float32Array) =>
  Object.fromEntries(PIXEL_COLUMNS.map((column) => [column, make(column)])) as Record<PixelColumn, Float32Array>;

class AuditError extends Error {
  constructor(
    readonly code: ErrorCode,
    detail: string,
  ) {
    super(detail);
  }
}

/** Runs a step, reports how long it took and hands on its result. */
async function step<T>(id: StepId, run: () => Promise<{ result: T; done: number }>): Promise<T> {
  const start = performance.now();
  send({ type: "progress", step: id, done: 0, total: null });
  const { result, done } = await run();
  send({ type: "step", step: id, ms: performance.now() - start, done });
  return result;
}

async function read(file: File, from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return new Uint8Array(await file.slice(from, to).arrayBuffer());
  } catch (error) {
    throw new AuditError("unreadable", String(error));
  }
}

async function hashFile(file: File): Promise<string> {
  const hasher = await createSHA256();
  // The next chunk loads while the current one is hashed.
  let next = read(file, 0, HASH_CHUNK);
  for (let from = 0; from < file.size; from += HASH_CHUNK) {
    const chunk = await next;
    next = read(file, from + HASH_CHUNK, from + 2 * HASH_CHUNK);
    next.catch(() => {}); // reported when its turn comes
    hasher.update(chunk);
    send({ type: "progress", step: "hash", done: Math.min(file.size, from + HASH_CHUNK), total: file.size });
  }
  return hasher.digest();
}

async function readMedia(file: File): Promise<MediaTrack[]> {
  const mediaInfo = await mediaInfoFactory({
    format: "object",
    locateFile: () => new URL("../node_modules/mediainfo.js/dist/MediaInfoModule.wasm", import.meta.url).href,
  });
  try {
    const result = await mediaInfo.analyzeData(file.size, (size, offset) => read(file, offset, offset + size));
    return (result.media?.track ?? []) as unknown as MediaTrack[];
  } finally {
    mediaInfo.close();
  }
}

/** All frames in the order they are shown. Packets are stored in the order they are decoded. */
async function indexFrames(track: InputVideoTrack): Promise<FrameIndex> {
  const packets: { time: number; duration: number; bytes: number; key: boolean }[] = [];
  for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
    packets.push({
      time: packet.timestamp,
      duration: packet.duration,
      bytes: packet.byteLength,
      key: packet.type === "key",
    });
    if (packets.length % 5000 === 0) send({ type: "progress", step: "index", done: packets.length, total: null });
  }
  packets.sort((a, b) => a.time - b.time);
  return {
    count: packets.length,
    time: Float64Array.from(packets, (packet) => packet.time),
    duration: Float64Array.from(packets, (packet) => packet.duration),
    bytes: Uint32Array.from(packets, (packet) => packet.bytes),
    key: Uint8Array.from(packets, (packet) => Number(packet.key)),
  };
}

async function readAudio(track: InputAudioTrack | null): Promise<AudioTrack | null> {
  if (!track) return null;
  const [codec, code, start, end, decodable] = await Promise.all([
    track.getCodecParameterString(),
    track.getInternalCodecId(),
    track.getFirstTimestamp(),
    track.computeDuration(),
    track.canDecode(),
  ]);
  return { codec: codec ?? String(code ?? "unknown"), start, end, decodable };
}

/** Software decoding hands over plain pixels faster and gives the same values on every machine. */
async function chooseDecoder(track: InputVideoTrack): Promise<"software" | "hardware" | null> {
  const config = await track.getDecoderConfig();
  if (!config || !(await track.canDecode())) return null;
  const { supported } = await VideoDecoder.isConfigSupported({ ...config, hardwareAcceleration: "prefer-software" });
  return supported ? "software" : "hardware";
}

/** Turns decoded frames of any pixel format into a plane of 8-bit brightness values. */
class LumaReader {
  private raw = new Uint8Array(0);
  private luma = new Uint8Array(0);
  private canvas: OffscreenCanvas | null = null;

  async read(sample: VideoSample): Promise<{ luma: Uint8Array; stride: number }> {
    const { width, height } = sample.visibleRect;
    const planes = /^(?:I4\d\dA?|NV12)(?:P(\d+))?$/.exec(sample.format ?? "");
    if (!planes) return this.fromCanvas(sample, width, height);
    const size = sample.allocationSize();
    if (this.raw.length !== size) this.raw = new Uint8Array(size);
    const [{ offset, stride }] = await sample.copyTo(this.raw);
    if (!planes[1]) return { luma: offset ? this.raw.subarray(offset) : this.raw, stride };
    // Deeper formats store each value in two bytes.
    const deep = new Uint16Array(this.raw.buffer, offset, (stride / 2) * height);
    if (this.luma.length !== deep.length) this.luma = new Uint8Array(deep.length);
    const shift = Number(planes[1]) - 8;
    for (let i = 0; i < deep.length; i++) this.luma[i] = deep[i] >> shift;
    return { luma: this.luma, stride: stride / 2 };
  }

  /**
   * For formats without a brightness plane: RGB, as in Firefox and in Chrome on Android, or 10-bit
   * HEVC as video cards hand it out.
   * Brightness planes run from 16 to 235, so this one does too: the limits then mean the same.
   */
  private fromCanvas(sample: VideoSample, width: number, height: number) {
    this.canvas ??= new OffscreenCanvas(width, height);
    const context = this.canvas.getContext("2d", { willReadFrequently: true })!;
    const frame = sample.toVideoFrame();
    context.drawImage(frame, 0, 0, width, height);
    frame.close();
    const { data } = context.getImageData(0, 0, width, height);
    if (this.luma.length !== width * height) this.luma = new Uint8Array(width * height);
    for (let i = 0; i < this.luma.length; i++)
      this.luma[i] = 16.5 + 0.1826 * data[4 * i] + 0.6142 * data[4 * i + 1] + 0.062 * data[4 * i + 2];
    return { luma: this.luma, stride: width };
  }
}

const openSink = (track: InputVideoTrack, decoder: "software" | "hardware") =>
  new VideoSampleSink(track, { hardwareAcceleration: decoder === "software" ? "prefer-software" : "no-preference" });

async function shrink(sample: VideoSample): Promise<Picture> {
  const scale = Math.min(1, PICTURE_HEIGHT / sample.displayHeight);
  const size = [sample.displayWidth, sample.displayHeight].map((side) => Math.max(1, Math.round(side * scale)));
  const canvas = new OffscreenCanvas(size[0], size[1]);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  sample.draw(context, 0, 0, canvas.width, canvas.height);
  const file = await canvas.convertToBlob({ type: "image/webp", quality: 0.8 });
  const reader = new FileReader();
  reader.readAsDataURL(file);
  await new Promise((resolve) => (reader.onloadend = resolve));
  return { time: sample.timestamp, image: String(reader.result) };
}

/** Takes the pictures of the findings. The result is complete without them, so nothing waits for them. */
async function picture(track: InputVideoTrack, decoder: "software" | "hardware", frames: Frames, checks: Check[]) {
  const findings = checks.flatMap((check) => check.findings).filter(({ level }) => level !== "notice");
  const wanted = new Set(findings.slice(0, MOST_PICTURED).flatMap(evidence).filter((frame) => frame < frames.measured));
  const times = [...wanted].sort((a, b) => a - b).map((frame) => frames.time[frame]);
  const pictures: Picture[] = [];
  try {
    for await (const sample of openSink(track, decoder).samplesAtTimestamps(times)) {
      if (sample) pictures.push(await shrink(sample));
      sample?.close();
    }
  } catch {} // a damaged place costs only the pictures behind it
  send({ type: "pictures", pictures });
}

/**
 * All pictures in the order they are shown. The decoder works ahead, so a damaged frame also costs
 * intact ones before it: more on some machines, fewer on others. Decoded alone, none of them is lost.
 */
async function* pictures(sink: VideoSampleSink, time: Float64Array) {
  for (let next = 0; next < time.length; ) {
    try {
      for await (const sample of sink.samples(time[next])) {
        while (time[next] < sample.timestamp + 1e-6) next++;
        yield sample;
      }
      return;
    } catch {
      const sample = await sink.getSample(time[next++]);
      if (sample) yield sample;
    }
  }
}

/** Measures every frame. Returns the frames that hold no picture and why it stopped early, if so. */
async function measure(track: InputVideoTrack, decoder: "software" | "hardware", frames: Frames, areas: Uint16Array, strip: number[]) {
  const sink = openSink(track, decoder);
  const last = Math.min(frames.count, MOST_FRAMES);
  const reader = new LumaReader();
  const empty: number[] = [];
  let meter: FrameMeter | null = null;
  let size = "";
  let sent = 0;
  let sentAt = performance.now();
  const flush = () => {
    send({ type: "pixels", from: sent, columns: pixelColumns((column) => frames[column].slice(sent, frames.measured)) });
    send({ type: "progress", step: "pixels", done: frames.measured, total: last });
    sent = frames.measured;
    sentAt = performance.now();
  };
  let reason = frames.count > last ? `Only the first ${last.toLocaleString("en-US")} frames were measured.` : "";
  try {
    for await (const sample of pictures(sink, frames.time)) {
      try {
        while (frames.measured < last && frames.time[frames.measured] < sample.timestamp - 1e-6)
          empty.push(frames.measured++);
        if (frames.measured >= last) break;
        // Decoded alone, a frame without a picture brings an earlier one along.
        if (sample.timestamp < frames.time[frames.measured] - 1e-4) continue;
        const { left, top, width, height } = sample.visibleRect;
        if (!meter || size !== `${width}x${height}`) {
          size = `${width}x${height}`; // video calls change it while they run
          meter = new FrameMeter(width, height, left, top);
        }
        const { luma, stride } = await reader.read(sample);
        const values = meter.measure(luma, stride);
        const at = frames.measured++;
        for (const column of PIXEL_COLUMNS) frames[column][at] = values[column];
        for (let i = 0; i < AREAS; i++) areas[at * AREAS + i] = meter.areas[i] * AREA_SCALE;
        const shown = strip.length;
        while (strip.length && strip[0] < frames.time[at] + Math.max(frames.duration[at], 1e-6)) strip.shift();
        if (strip.length < shown) send({ type: "pictures", pictures: [await shrink(sample)] });
        if (performance.now() - sentAt > BATCH_MS) flush();
      } finally {
        sample.close();
      }
    }
    if (frames.measured < last) reason = `No picture came out of the last ${plural(last - frames.measured, "frame")}.`;
  } catch (error) {
    reason = `Decoding stopped after ${plural(frames.measured, "frame")}: ${error instanceof Error ? error.message : error}`;
  }
  flush();
  return { empty, reason };
}

/** Takes frames without a picture out of all columns, so that every frame number can be shown. */
function removeFrames(frames: Frames, areas: Uint16Array, empty: number[]): Frames {
  const gone = new Set(empty);
  const keep = (_: number, i: number) => !gone.has(i);
  let to = 0;
  for (let i = 0; i < frames.measured; i++)
    if (!gone.has(i)) areas.copyWithin(AREAS * to++, AREAS * i, AREAS * (i + 1));
  const rest = Object.fromEntries(
    Object.entries(frames).map(([name, column]) => [name, typeof column === "number" ? column : column.filter(keep)]),
  ) as unknown as Frames;
  return { ...rest, count: frames.count - gone.size, measured: frames.measured - gone.size };
}

async function audit(file: File): Promise<void> {
  if (!file.size) throw new AuditError("empty", "The file has 0 bytes.");

  const container = await step("type", async () => {
    const result = sniff(await read(file, 0, HEAD_BYTES));
    if (!result) throw new AuditError("type", "The first bytes belong to neither MP4, QuickTime, WebM nor Matroska.");
    return { result, done: Math.min(file.size, HEAD_BYTES) };
  });
  send({ type: "container", container });

  const hash = await step("hash", async () => ({ result: await hashFile(file), done: file.size }));
  send({ type: "hash", hash });

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const tracks = await step("container", async () => {
      const result = await readMedia(file);
      return { result, done: result.length };
    });
    send({ type: "media", tracks });

    const track = await input.getPrimaryVideoTrack().catch((error: unknown) => {
      throw new AuditError("broken", String(error));
    });
    if (!track) throw new AuditError("video", "The file has no video track.");

    const index = await step("index", async () => {
      const result = await indexFrames(track).catch((error: unknown) => {
        throw new AuditError("broken", String(error));
      });
      return { result, done: result.count };
    });
    if (!index.count) throw new AuditError("video", "The video track holds no frames.");
    const [decoder, known, code, width, height, rotation, audio] = await Promise.all([
      chooseDecoder(track),
      track.getCodecParameterString(),
      track.getInternalCodecId(),
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.getRotation(),
      input.getPrimaryAudioTrack().then(readAudio),
    ]);
    const codec = known ?? String(code ?? "unknown");
    const format = tracks.find((entry) => entry["@type"] === "Video")?.Format;
    const codecName = format ? `${format} (${codec})` : codec;
    const video = { codec, codecName, width, height, rotation, withoutPicture: 0, decoder };
    send({ type: "index", index, video, audio });

    let frames: Frames = { ...index, measured: 0, ...pixelColumns(() => new Float32Array(index.count)) };
    const seconds = index.time[index.count - 1] - index.time[0];
    const fileChecks = [checkSignature(file.name, container), checkSoftware(tracks), checkDates(tracks, seconds)];
    send({ type: "checks", checks: [...fileChecks, ...checkFrames(frames)] });

    const areas = new Uint16Array(decoder ? AREAS * Math.min(index.count, MOST_FRAMES) : 0);
    if (decoder) {
      const { empty, reason } = await step("pixels", async () => {
        const result = await measure(track, decoder, frames, areas, stripTimes(index, width / height));
        return { result, done: frames.measured };
      });
      if (empty.length) {
        frames = removeFrames(frames, areas, empty);
        send({ type: "index", index: frames, video: { ...video, withoutPicture: empty.length }, audio });
        send({ type: "pixels", from: 0, columns: pixelColumns((column) => frames[column].slice(0, frames.measured)) });
        send({ type: "checks", checks: checkFrames(frames) });
      }
      if (reason) send({ type: "partial", reason });
    } else {
      const what = typeof VideoDecoder === "undefined" ? "video" : codecName;
      send({ type: "partial", reason: `This browser can’t decode ${what}, so the pixels were not measured.` });
    }
    const checks = checkPixels(frames, areas);
    send({ type: "checks", checks });
    send({ type: "done" });
    if (decoder) await picture(track, decoder, frames, [...checkFrames(frames), ...checks]);
  } finally {
    input.dispose();
  }
}

self.onmessage = ({ data }: MessageEvent<File>) => {
  audit(data)
    .catch((error: unknown) =>
      send({
        type: "failed",
        code: error instanceof AuditError ? error.code : "broken",
        detail: error instanceof Error ? error.message : String(error),
      }),
    )
    .finally(() => self.close());
};
