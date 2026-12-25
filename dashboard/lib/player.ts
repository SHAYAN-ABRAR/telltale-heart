/**
 * Shows exact frames of a video on a canvas. A <video> element can't do that: it seeks to times
 * and shows whichever frame it lands on.
 */

import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  Input,
  VideoSampleSink,
  type VideoSample,
} from "mediabunny";
import type { FrameIndex, VideoTrack } from "./protocol";
import { frameAt } from "./timecode";

export interface PlayerState {
  /** The frame everything on the page refers to. */
  frame: number;
  /** The frame on the canvas. It follows as soon as it is decoded. */
  shown: number | null;
  playing: boolean;
  muted: boolean;
  error: string | null;
}

export const IDLE: PlayerState = { frame: 0, shown: null, playing: false, muted: false, error: null };

interface Slot {
  frame: number;
  canvas: OffscreenCanvas;
  used: number;
}

/** shortcut: larger frames are shown scaled down to this width; add a zoom to inspect 4K pixels. */
const WIDEST = 1920;
const CACHE_BYTES = 160 * 1024 * 1024;

export class FramePlayer {
  state = IDLE;
  readonly width: number;
  readonly height: number;
  private readonly listeners = new Set<() => void>();
  private readonly input: Input;
  private canvas: HTMLCanvasElement | null = null;

  /** Decoded frames, the least recently used one goes first. */
  private readonly slots: Slot[] = [];
  private readonly capacity: number;
  private uses = 0;
  private sink: VideoSampleSink | null = null;
  /** Runs forward from one frame to the next without starting over at a key frame. */
  private stream: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private next = 0;
  private running = false;

  /** Counts up whenever playback starts, stops or jumps, so that older work can tell. */
  private session = 0;
  private cursor = 0;
  private startedAt = 0;
  private startTime = 0;
  private context: AudioContext | null = null;
  private volume: GainNode | null = null;
  private readonly sounds = new Set<AudioBufferSourceNode>();

