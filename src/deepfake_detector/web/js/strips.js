// The pulse waves: three regions on one time axis, with the forehead's beats ruled through all.

import { $, NAMES, REGIONS, colour, dot, el, fixed, key, prepare, showTooltip, hideTooltip, unread } from "./dom.js";

const AXIS = 26;

export class Strips {
  constructor(canvas, lanes, onSeek) {
    this.canvas = canvas;
    this.lanes = lanes;
    this.signals = null;
    this.hover = null;
    canvas.addEventListener("click", (event) => {
      const time = this.timeAt(event);
      if (time !== null && !this.live) onSeek(time);
    });
    canvas.addEventListener("pointermove", (event) => {
      this.hover = this.timeAt(event);
      this.explain(event);
      this.draw(this.now);
    });
    canvas.addEventListener("pointerleave", () => {
      this.hover = null;
      hideTooltip();
      this.draw(this.now);
    });
    this.show(null);
  }

  show(signals, method, live = false, now = null) {
    this.signals = signals;
    this.wave = signals?.[method] ?? null;
    this.live = live;
    this.canvas.classList.toggle("live", live);
    this.lanes.replaceChildren(
      ...REGIONS.map((region, i) => {
        const bpm = this.wave?.region_bpm[i];
        const read = bpm == null ? [unread(this.wave, i)] : [`${bpm} BPM`, `${fixed(this.wave.region_snr[i], 1)} dB`];
        const texts = read.map((text) => el("span", { text }));
        return el("div", { class: "lane" }, el("b", {}, key(region), NAMES[region]), el("p", {}, ...texts));
      }),
    );
    const ruler = NAMES[REGIONS[Math.max(0, this.reference)]].toLowerCase();
    $("waves-reading").textContent =
      `Each vertical line is a ${ruler} heartbeat. On a real face the other regions peak on the same lines.`;
    this.draw(now ?? this.start);
  }

  get start() {
    return this.signals?.start ?? 0;
  }

  get end() {
    const samples = this.wave?.waves[0].length ?? 0;
    return this.start + Math.max(0, samples - 1) / (this.signals?.fs ?? 1);
  }

  /** The visible stretch: the page being played, or the latest seconds when live. */
  get page() {
    const length = this.canvas.clientWidth < 560 ? 6 : 12;
    if (this.live) return { from: Math.max(this.start, this.end - length), length };
    // The last page stays when the video plays on past what was analysed.
    const played = Math.max(0, Math.min(this.now ?? this.start, this.end - 0.01) - this.start);
    return { from: this.start + Math.floor(played / length) * length, length };
  }

  timeAt(event) {
    if (!this.wave) return null;
    const { from, length } = this.page;
    const time = from + (event.offsetX / this.canvas.clientWidth) * length;
    return time <= this.end ? time : null;
  }

  get reference() {
    return this.wave?.beats.findIndex((beats) => beats.length > 0) ?? -1;
  }

  explain(event) {
    const ruler = this.reference;
    if (this.hover === null || ruler < 0) return hideTooltip();
    const nearest = (beats, time) => beats.reduce((a, b) => (Math.abs(b - time) < Math.abs(a - time) ? b : a));
    const beat = nearest(this.wave.beats[ruler], this.hover);
    const rows = [[REGIONS[ruler], `${beat.toFixed(2)} s`, `${NAMES[REGIONS[ruler]].toLowerCase()} beat`]];
    this.wave.beats.forEach((beats, i) => {
      if (i === ruler || !beats.length) return;
      const gap = Math.round((nearest(beats, beat) - beat) * 1000);
      rows.push([REGIONS[i], `${Math.abs(gap)} ms ${gap < 0 ? "earlier" : "later"}`, NAMES[REGIONS[i]].toLowerCase()]);
    });
    showTooltip(event, rows);
  }

  draw(now) {
    this.now = now;
    const { ctx, width, height } = prepare(this.canvas);
    if (!width) return;
    const { from, length } = this.page;
    const scale = width / length;
    const bottom = height - AXIS;
    const lane = bottom / REGIONS.length;
    const x = (time) => (time - from) * scale;
    const rule = (at, stroke, thickness = 1, top = 0) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = thickness;
      ctx.beginPath();
      ctx.moveTo(at, top);
      ctx.lineTo(at, bottom);
      ctx.stroke();
    };

    // ECG paper: a fine line every 0.2 seconds, a strong one every second.
    const first = Math.ceil(from * 5);
    const labelled = scale < 36 ? 10 : 5; // on narrow screens only every other second
    for (let i = first; i <= (from + length) * 5; i += 1) {
      const whole = i % 5 === 0;
      rule(Math.round(x(i / 5)) + 0.5, colour(whole ? "grid-strong" : "grid"));
      if (i % labelled === 0 && x(i / 5) < width - 24) {
        ctx.fillStyle = colour("ink-3");
        ctx.textAlign = x(i / 5) < 8 ? "left" : "center";
        ctx.fillText(`${i / 5} s`, Math.max(4, x(i / 5)), height - 8);
      }
    }
    ctx.strokeStyle = colour("grid-strong");
    for (let i = 1; i <= REGIONS.length; i += 1) {
      ctx.beginPath();
      ctx.moveTo(0, Math.round(i * lane) + 0.5);
      ctx.lineTo(width, Math.round(i * lane) + 0.5);
      ctx.stroke();
    }

    const visible = (time) => time >= from && time <= from + length;
    if (this.reference >= 0) {
      ctx.globalAlpha = 0.75;
      for (const beat of this.wave.beats[this.reference].filter(visible)) {
        rule(x(beat), colour(REGIONS[this.reference]));
      }
      ctx.globalAlpha = 1;
    }
    REGIONS.forEach((region, i) => {
      const middle = (i + 0.5) * lane;
      const y = (value) => middle - Math.max(-2.7, Math.min(2.7, value)) * lane * 0.16;
      ctx.strokeStyle = colour(region);
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      if (!this.wave) {
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.moveTo(0, middle);
        ctx.lineTo(width, middle);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return;
      }
      const { fs } = this.signals;
      const values = this.wave.waves[i];
      ctx.beginPath();
      let drawing = false;
      const last = Math.min(values.length - 1, Math.ceil((from + length - this.start) * fs));
      for (let s = Math.max(0, Math.floor((from - this.start) * fs)); s <= last; s += 1) {
        if (values[s] === null) drawing = false;
        else {
          ctx[drawing ? "lineTo" : "moveTo"](x(this.start + s / fs), y(values[s]));
          drawing = true;
        }
      }
      ctx.stroke();
      for (const beat of this.wave.beats[i].filter(visible)) {
        const value = values[Math.round((beat - this.start) * fs)];
        if (value != null) dot(ctx, x(beat), y(value), colour(region));
      }
    });
    if (!this.live && this.wave && now !== null && visible(now)) rule(x(now), colour("ink"), 2);
    if (this.hover !== null) rule(x(this.hover), colour("ink-3"));
  }
}
