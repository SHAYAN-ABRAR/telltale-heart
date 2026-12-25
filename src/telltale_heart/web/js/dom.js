// Small helpers shared by the drawing modules.

export const REGIONS = ["forehead", "left_cheek", "right_cheek"];
export const NAMES = { forehead: "Forehead", left_cheek: "Left cheek", right_cheek: "Right cheek" };

export const $ = (id) => document.getElementById(id);

const css = getComputedStyle(document.documentElement);
export const colour = (name) => css.getPropertyValue(`--${name}`).trim();

/** Creates an element. Text always goes in as text, never as markup. */
export function el(tag, options = {}, ...children) {
  const svg = ["svg", "path", "circle", "line"].includes(tag);
  const node = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === "text") node.textContent = value;
    else if (key === "style") Object.assign(node.style, value);
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

/** Tells screen readers something once. Numbers that keep counting are not news. */
export function announce(id, text) {
  const gist = text.replace(/\d+/g, "#");
  if ($(id).dataset.gist === gist) return;
  $(id).dataset.gist = gist;
  $(id).textContent = text;
}

/** What to show for a region without a heart rate. */
export const unread = (wave, i) => (wave?.waves[i].some((value) => value !== null) ? "Too short" : "No signal");

/** A number with a true minus sign, which is as wide as a digit. */
export const fixed = (value, digits) => value.toFixed(digits).replace("-", "\u2212");

export function key(region) {
  return el("i", { class: "key", style: { background: colour(region) } });
}

/** Sizes a canvas to its box at the screen's pixel density and returns a clean context. */
export function prepare(canvas) {
  const density = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(density, 0, 0, density, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = `14px ${getComputedStyle(document.body).fontFamily}`;
  return { ctx, width, height };
}

export function dot(ctx, x, y, fill) {
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, 2 * Math.PI);
  ctx.fillStyle = colour("screen");
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Shows rows of [region or null, strong text, quiet text] beside the pointer. */
export function showTooltip(event, rows) {
  const tip = $("tooltip");
  tip.replaceChildren(
    ...rows.map(([region, strong, quiet]) =>
      el("div", {}, ...(region ? [key(region)] : []), el("b", { text: strong }), el("span", { text: quiet })),
    ),
  );
  tip.hidden = false;
  const { offsetWidth: width, offsetHeight: height } = tip;
  const x = event.clientX + 16 + width > innerWidth ? event.clientX - width - 16 : event.clientX + 16;
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${Math.max(4, event.clientY - height - 12)}px`;
}

export const hideTooltip = () => ($("tooltip").hidden = true);
