// Region against region: the waves' correlation above the diagonal, beat timing below it.

import { NAMES, REGIONS, colour, el, fixed, key, unread } from "./dom.js";

export function showMatrix(table, signals, method) {
  const wave = signals?.[method] ?? null;
  table.replaceChildren(
    ...REGIONS.map((row, r) =>
      el("tr", {}, ...REGIONS.map((column, c) => (r === c ? nameCell(wave, r) : pairCell(wave, r, c)))),
    ),
  );
}

function nameCell(data, r) {
  const bpm = data?.region_bpm[r];
  const rate = bpm == null ? unread(data, r) : `${bpm} BPM`;
  return el("th", {}, key(REGIONS[r]), el("b", { text: NAMES[REGIONS[r]] }), el("small", { text: rate }));
}

function pairCell(data, r, c) {
  const pair = `${NAMES[REGIONS[r]]} and ${NAMES[REGIONS[c]].toLowerCase()}`;
  const value = data?.correlation[r][c];
  if (value == null) return el("td", { "aria-label": `${pair}: not measured` }, el("small", { text: "Not measured" }));
  if (c > r) {
    const strength = Math.max(0, Math.min(1, value));
    const fill = `color-mix(in oklab, #33705f ${Math.round(100 * strength)}%, ${colour("screen")})`;
    return el(
      "td",
      { style: { background: fill }, "aria-label": `${pair}: correlation ${value.toFixed(2)}` },
      el("div", { class: "value", text: fixed(value, 2) }),
      el("small", { text: value >= 0.5 ? "in step" : value >= 0.3 ? "partly in step" : "unrelated", style: { color: colour("ink") } }),
    );
  }
  return beatCell(pair, data.offsets[`${c}-${r}`] ?? [], data.lag_ms[c][r]);
}

function beatCell(pair, offsets, lag) {
  if (offsets.length < 3) return el("td", {}, el("small", { text: "Too few beats" }));
  const radius = 26;
  const place = (offset, distance) => [
    32 + distance * Math.sin(2 * Math.PI * offset),
    32 - distance * Math.cos(2 * Math.PI * offset),
  ];
  const mean = (f) => offsets.reduce((sum, o) => sum + f(2 * Math.PI * o), 0) / offsets.length;
  const steadiness = Math.hypot(mean(Math.cos), mean(Math.sin));
  const text = steadiness < 0.6 ? "scattered" : `${Math.abs(lag)} ms apart`;
  const dots = offsets.map((offset) => {
    const [cx, cy] = place(offset, radius);
    return el("circle", { cx, cy, r: 3.5, fill: colour("ink"), "fill-opacity": 0.6 });
  });
  const dial = el(
    "svg",
    { viewBox: "0 0 64 64", "aria-hidden": "true" },
    el("circle", { cx: 32, cy: 32, r: radius, fill: "none", stroke: colour("ink-3"), "stroke-width": 1 }),
    el("line", { x1: 32, y1: 11, x2: 32, y2: 17, stroke: colour("ink-2"), "stroke-width": 2 }),
    ...dots,
  );
  return el("td", { "aria-label": `${pair}: ${offsets.length} beats, ${text}` }, dial, el("small", { text }));
}
