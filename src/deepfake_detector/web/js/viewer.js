// The picture and the region outlines on top of it.

import { NAMES, REGIONS, colour, prepare } from "./dom.js";

const HIDDEN = { turned: "turned away", covered: "covered", small: "too small" };

export class Viewer {
  constructor(stage, video, overlay) {
    Object.assign(this, { stage, video, overlay, track: [], point: null, outlines: true });
    const fit = () => {
      if (!video.videoWidth) return;
      stage.style.setProperty("--ratio", `${video.videoWidth} / ${video.videoHeight}`);
      stage.style.setProperty("--shape", video.videoWidth / video.videoHeight);
    };
    video.addEventListener("loadedmetadata", fit);
    video.addEventListener("resize", fit); // a turned phone changes shape during a session
  }

  /** Shows the outlines recorded for the frame nearest to `time`. */
  seek(time) {
    if (!this.track.length) return;
    if (time > this.track.at(-1).t + 0.5) return this.draw(null); // not analysed this far
    let low = 0;
    let high = this.track.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (this.track[middle].t <= time) low = middle;
      else high = middle;
    }
    const nearer = Math.abs(this.track[high].t - time) < Math.abs(this.track[low].t - time);
    this.draw(this.track[nearer ? high : low]);
  }

  draw(point = this.point) {
    this.point = point;
    const { ctx, width, height } = prepare(this.overlay);
    if (!point || !this.outlines) return;
    const mirrored = this.stage.classList.contains("mirrored");
    const labels = [];
    point.outlines.forEach((outline, i) => {
      const corners = outline.map(([x, y]) => [(mirrored ? 1 - x : x) * width, y * height]);
      const readable = point.states[i] === "ok";
      ctx.beginPath();
      corners.forEach(([x, y], n) => ctx[n ? "lineTo" : "moveTo"](x, y));
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.setLineDash(readable ? [] : [5, 5]);
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgb(11 30 27 / 0.55)"; // a dark edge keeps the line visible on any skin
      ctx.stroke();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = readable ? colour(REGIONS[i]) : colour("unsure");
      ctx.stroke();
      ctx.setLineDash([]);
      this.label(ctx, corners, i, readable ? "" : HIDDEN[point.states[i]], labels);
    });
  }

  /** `taken` lists the labels already drawn, which this one must not cover. */
  label(ctx, corners, i, reason, taken) {
    if (this.overlay.clientWidth < 240) return;
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    const text = NAMES[REGIONS[i]] + (reason ? `, ${reason}` : "");
    const wide = ctx.measureText(text).width + 14;
    const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
    const x = Math.max(4, Math.min(this.overlay.clientWidth - wide - 4, middle - wide / 2));
    let y = i === 0 ? Math.min(...ys) - 30 : Math.max(...ys) + 8;
    while (taken.some((o) => x < o.x + o.wide && o.x < x + wide && Math.abs(o.y - y) < 25)) y += 5;
    taken.push({ x, y, wide });
    ctx.fillStyle = "rgb(11 30 27 / 0.8)";
    ctx.beginPath();
    ctx.roundRect(x, y, wide, 23, 5);
    ctx.fill();
    ctx.fillStyle = colour("ink");
    ctx.textAlign = "left";
    ctx.fillText(text, x + 7, y + 16);
  }
}
