import { createHash } from "node:crypto";
import { readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { CONNECTED } from "../../playwright.config";
import { CLIPS } from "./setup";

/** Every test also fails if the page leaves an error unhandled. */
const test = base.extend({
  page: async ({ page }, run) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await run(page);
    expect(errors).toEqual([]);
  },
});

const path = (name: string) => join(CLIPS, name);
const sha256 = (name: string) => createHash("sha256").update(readFileSync(path(name))).digest("hex");
const tab = (page: Page, name: string) => page.getByRole("tab", { name }).click();
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
/** Text in the app itself. The sheet for the printer repeats much of it, out of sight. */
const text = (page: Page, content: string | RegExp, exact = false) => page.getByRole("main").getByText(content, { exact });

async function open(page: Page, name: string, finished = true) {
  if (page.url() === "about:blank") await page.goto("/");
  const dialog = page.waitForEvent("filechooser");
  await button(page, /^Choose /).click();
  await (await dialog).setFiles(path(name));
  if (finished) await expect(page.getByRole("status").first()).toContainText("Audit finished", { timeout: 20_000 });
}

/** Reads the frame number out of the picture itself. */
const inPicture = (page: Page) =>
  page.locator("#viewer canvas").evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 12, 240, 1);
    let code = 0;
    for (let bit = 0; bit < 10; bit++) if (data[4 * (24 * bit + 12)] > 128) code |= 1 << bit;
    let frame = 0;
    for (; code; code >>= 1) frame ^= code;
    return frame;
  });

