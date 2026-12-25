// Connects the controls to the viewer, the charts and the server.

import { LiveLink, MAX_MEGABYTES, analyse } from "./api.js";
import { $, announce } from "./dom.js";
import { showMatrix } from "./matrix.js";
import { Spectrum } from "./spectrum.js";
import { Strips } from "./strips.js";
import { showIntro, showVerdict } from "./verdict.js";
import { Viewer } from "./viewer.js";

const video = $("video");
const viewer = new Viewer($("stage"), video, $("overlay"));
const strips = new Strips($("waves"), $("lanes"), seek);
const spectrum = new Spectrum($("spectrum"));

let report = null;
let method = "pos";
let picked = false; // whether the reader chose the method; until then the charts show what decided
let running = null; // stops whatever is in progress: an upload or a webcam session

// ---- Results ----

function show(next, live = false) {
  report = next;
  if (!picked) method = report.method ?? "pos";
  showVerdict(report);
  drawCharts(live);
}

function drawCharts(live = false) {
  const signals = report?.signals ?? null;
  for (const name of ["pos", "chrom"]) {
    $(`method-${name}`).setAttribute("aria-pressed", String(method === name));
    $(`method-${name}`).disabled = signals !== null && !signals[name];
  }
  strips.show(signals, method, live, live ? null : video.currentTime);
  spectrum.show(signals, method);
  showMatrix($("matrix"), signals, method);
}

function clearResults() {
  report = null;
  picked = false;
  viewer.track = [];
  viewer.draw(null);
  showIntro();
  drawCharts();
}

function say(text, problem = false) {
  $("status").textContent = text;
  $("status").classList.toggle("problem", problem);
  announce("said-status", text);
}

// ---- Video files ----

async function open(file) {
  if (!file) return;
  running?.();
  setMode("file");
  closeFile();
  if (file.size > MAX_MEGABYTES * 1024 * 1024) {
    say(`This file is over the ${MAX_MEGABYTES} MB limit. Trim the clip and try again.`, true);
    return;
  }
  const stop = new AbortController();
  running = () => stop.abort();
  video.src = URL.createObjectURL(file);
  video.hidden = false;
  $("drop").hidden = true;
  $("cancel").hidden = false;
  $("progress").hidden = false;
  $("progress").removeAttribute("value");
  say(`Uploading ${file.name}`);
  const problem = await analyse(file, onEvent, stop.signal).then(() => null, (error) => error);
  if (stop.signal.aborted) return; // whoever stopped it has already changed the page
  running = null;
  if (problem) {
    closeFile();
    return say(problem.message, true);
  }
  $("cancel").hidden = $("progress").hidden = true;
  $("replace").hidden = false;
  $("transport").hidden = $("outlines-label").hidden = !video.videoWidth;
  say(file.name);
  if (video.videoWidth && !matchMedia("(prefers-reduced-motion: reduce)").matches) play();
}

function onEvent(event) {
  if (event.type === "queued") say("Waiting for another analysis to finish");
  if (event.type === "progress") {
    const of = event.total ? ` of ${event.total.toFixed(0)}` : "";
    say(`Reading the face: ${event.seconds.toFixed(0)}${of} seconds`);
    if (event.total) $("progress").value = Math.min(1, event.seconds / event.total);
  }
  if (event.type === "report") {
    show(event);
    viewer.track = video.videoWidth ? event.track : []; // no outlines without a picture
    onTime(video.currentTime);
  }
}

function closeFile() {
  video.pause();
  URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  video.load();
  video.hidden = true;
  for (const id of ["transport", "outlines-label", "replace", "unplayable", "cancel", "progress"]) $(id).hidden = true;
  $("drop").hidden = false;
  $("file").value = "";
  clearResults();
  say("");
}

// ---- Playback ----

function play() {
  if (video.ended) video.currentTime = 0;
  video.play().catch(() => {}); // refused autoplay leaves the video paused, which is fine
}

function seek(time) {
  if (video.readyState) video.currentTime = time; // else it would apply to the next video
  onTime(time);
}

function onTime(time) {
  // Files recorded in a browser do not say how long they are, but the analysis has seen the end.
  const length = Number.isFinite(video.duration) ? video.duration : Math.max(time, viewer.track.at(-1)?.t ?? 0);
  viewer.seek(time);
  strips.draw(time);
  $("seek").max = length;
  $("seek").value = time;
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  $("time").textContent = `${clock(time)} / ${clock(length)}`;
  $("seek").setAttribute("aria-valuetext", $("time").textContent);
}

function follow(_, frame) {
  video.requestVideoFrameCallback(follow);
  if (report && !video.srcObject && !video.hidden) onTime(frame.mediaTime);
}

video.requestVideoFrameCallback(follow);
video.addEventListener("seeked", () => report && !video.srcObject && onTime(video.currentTime));
video.addEventListener("error", () => ($("unplayable").hidden = !video.getAttribute("src")));
for (const event of ["play", "pause", "ended", "emptied"]) {
  video.addEventListener(event, () => {
    $("play").classList.toggle("playing", !video.paused);
    $("play").setAttribute("aria-label", video.paused ? "Play" : "Pause");
  });
}
$("play").addEventListener("click", () => (video.paused ? play() : video.pause()));
$("seek").addEventListener("input", () => seek(Number($("seek").value)));

