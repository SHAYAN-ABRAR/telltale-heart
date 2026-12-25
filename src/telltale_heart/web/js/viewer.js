// The picture, with the region outlines and the pulse map on top of it.

import { $, NAMES, REGIONS, colour, prepare } from "./dom.js";

const HIDDEN = { turned: "turned away", covered: "covered", small: "too small" };
const EDGE = "rgb(11 30 27 / 0.55)"; // dark, which keeps lines and lights visible on any skin
const LIVE_LAG = 1; // seconds the lights run behind the webcam, whose latest waves are on their way
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export class Viewer {
  constructor(stage, video, overlay) {
    Object.assign(this, { stage, video, overlay, track: [], point: null, map: null });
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

  /** Takes the pulse map of a report, and the waves its lights blink with. */
  light(report, method, live) {
    const map = report?.map ?? null;
    const { start, fs, [method]: wave } = report?.signals ?? {};
    Object.assign(this, { map, start: start + (live ? LIVE_LAG : 0), fs, waves: wave?.waves ?? [] });
    $("lights").disabled = $("map-reading").hidden = !map;
    if (!map) return;
    const all = map.filter((on) => on !== null).length;
    const on = map.filter(Boolean).length;
    const doubt = (verdict) => report.issues.some(({ blocks }) => blocks === verdict || blocks === "all");
    let meaning = "There is no pulse that the whole face shares.";
    // On faces without any pulse, up to a fifth of the lights came on by chance.
    if (on < all / 5) {
      if (doubt("deepfake") || report.verdict === "real") meaning = "The recording is not good enough for the map.";
    } else {
      meaning = "There the skin beats with the rest of the face.";
      if (doubt("real")) meaning = "There the skin changes with the rest of the face, but the light can cause that.";
      if (on < all) {
        meaning += doubt("deepfake")
          ? " The others may be off only because of the recording."
          : " Where a light is off, no matching pulse was found.";
      }
    }
    $("map-reading").textContent = `${on} of ${all} lights are on. ${meaning}`;
  }

  draw(point = this.point) {
    this.point = point;
    const { ctx, width, height } = prepare(this.overlay);
    if (!point) return;
    const mirrored = this.stage.classList.contains("mirrored");
    const place = ([x, y]) => [(mirrored ? 1 - x : x) * width, y * height];
    if (this.map && $("lights").checked && point.spots.length) this.drawLights(ctx, point.spots.map(place), point.t);
    if ($("outlines").checked) this.drawOutlines(ctx, point, place);
  }

  /** One light for each patch of skin that could be read. Those that are on grow with every beat. */
  drawLights(ctx, places, time) {
    const xs = places.map(([x]) => x);
    const size = Math.max(2, 0.022 * (Math.max(...xs) - Math.min(...xs)));
    const discs = (on, radius, fill) => {
      ctx.beginPath();
      places.filter((_, i) => this.map[i] === on).forEach(([x, y]) => {
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
      });
      ctx.fillStyle = fill;
      ctx.fill();
    };
    discs(false, 0.75 * size, colour("ink-3"));
    discs(false, 0.75 * size - 1, colour("screen"));
    const radius = size * (0.7 + 0.6 * this.beat(time));
    discs(true, radius + 1.5, EDGE);
    discs(true, radius, colour("real"));
  }

  /** How far the pulse has risen, from 0 between two beats to 1 at a beat. */
  beat(time) {
    const at = Math.round((time - this.start) * this.fs);
    const heights = this.waves.map((wave) => wave[at]).filter((height) => height != null);
    if (calm.matches || !heights.length) return 0.5;
    const height = heights.reduce((sum, value) => sum + value) / heights.length;
    return Math.max(0, Math.min(1, 0.5 + height / 3));
  }

  drawOutlines(ctx, point, place) {
    const labels = [];
    point.outlines.forEach((outline, i) => {
      const corners = outline.map(place);
      const readable = point.states[i] === "ok";
      ctx.beginPath();
      corners.forEach(([x, y], n) => ctx[n ? "lineTo" : "moveTo"](x, y));
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.setLineDash(readable ? [] : [5, 5]);
      ctx.lineWidth = 5;
      ctx.strokeStyle = EDGE;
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