/** Without a picture of its own, a frame must not show that of another one. */
async function expectNoPicture(page: Page, frame: number) {
  await expect(text(page, new RegExp(`^Frame ${frame} could not be decoded\\.`))).toBeVisible();
  const empty = (canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.every((value) => value === 0);
  expect(await page.locator("#viewer canvas").evaluate(empty)).toBe(true);
}

async function expectFrame(page: Page, frame: number, picture = frame) {
  await expect(page.locator("#viewer canvas")).toHaveAttribute("data-shown", String(frame));
  expect(await inPicture(page)).toBe(picture);
  const seconds = String(Math.floor(frame / 30)).padStart(2, "0");
  await expect(page.getByTestId("timecode")).toHaveText(`00:00:${seconds}:${String(frame % 30).padStart(2, "0")}`);
}

test.describe("reads real files", () => {
  const formats = [
    { name: "clean.mp4", container: "MP4", codec: /avc1\.\w{6}/ },
    { name: "clean.mov", container: "QuickTime", codec: /avc1\.\w{6}/ },
    { name: "clean.mkv", container: "Matroska", codec: /avc1\.\w{6}/ },
    { name: "clean.webm", container: "WebM", codec: /vp09\.\S+/ },
  ];
  for (const { name, container, codec } of formats)
    test(name, async ({ page }) => {
      await open(page, name);
      await expect(text(page, `The content is ${container}, as the name says.`)).toBeVisible();
      await expect(text(page, /Written by software, not by a camera: .*FFmpeg \(Lavf/)).toBeVisible();
      // Matroska and WebM round every time to a millisecond.
      await expect(text(page, /Steady: one frame every 33\.[03] ms, without a gap\./)).toBeVisible();
      await expect(page.getByRole("heading", { name: /^Findings/ })).toHaveCount(0);

      await tab(page, "Container Metadata");
      const panel = page.getByRole("tabpanel");
      await expect(panel).toContainText("640 × 360");
      await expect(panel.locator("dd").filter({ hasText: codec }).first()).toBeVisible();
      await expect(panel).toContainText(`${readFileSync(path(name)).length.toLocaleString("en-US")} bytes`);

      await tab(page, "Cryptographic Hash");
      await expect(page.getByTestId("hash")).toHaveText(sha256(name));

      for (const frame of [0, 119]) {
        await page.keyboard.press(frame ? "End" : "Home");
        await expectFrame(page, frame);
      }
      for (let frame = 118; frame > 112; frame--) {
        await page.keyboard.press("ArrowLeft");
        await expectFrame(page, frame);
      }
    });
});

test.describe("measures more than 8 bits", () => {
  for (const name of ["av1-10bit.mkv", "hevc-10bit.mov"])
    test(name, async ({ page }) => {
      await open(page, name);
      test.skip((await page.getByRole("heading", { name: /can’t decode/ }).count()) > 0, "HEVC needs a video card");
      await expect(text(page, "No sudden jump.")).toBeVisible();
      await page.keyboard.press("End");
      await expectFrame(page, 119);
      await tab(page, "Frame Telemetry");
      // The mean of the brightness plane is 105.4 in both files.
      await expect(page.getByRole("tabpanel")).toContainText(/Brightness10[456]\.\d+ of 255/);
    });
});

test.describe("steps through exact frames", () => {
  test("with the keyboard", async ({ page }) => {
    await open(page, "clean.mp4");
    await expectFrame(page, 0);
    const presses: [key: string, frame: number][] = [
      ["ArrowRight", 1],
      ["ArrowRight", 2],
      ["ArrowLeft", 1],
      ["Shift+ArrowRight", 11],
      ["Shift+ArrowLeft", 1],
      ["End", 119],
      ["ArrowRight", 119],
      ["ArrowLeft", 118],
      ["Home", 0],
      ["ArrowLeft", 0],
    ];
    for (const [key, frame] of presses) {
      await page.keyboard.press(key);
      await expectFrame(page, frame);
    }
  });

  test("with the buttons", async ({ page }) => {
    await open(page, "clean.webm");
    await button(page, "Next frame").click();
    await expectFrame(page, 1);
    await button(page, "Last frame").click();
    await expectFrame(page, 119);
    await expect(button(page, "Next frame")).toBeDisabled();
    await button(page, "Previous frame").click();
    await expectFrame(page, 118);
    await button(page, "First frame").click();
    await expectFrame(page, 0);
    await expect(button(page, "Previous frame")).toBeDisabled();
  });

  test("with the timeline", async ({ page }) => {
    await open(page, "clean.mp4");
    const slider = page.getByRole("slider");
    const { width } = (await slider.boundingBox())!;
    await slider.click({ position: { x: (width * 60.5) / 120, y: 20 } });
    await expectFrame(page, 60);
    await expect(slider).toHaveAttribute("aria-valuetext", "Frame 60, 00:00:02:00");

    const strip = page.getByTestId("strip");
    const first = Number(await strip.getAttribute("data-first"));
    const track = (await strip.boundingBox())!;
    await page.mouse.move(track.x + 8 * 25 + 4, track.y + 40);
    await page.mouse.down();
    await expectFrame(page, first + 25);
    await page.mouse.move(track.x + 8 * 40 + 4, track.y + 40, { steps: 5 });
    await page.mouse.up();
    await expectFrame(page, first + 40);

    // Dragging shows every frame on the way.
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.2, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + (box.width * 90.5) / 120, box.y + 30, { steps: 10 });
    await page.mouse.up();
    await expectFrame(page, 90);
  });

  test("plays at the right speed, stops, and turns the sound off", async ({ page }) => {
    await open(page, "clean.mp4");
    const frame = async () => Number(await page.locator("#viewer canvas").getAttribute("data-shown"));
    await page.keyboard.press("Space");
    await expect(button(page, "Pause")).toBeVisible();
    await expect.poll(frame).toBeGreaterThan(5);
    const [from, start] = [await frame(), Date.now()];
    await page.waitForTimeout(1000);
    const rate = (1000 * ((await frame()) - from)) / (Date.now() - start);
    expect(rate).toBeGreaterThan(24);
    expect(rate).toBeLessThan(36);
    await button(page, "Pause").click();
    await expect(button(page, "Play")).toBeVisible();
    const stopped = await frame();
    await page.waitForTimeout(200);
    await expectFrame(page, stopped);
    await button(page, "Turn sound off").click();
    await expect(button(page, "Turn sound on")).toBeVisible();

    await page.keyboard.press("End");
    await page.keyboard.press("Space"); // starts over
    await expect.poll(frame).toBeLessThan(30);
    await page.keyboard.press("Space");
  });
});

test("a file can be closed while it plays", async ({ page }) => {
  await open(page, "clean.mp4");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("timecode")).not.toHaveText(/00:00:0\d$/);
  await button(page, "New file").click();
  await open(page, "cut.mp4");
  await expectFrame(page, 0);
});

