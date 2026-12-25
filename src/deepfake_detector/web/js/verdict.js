// The verdict, the reasons for it, and what the recording allowed.

import { $, announce, el, fixed } from "./dom.js";

const WORDS = { real: "Real", deepfake: "Deepfake", inconclusive: "Inconclusive" };
const SHAPES = {
  real: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM7 12.500l3.500 3.500L17 9",
  deepfake: "M12 1.500 22.500 12 12 22.500 1.500 12zM9.400 9.400l5.200 5.200M14.600 9.400l-5.200 5.200",
  inconclusive: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM7 12h10",
};
const NOTE = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 7v6M12 16.500v.500";

const icon = (path) =>
  el(
    "svg",
    { viewBox: "0 0 24 24", "aria-hidden": "true" },
    el("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );

const percent = (share) => `${Math.round(100 * share)}%`;

const number = (value, digits, unit) => {
  const text = fixed(value, digits);
  return unit.startsWith("%") ? `${text}${unit}` : `${text} ${unit}`.trim();
};

export function showVerdict(report) {
  $("intro").hidden = true;
  $("result").hidden = false;
  $("word").className = report.verdict;
  $("word").replaceChildren(icon(SHAPES[report.verdict]), WORDS[report.verdict]);
  $("summary").textContent = report.summary;
  announce("said-verdict", `${WORDS[report.verdict]}. ${report.summary}`);

  $("scale").hidden = report.score === null;
  $("marker").style.left = `${report.score}%`;
  $("score").textContent = `Score ${report.score} of 100`;

  const model = report.model;
  $("decider").hidden = !model;
  if (model) {
    $("decider").textContent =
      `A trained model decided. On people it had not seen it was right ${percent(model.balanced_accuracy)} of the time, ` +
      `and guessing gives 50%. The checks below explain the signal but had no say.`;
  }

  const rows = report.evidence;
  $("evidence").hidden = $("meanings").hidden = rows.length === 0;
  $("evidence").tBodies[0].replaceChildren(...rows.map(evidenceRow));
  $("meanings").querySelector("dl").replaceChildren(
    ...rows.flatMap((row) => [el("dt", { text: row.title }), el("dd", { text: row.meaning })]),
    el("dt", { text: "Where the limits come from" }),
    el("dd", { text: "Recordings of 42 real people and 40 face swaps, most of them compressed. The README shows how the checks did on other people." }),
  );

  // The reason for withholding a verdict is already in the summary.
  const notes = report.issues.filter((issue) => !report.summary.includes(issue.message));
  $("notes").hidden = notes.length === 0;
  $("notes").querySelector("ul").replaceChildren(
    ...notes.map((issue) => el("li", {}, icon(NOTE), el("span", { text: issue.message }))),
  );
}

export function showIntro() {
  $("intro").hidden = false;
  $("result").hidden = true;
  announce("said-verdict", "");
}

function evidenceRow(row) {
  const real = row.vote > 0;
  const bar = el("i", { class: real ? "live" : "fake", style: { width: `${50 * Math.abs(row.vote)}%` } });
  const strength = Math.abs(row.vote) < 0.15 ? "neither" : real ? "real" : "deepfake";
  return el(
    "tr",
    {},
    el("th", { scope: "row", text: row.title }),
    el("td", { text: number(row.value, row.digits, row.unit) }),
    el("td", { text: `${number(row.expected, row.expected % 1 ? row.digits : 0, row.unit.split(" ")[0])} or ${row.better === "higher" ? "more" : "less"}` }),
    el("td", {}, el("div", { class: "vote", role: "img", "aria-label": strength }, bar)),
  );
}
