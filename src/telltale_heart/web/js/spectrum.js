// Strength of every heart rate, per region. A shared pulse stacks all three peaks on one rate.

import { NAMES, REGIONS, colour, dot, prepare, showTooltip, hideTooltip } from "./dom.js";

const PAD = { left: 18, right: 18, top: 44, bottom: 30 };

export class Spectrum {
  constructor(canvas) {
    this.canvas = canvas;
    canvas.addEventListener("pointermove", (event) => {
      if (!this.wave) return;
      const span = canvas.clientWidth - PAD.left - PAD.right;
      const share = Math.max(0, Math.min(1, (event.offsetX - PAD.left) / span));
      this.hover = Math.round(share * (this.grid.length - 1));
      const rows = REGIONS.map((region, i) => [region, this.wave.spectrum[i][this.hover], NAMES[region].toLowerCase()]);
      showTooltip(event, [
        [null, `${this.grid[this.hover]} BPM`, ""],
        ...rows.filter((r) => r[1] !== null).map(([r, v, n]) => [r, `${Math.round((100 * v) / this.top)}%`, n]),
      ]);
      this.draw();
    });
    canvas.addEventListener("pointerleave", () => {
      this.hover = null;
      hideTooltip();
      this.draw();
    });
    this.show(null);
  }

  show(signals, method) {
    this.wave = signals?.[method] ?? null;
    this.grid = signals?.bpm_grid ?? [42, 240];
    this.top = this.wave ? Math.max(...this.wave.spectrum.flat().map((v) => v ?? 0)) : 1;
    if (!this.wave) this.hover = null;
    this.draw();
  }

  /** The strongest rate of each region, with rates within 8 BPM treated as one peak. */
  peaks() {
    const found = this.wave.spectrum
      .map((values, i) => ({ i, at: values.indexOf(Math.max(...values)), strength: Math.max(...values) }))
      .filter(({ i }) => this.wave.spectrum[i][0] !== null)
      .sort((a, b) => a.at - b.at);
    const groups = [];
    for (const peak of found) {
      const near = groups.at(-1);
      if (near && this.grid[peak.at] - this.grid[near.at(-1).at] <= 8) near.push(peak);
      else groups.push([peak]);
    }
    return groups;
  }

  draw() {
    const { ctx, width, height } = prepare(this.canvas);
    if (!width) return;
    const low = this.grid[0];
    const span = this.grid.at(-1) - low;
    const x = (bpm) => PAD.left + ((bpm - low) / span) * (width - PAD.left - PAD.right);
    const base = height - PAD.bottom;
    const y = (power) => base - (power / this.top) * (base - PAD.top);
    const line = (x1, y1, x2, y2, stroke) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    ctx.textAlign = "center";
    for (let bpm = 60; bpm <= 240; bpm += width < 420 ? 60 : 30) {
      line(Math.round(x(bpm)) + 0.5, PAD.top - 12, Math.round(x(bpm)) + 0.5, base, colour("grid-strong"));
      ctx.fillStyle = colour("ink-3");
      ctx.textAlign = bpm === 240 ? "right" : "center";
      ctx.fillText(bpm === 240 ? "240 BPM" : `${bpm}`, bpm === 240 ? width - 8 : x(bpm), height - 9);
    }
    line(PAD.left, base + 0.5, width - PAD.right, base + 0.5, colour("grid-strong"));
    if (!this.wave) return;

    if (this.hover != null) line(x(this.grid[this.hover]), PAD.top - 12, x(this.grid[this.hover]), base, colour("ink-2"));
    REGIONS.forEach((region, i) => {
      if (this.wave.spectrum[i][0] === null) return;
      ctx.strokeStyle = colour(region);
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.beginPath();
      this.wave.spectrum[i].forEach((power, s) => ctx[s ? "lineTo" : "moveTo"](x(this.grid[s]), y(power)));
      ctx.stroke();
    });
    ctx.font = ctx.font.replace("14px", "600 15px");
    ctx.textAlign = "left";
    const groups = this.peaks();
    const taken = groups.flat().map((p) => [x(this.grid[p.at]) - 7, y(p.strength) - 7, 14, 14]);
    for (const { i, at, strength } of groups.flat()) dot(ctx, x(this.grid[at]), y(strength), colour(REGIONS[i]));
    for (const group of groups) {
      const rates = group.map((p) => this.grid[p.at]);
      const [least, most] = [Math.min(...rates), Math.max(...rates)];
      const text = least === most ? `${least} BPM` : `${least}–${most} BPM`;
      const wide = ctx.measureText(text).width;
      const highest = Math.min(...group.map((p) => y(p.strength)));
      // Above its peak, or beside it where that would cover another peak or label.
      const spots = [
        [Math.max(4, Math.min(width - wide - 4, x((least + most) / 2) - wide / 2)), highest - 26],
        [x(most) + 11, highest - 7],
        [x(least) - 11 - wide, highest - 7],
      ].map(([left, top]) => [left, top, wide, 14]);
      const free = ([left, top, w, h]) =>
        left >= 4 && left + w <= width - 4 && !taken.some(([l, t, tw, th]) => left < l + tw && l < left + w && top < t + th && t < top + h);
      const spot = spots.find(free) ?? spots[0];
      taken.push(spot);
      ctx.strokeStyle = colour("screen");
      ctx.lineWidth = 4;
      ctx.strokeText(text, spot[0], spot[1] + 12);
      ctx.fillStyle = colour("ink");
      ctx.fillText(text, spot[0], spot[1] + 12);
    }
  }
}