test.describe("findings and metadata events lead to their frame", () => {
  test.beforeEach(async ({ page }) => open(page, "cut.mp4"));

  test("from the list, the arrows and the keys", async ({ page }) => {
    await expect(text(page, "Signs of manipulation")).toBeVisible();
    // Frame 50 of this file is frame 62 of the film: 12 frames were taken out.
    await button(page, /^Manipulation Jump inside a scene 00:00:01:20/).click();
    await expectFrame(page, 50, 62);
    await expect(page.locator("#viewer li")).toHaveText("Jump inside a scene");
    await page.keyboard.press("ArrowLeft");
    await expectFrame(page, 49);
    await page.keyboard.press("ArrowDown");
    await expectFrame(page, 50, 62);
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await expectFrame(page, 50, 62);
    await page.keyboard.press("End");
    await button(page, "Previous finding").click();
    await expectFrame(page, 50, 62);
    await page.keyboard.press("Home");
    await button(page, "Next finding").click();
    await expectFrame(page, 50, 62);
  });

  test("in a trimmed file, also to frames that players hide", async ({ page }) => {
    await button(page, "New file").click();
    await open(page, "trimmed.mp4"); // holds the film from frame 30 on and starts at 40
    await button(page, /^Anomaly 10 hidden frames 00:00:00:00 – 00:00:00:09/).click();
    await expectFrame(page, 0, 30);
  });

  test("from the metadata", async ({ page }) => {
    await tab(page, "Container Metadata");
    await text(page, "4 key frames").click();
    await button(page, "Key frame 60").click();
    await expectFrame(page, 60, 72);
    const largest = button(page, /^Largest frame/);
    await largest.click();
    await expect(page.getByTestId("timecode")).toHaveText((await largest.innerText()).match(/\S+$/)![0]);
    await text(page, /^Video \(/).click();
    await expect(text(page, "Encoded_Library_Settings", true)).toBeVisible();
  });

  test("from the frame table", async ({ page }) => {
    await tab(page, "Frame Telemetry");
    await button(page, "Go to frame 7").click();
    await expectFrame(page, 7);
    await expect(page.getByRole("heading", { name: "Frame 7" })).toBeVisible();
    await page.keyboard.press("End"); // the table follows
    await expect(button(page, "Go to frame 107")).toBeInViewport();
    await page.getByLabel("Only frames with findings").check();
    await expect(page.getByTestId("frame-table").getByRole("button")).toHaveText(["50"]);
    await button(page, "Go to frame 50").click();
    await expectFrame(page, 50, 62);
  });
});

test("the arrow keys move between tabs without moving the video", async ({ page }) => {
  await open(page, "clean.mp4");
  await page.getByRole("tab", { name: "Verdict & Signals" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Container Metadata" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Container Metadata" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Cryptographic Hash" })).toBeFocused();
  await expectFrame(page, 0);
});

test("inside the inspector the other keys scroll, as they do without a finding to go to", async ({ page }) => {
  await open(page, "cut.mp4");
  await tab(page, "Container Metadata");
  const panel = page.getByRole("tabpanel");
  await button(page, /^Largest frame/).focus();
  await panel.evaluate((element) => element.scrollTo(0, 0));
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expectFrame(page, 0);
  await page.keyboard.press("ArrowRight");
  await expectFrame(page, 1);

  await page.setViewportSize({ width: 390, height: 700 });
  await button(page, "New file").click();
  await open(page, "clean.mp4");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
});

test("the hash can be copied and compared", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "clean.mp4");
  await tab(page, "Cryptographic Hash");
  await button(page, "Copy hash").click();
  await expect(button(page, "Copied")).toBeVisible();
  const hash = sha256("clean.mp4");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(hash);
  const field = page.getByLabel("Known SHA-256");
  await field.fill(hash.toUpperCase());
  await expect(text(page, "The same file, bit for bit.")).toBeVisible();
  await field.fill(sha256("clean.mov"));
  await expect(text(page, "A different file.")).toBeVisible();
  await field.fill("abc");
  await expect(text(page, "This one has 3.")).toBeVisible();
});

test("the shortcuts are listed", async ({ page }) => {
  await open(page, "clean.mp4");
  await button(page, "Keyboard shortcuts").click();
  await expect(text(page, "Ten frames back or forward")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(text(page, "Ten frames back or forward")).toBeHidden();
});

test("the export holds every value, and two runs give the same ones", async ({ page }) => {
  const save = async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), button(page, "Export JSON").click()]);
    expect(download.suggestedFilename()).toBe("cut.mp4.audit.json");
    return JSON.parse(readFileSync(await download.path(), "utf8"));
  };
  await open(page, "cut.mp4");
  const first = await save();
  expect(first.file).toMatchObject({ name: "cut.mp4", sha256: sha256("cut.mp4"), container: "MP4" });
  expect(first.frames).toEqual({ count: 108, measured: 108 });
  for (const column of Object.values<unknown[]>(first.perFrame)) expect(column).toHaveLength(108);
  expect(first.perFrame.change[0]).toBeNull();
  const jump = first.checks.find((check: { id: string }) => check.id === "jumps").findings[0];
  expect(jump.from).toMatchObject({ frame: 50, timecode: "00:00:01:20" });
  expect(jump.from.seconds).toBeCloseTo(50 / 30, 6);
  expect(first.metadata[0]["@type"]).toBe("General");

  await button(page, "New file").click();
  await open(page, "cut.mp4");
  const second = await save();
  expect({ ...second, created: "" }).toEqual({ ...first, created: "" });
});