  constructor(
    file: Blob,
    private readonly index: FrameIndex,
    private readonly video: VideoTrack,
  ) {
    this.input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const scale = Math.min(1, WIDEST / video.width);
    this.width = Math.max(1, Math.round(video.width * scale));
    this.height = Math.max(1, Math.round(video.height * scale));
    this.capacity = Math.min(60, Math.max(8, Math.floor(CACHE_BYTES / (4 * this.width * this.height))));
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private update(change: Partial<PlayerState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  attach(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    if (!canvas) return this.pause(); // someone looks at another page
    canvas.width = this.width;
    canvas.height = this.height;
    this.state = { ...this.state, shown: null };
    void this.run();
  }

  seek(frame: number) {
    const target = Math.min(this.index.count - 1, Math.max(0, Math.round(frame)));
    // An error belongs to its frame, so it stays until another one is wanted.
    if (target !== this.state.frame) this.update({ frame: target, error: null });
    if (this.state.playing) this.start(target, target);
    void this.run();
  }

  /** Stops at an exact frame. `seek` keeps playing from there. */
  go(frame: number) {
    this.pause();
    this.seek(frame);
  }

  step(frames: number) {
    this.go(this.state.frame + frames);
  }

  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }

  play() {
    if (this.state.playing || !this.video.decoder) return;
    const { frame } = this.state;
    this.update({ playing: true, error: null });
    if (frame >= this.index.count - 1) this.start(0, 0);
    else this.start(frame, frame + 1);
    void this.run();
  }

  pause() {
    this.session++;
    this.stopSound();
    if (this.state.playing) this.update({ playing: false });
  }

  setMuted(muted: boolean) {
    if (this.volume) this.volume.gain.value = muted ? 0 : 1;
    this.update({ muted });
  }

  dispose() {
    this.pause();
    this.canvas = null;
    this.listeners.clear();
    void this.stream?.return();
    void this.context?.close();
    this.slots.length = 0;
    this.input.dispose();
  }

  /** Sets the clock to the time of frame `from`, with frame `cursor` to be shown next. */
  private start(from: number, cursor: number) {
    this.session++;
    this.stopSound();
    this.cursor = cursor;
    this.startTime = this.index.time[from];
    this.startedAt = performance.now();
    // Fails when the file is closed meanwhile or its sound is damaged. The picture doesn't need it.
    this.playSound(this.session).catch(() => {});
  }

  private readonly clock = () => this.startTime + (performance.now() - this.startedAt) / 1000;

  /** The only place that decodes and paints, so that seeking and playing never get in each other's way. */
  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.canvas) {
        const { frame, shown, playing } = this.state;
        if (!playing && shown === frame) break;
        try {
          await (playing ? this.playNext(this.session) : this.show(frame));
        } catch (error) {
          if (!this.canvas || this.state.frame !== frame) continue; // nobody waits for it any more
          this.pause();
          // The last picture must not pass for this frame.
          if (shown !== frame) this.canvas.getContext("2d")?.clearRect(0, 0, this.width, this.height);
          this.update({ shown: frame, error: error instanceof Error ? error.message : String(error) });
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async show(frame: number) {
    if (!this.video.decoder) return this.update({ shown: frame });
    const slot = await this.load(frame, () => this.state.frame === frame && !this.state.playing);
    if (slot) this.paint(slot);
  }

  private async playNext(session: number) {
    const { time, count } = this.index;
    // Frames that are already late are left out, so that picture and sound stay together.
    const frame = Math.max(this.cursor, frameAt(time, this.clock()));
    if (this.cursor >= count) return this.pause();
    const slot = await this.load(frame, () => this.session === session);
    while (this.session === session && this.clock() < time[frame]) await new Promise(requestAnimationFrame);
    if (!slot || this.session !== session) return;
    this.cursor = frame + 1;
    this.paint(slot);
  }

  private paint({ frame, canvas }: Slot) {
    this.canvas?.getContext("2d")?.drawImage(canvas, 0, 0);
    this.update(this.state.playing ? { frame, shown: frame } : { shown: frame });
  }

  /** Decodes up to `frame`, or gives up and returns null once nobody wants it any more. */
  private async load(frame: number, wanted: () => boolean): Promise<Slot | null> {
    const cached = this.slots.find((slot) => slot.frame === frame);
    if (cached) {
      cached.used = ++this.uses;
      return cached;
    }
    const { time, key: keys } = this.index;
    this.sink ??= new VideoSampleSink((await this.input.getPrimaryVideoTrack())!, {
      hardwareAcceleration: this.video.decoder === "software" ? "prefer-software" : "no-preference",
    });
    // Going on is faster than starting over, unless there is a key frame on the way.
    const key = keys.lastIndexOf(1, frame);
    if (!this.stream || frame < this.next || key > this.next) {
      await this.stream?.return();
      // Someone who goes back one frame will soon want the frames before it as well. Those before
      // its key frame may be damaged without any harm to this one.
      const from = frame < (this.state.shown ?? 0) ? Math.max(0, key, frame - (this.capacity >> 1)) : frame;
      this.stream = this.sink.samples(time[from]);
      this.next = from;
    }
    while (wanted()) {
      const { value: sample } = await this.stream.next().catch(() => ({ value: undefined }));
      if (!sample) {
        this.stream = null;
        break;
      }
      try {
        // If there is no picture at its start, a stream begins with an earlier one.
        if (sample.timestamp < time[this.next] - 1e-4) continue;
        let at = this.next;
        while (time[at] < sample.timestamp - 1e-6) at++;
        this.next = at + 1;
        if (at > frame) break;
        if (at > frame - this.capacity) {
          const slot = this.keep(at, sample);
          if (at === frame) return slot;
        }
      } finally {
        sample.close();
      }
    }
    if (!wanted()) return null;
    // The decoder works ahead, so a damaged frame also costs intact ones before it. Decoded alone,
    // none of them is lost.
    const failed = (reason = "") => new Error(`Frame ${frame} could not be decoded. ${reason}`.trim());
    const sample = await this.sink.getSample(time[frame]).catch((error: Error) => {
      throw failed(error.message);
    });
    try {
      // A frame without a picture brings an earlier one along.
      if (!sample || sample.timestamp < time[frame] - 1e-4) throw failed();
      const slot = this.keep(frame, sample);
      return wanted() ? slot : null;
    } finally {
      sample?.close();
    }
  }

  private keep(frame: number, sample: VideoSample): Slot {
    let slot = this.slots.find((candidate) => candidate.frame === frame);
    if (!slot && this.slots.length < this.capacity) {
      slot = { frame, canvas: new OffscreenCanvas(this.width, this.height), used: 0 };
      this.slots.push(slot);
    }
    slot ??= this.slots.reduce((oldest, candidate) => (candidate.used < oldest.used ? candidate : oldest));
    slot.frame = frame;
    slot.used = ++this.uses;
    sample.draw(slot.canvas.getContext("2d")!, 0, 0, this.width, this.height);
    return slot;
  }

  private async playSound(session: number) {
    const track = await this.input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode()) || session !== this.session) return;
    this.context ??= new AudioContext();
    const { context } = this;
    if (!this.volume) {
      this.volume = context.createGain();
      this.volume.connect(context.destination);
    }
    this.volume.gain.value = this.state.muted ? 0 : 1;
    await context.resume();
    const offset = context.currentTime - this.clock();
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(this.clock())) {
      if (session !== this.session) return;
      const sound = context.createBufferSource();
      sound.buffer = buffer;
      sound.connect(this.volume);
      const late = context.currentTime - (timestamp + offset);
      if (late > 0) sound.start(0, late);
      else sound.start(timestamp + offset);
      this.sounds.add(sound);
      sound.onended = () => this.sounds.delete(sound);
      // Half a second ahead is enough.
      while (session === this.session && timestamp + offset - context.currentTime > 0.5)
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private stopSound() {
    for (const sound of this.sounds) sound.stop();
    this.sounds.clear();
  }
}