// ---- Webcam ----

const CAMERA_PROBLEMS = {
  NotAllowedError: "The browser blocked the webcam. Allow it for this page, then start again.",
  NotFoundError: "No webcam was found.",
  NotReadableError: "Another program is using the webcam. Close it, then start again.",
};

async function startCamera() {
  if (!navigator.mediaDevices) return say("The webcam only works on localhost or over https.", true);
  $("camera-start").disabled = true;
  say("Waiting for permission to use the webcam");
  const wanted = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
  let problem;
  const stream = await navigator.mediaDevices.getUserMedia({ video: wanted }).catch((error) => {
    problem = CAMERA_PROBLEMS[error.name] ?? "The webcam could not be started.";
  });
  $("camera-start").disabled = false;
  const release = () => stream?.getTracks().forEach((track) => track.stop());
  if (!isMode("camera")) return release(); // the user moved on before answering
  if (problem) return say(problem, true);
  clearResults();
  const link = new LiveLink(onMessage, (reason) => stopCamera(reason));
  running = () => {
    running = null;
    link.close();
    release();
    video.srcObject = null;
    video.hidden = true;
    viewer.track = [];
    viewer.draw(null);
    $("stage").classList.remove("mirrored");
    $("camera").hidden = false;
    $("camera-stop").hidden = $("outlines-label").hidden = true;
  };
  stream.getVideoTracks()[0].onended = () => stopCamera("The webcam was disconnected.");
  $("camera").hidden = true;
  $("camera-stop").hidden = $("outlines-label").hidden = false;
  $("stage").classList.add("mirrored");
  video.hidden = false;
  video.srcObject = stream;
  play();
  say("Looking for a face");
  sendFrames(link);
}

function stopCamera(problem) {
  running?.();
  say(problem ?? "", Boolean(problem));
}

function sendFrames(link) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  let start;
  let last = -1;
  const grab = (now, frame) => {
    if (!video.srcObject || link.socket.readyState > WebSocket.OPEN) return;
    video.requestVideoFrameCallback(grab);
    const taken = (frame.captureTime ?? now) / 1000; // not when it was shown
    start ??= taken;
    const seconds = taken - start;
    if (!link.ready || seconds <= last) return;
    last = seconds;
    canvas.width = Math.min(640, video.videoWidth);
    canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    link.send(seconds, new Promise((done) => canvas.toBlob(done, "image/jpeg", 1)));
  };
  video.requestVideoFrameCallback(grab);
}

function onMessage(message) {
  if (message.type === "frame") return viewer.draw(message);
  const { readable_seconds: seconds, needed_seconds: needed } = message;
  show(message, true);
  const seen = viewer.point?.states.length;
  if (!seen) say("No face in view");
  else if (seconds < needed) say(`Hold still: ${Math.floor(seconds)} of ${needed} seconds read`);
  else say(`Verdict covers the last ${Math.round(message.seconds)} seconds`);
}

// ---- Controls ----

function setMode(mode) {
  for (const name of ["file", "camera"]) $(`mode-${name}`).setAttribute("aria-pressed", String(name === mode));
  $("drop").hidden = mode !== "file" || !video.hidden;
  $("camera").hidden = mode !== "camera";
}

const isMode = (mode) => $(`mode-${mode}`).getAttribute("aria-pressed") === "true";

function switchMode(mode) {
  if (isMode(mode)) return;
  running?.();
  running = null;
  closeFile();
  setMode(mode);
}

$("mode-file").addEventListener("click", () => switchMode("file"));
$("mode-camera").addEventListener("click", () => switchMode("camera"));
$("file").addEventListener("change", (event) => open(event.target.files[0]));
$("replace").addEventListener("click", closeFile);
$("cancel").addEventListener("click", () => {
  running?.();
  running = null;
  closeFile();
});
$("camera-start").addEventListener("click", startCamera);
$("camera-stop").addEventListener("click", () => stopCamera());
$("outlines").addEventListener("change", (event) => {
  viewer.outlines = event.target.checked;
  viewer.draw();
});
for (const name of ["pos", "chrom"]) {
  $(`method-${name}`).addEventListener("click", () => {
    method = name;
    picked = true;
    drawCharts(strips.live);
  });
}

// Dropping anywhere on the page works; missing the box must not navigate away.
addEventListener("dragover", (event) => {
  event.preventDefault();
  $("stage").classList.add("over");
});
addEventListener("dragleave", (event) => event.relatedTarget || $("stage").classList.remove("over"));
addEventListener("drop", (event) => {
  event.preventDefault();
  $("stage").classList.remove("over");
  const { files, items } = event.dataTransfer;
  if (items[0]?.webkitGetAsEntry()?.isDirectory) return say("This is a folder. Drop a video file.", true);
  open(files[0]);
});
function redraw() {
  viewer.draw();
  strips.draw(strips.now);
  spectrum.draw();
}
new ResizeObserver(redraw).observe(document.body);
document.fonts.ready.then(redraw);

setMode("file");
drawCharts();