test("the printed page is the report, without the app around it", async ({ page }) => {
  await open(page, "cut.mp4");
  await page.evaluate(() => Object.assign(window, { print: () => document.body.setAttribute("data-printed", "yes") }));
  await button(page, "Print report").click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("banner")).toBeHidden();
  const report = page.getByRole("article");
  await expect(report).toBeVisible();
  await expect(report).toContainText(sha256("cut.mp4"));
  await expect(report).toContainText("Jump inside a scene (manipulation)");
  await expect(report).toContainText("00:00:01:20");
});

test("shows real progress, and cancelling leads back to an empty page", async ({ page }) => {
  await open(page, "large.mp4", false);
  const steps = page.getByRole("list", { name: "Progress" });
  await expect(steps).toContainText(/\d+ of 600, [\d.]+ s left/);
  await expect(steps.locator("li", { hasText: "SHA-256" })).toHaveAttribute("data-status", "done");
  await expect(text(page, "No manipulation found")).toHaveCount(0);
  await button(page, "Cancel").click();
  await expect(page.getByRole("heading", { name: "Drop a video here" })).toBeVisible();
  await open(page, "clean.mp4");
  await expectFrame(page, 0);
});

test("a dropped file opens, also in place of another one", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const drop = async (name: string) => {
    const content = readFileSync(path(name)).toString("base64");
    const transfer = await page.evaluateHandle(
      ([data, fileName]) => {
        const result = new DataTransfer();
        result.items.add(new File([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], fileName));
        return result;
      },
      [content, name],
    );
    await page.dispatchEvent("body", "dragenter", { dataTransfer: transfer });
    await expect(page.getByText("Drop to inspect this video")).toBeVisible();
    await page.dispatchEvent("[data-testid=drop-overlay]", "drop", { dataTransfer: transfer });
    await expect(page.getByText("Drop to inspect this video")).toHaveCount(0);
    await expect(page.getByRole("banner")).toContainText(name);
    await expect(page.getByRole("status").first()).toContainText("Audit finished", { timeout: 20_000 });
  };
  await drop("clean.mp4");
  await tab(page, "Cryptographic Hash");
  await button(page, "Copy hash").click();
  await expect(button(page, "Copied")).toBeVisible();
  await drop("clean.webm");
  await expect(button(page, "Copy hash")).toBeVisible(); // this one hasn't been copied
  await tab(page, "Verdict & Signals");
  await expect(text(page, "The content is WebM, as the name says.")).toBeVisible();
});

test.describe("explains what it can't do", () => {
  const errors = [
    ["empty.mp4", "This file is empty", "File type"],
    ["picture.mp4", "This isn’t an MP4, MOV, WebM or MKV file", "File type"],
    ["broken.mp4", "The file is damaged", "Frame index"],
    ["sound.mp4", "There is no video in this file", "Frame index"],
  ];
  for (const [name, title, step] of errors)
    test(name, async ({ page }) => {
      await open(page, name, false);
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(button(page, "Export JSON")).toBeDisabled();
      const steps = page.getByRole("list", { name: "Progress" }).getByRole("listitem");
      await expect(steps.filter({ has: page.getByLabel("Not available") })).toHaveText([new RegExp(step), /Face pulse/]);
      await expect(page.getByLabel("Running")).toHaveCount(0);
      await expect(text(page, "Not checked yet.")).toHaveCount(0);
      await button(page, "Try again").click();
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await open(page, "clean.mp4");
      await expectFrame(page, 0);
    });

  test("a codec the browser can't decode", async ({ page }) => {
    await open(page, "prores.mov");
    await expect(page.getByRole("heading", { name: "This browser can’t decode ProRes (apch)" })).toBeVisible();
    await expect(text(page, "No manipulation found")).toHaveCount(0);
    await expect(page.getByRole("img", { name: "Not judged" })).toHaveCount(6); // five checks and the face
    await expect(button(page, "Play")).toBeDisabled();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("timecode")).toHaveText("00:00:00:01");
    await tab(page, "Frame Telemetry");
    await expect(text(page, "30").first()).toBeAttached();
    await tab(page, "Cryptographic Hash");
    await expect(page.getByTestId("hash")).toHaveText(sha256("prores.mov"));
  });

  test("frames that hold no picture", async ({ page }) => {
    await open(page, "invisible.webm"); // of 60 frames, 20 to 22 and the last 5 are invisible
    await expect(text(page, "No picture came out of the last 5 frames.")).toBeVisible();
    await expect(text(page, "No manipulation found")).toHaveCount(0);
    await tab(page, "Container Metadata");
    await expect(page.getByRole("tabpanel")).toContainText("3 frames, not counted here");
    await tab(page, "Frame Telemetry");
    await button(page, "Go to frame 20").click();
    await expect(page.locator("#viewer canvas")).toHaveAttribute("data-shown", "20");
    expect(await inPicture(page)).toBe(23);
    // Nor may 0 pass for a measured value.
    const values = page.getByRole("region", { name: "Timeline" }).getByRole("definition");
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    await expectNoPicture(page, 56);
    await page.keyboard.press("End"); // changes nothing
    await expectNoPicture(page, 56);
    await expect(values).toHaveText(["56", / B$/, "–", "–", "–"]);
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#viewer canvas")).toHaveAttribute("data-shown", "51");
    expect(await inPicture(page)).toBe(54);
    await expect(text(page, /could not be decoded/)).toHaveCount(0);
    await expect(values).toHaveText(["51", / B$/, /^\d/, /^\d/, /^\d/]);
  });

  test("a damaged place behind a frame without a picture", async ({ page }) => {
    await open(page, "damaged.webm"); // frame 39 has no picture, frame 40 is damaged
    await expect(text(page, /^Decoding stopped after 39 frames: /)).toBeVisible();
  });

  test("a damaged place", async ({ page }) => {
    // Frame 70 is damaged. 69, 71 and those from 73 on build on it, up to the next key frame at 90.
    await open(page, "damaged.mp4");
    await expect(text(page, /^Decoding stopped after 69 frames: /)).toBeVisible();
    await expect(text(page, / Only the first 69 frames were checked\.$/)).toHaveCount(4);
    await tab(page, "Frame Telemetry");
    for (let i = 0; i < 7; i++) await page.keyboard.press("Shift+ArrowRight");
    await expectNoPicture(page, 70);
    await expect(page.getByRole("region", { name: "Timeline" }).getByRole("definition").nth(2)).toHaveText("–");
    // Frame 80 is left while it is being decoded. Its error must not stick to frame 90.
    await page.evaluate(async () => {
      for (let i = 0; i < 2; i++) {
        dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true }));
        await new Promise((resolve) => setTimeout(resolve));
      }
    });
    await expectFrame(page, 90);
    await page.keyboard.press("Shift+ArrowLeft");
    await expectNoPicture(page, 80);
    await page.keyboard.press("End");
    await expectFrame(page, 119);
    await page.keyboard.press("Shift+ArrowLeft"); // back, but not as far as the damage
    await expectFrame(page, 109);
    await expect(text(page, /could not be decoded/)).toHaveCount(0);
    // The decoder works ahead, which must not cost any of the intact frames before the damage.
    await page.keyboard.press("Home");
    for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
    for (let frame = 60; frame <= 68; frame++) {
      await expectFrame(page, frame);
      await page.keyboard.press("ArrowRight");
    }
    await expectNoPicture(page, 69);
    await button(page, "Go to frame 72").click();
    await expectFrame(page, 72);
    for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Space");
    const [blamed] = (await text(page, /could not be decoded/).innerText()).match(/\d+/)!;
    expect(Number(blamed)).toBeGreaterThan(68);
    await expect(button(page, /^Play/)).toBeVisible();
  });

  test("a name that doesn't fit the content", async ({ page }) => {
    await open(page, "webm.mp4");
    await expect(text(page, "The name says MP4, but the content is WebM.")).toBeVisible();
    await expect(text(page, "Anomalies found")).toBeVisible();
  });
});

test.describe("the face check", () => {
  test("shows the verdict of the connected service", async ({ page }) => {
    await page.goto(CONNECTED);
    await expect(text(page, "Service connected")).toBeVisible();
    await open(page, "face.mp4");
    await expect(text(page, "Likely a real person")).toBeVisible({ timeout: 30_000 });
    await expect(text(page, /\d+ of 100/)).toBeVisible();
    await expect(text(page, "The score is not a probability.")).toBeVisible();
    await expect(page.getByRole("cell", { name: "Regions pulse in step" })).toBeVisible();
  });

  test("gives no verdict without a service", async ({ page }) => {
    await page.goto("/");
    await expect(text(page, "Service not connected")).toBeVisible();
    await open(page, "face.mp4");
    await expect(text(page, "This check needs the face-pulse service, which isn't connected.")).toBeVisible();
    await expect(text(page, /Likely a/)).toHaveCount(0);
    await button(page, "Try again").click();
    await expect(text(page, "Nothing runs at its address.")).toBeVisible();
  });

  test("can't tell without a face, and says why once", async ({ page }) => {
    await page.goto(CONNECTED);
    await open(page, "clean.mp4");
    await expect(text(page, "Can't tell")).toBeVisible({ timeout: 30_000 });
    await expect(text(page, /No face was found/)).toHaveCount(1);
  });

  test("a file over the service's limit is never sent", async ({ page }, info) => {
    const clip = readFileSync(path("clean.mp4"));
    const size = 501 * 1024 * 1024;
    const padding = Buffer.alloc(8);
    padding.writeUInt32BE(size - clip.length);
    padding.write("free", 4);
    const big = info.outputPath("big.mp4");
    writeFileSync(big, Buffer.concat([clip, padding]));
    truncateSync(big, size);
    try {
      let sent = 0;
      page.on("request", (request) => (sent += Number(request.method() === "POST")));
      await page.goto(CONNECTED);
      await page.setInputFiles("input[type=file]", big);
      await expect(text(page, /takes files up to 500 MB/)).toBeVisible();
      await expect(button(page, "Try again")).toHaveCount(0);
      expect(sent).toBe(0);
      await expect(page.getByRole("status").first()).toContainText("Audit finished", { timeout: 20_000 });
    } finally {
      rmSync(big);
    }
  });

  test("other websites can't use the service through a visitor", async ({ request }) => {
    const answer = await request.post(`${CONNECTED}/api/face`, { data: "x", headers: { origin: "https://example.com" } });
    expect(answer.status()).toBe(403);
  });
});
