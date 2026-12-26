/** What the browser tests share: how to open files, and how to read what is on the page. */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { CLIPS } from "./setup";

/** Every test also fails if the page leaves an error unhandled. */
export const test = base.extend({
  page: async ({ page }, run) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await run(page);
    expect(errors).toEqual([]);
  },
});

export const path = (name: string) => join(CLIPS, name);
export const sha256 = (name: string) => createHash("sha256").update(readFileSync(path(name))).digest("hex");
export const tab = (page: Page, name: string) => page.getByRole("tab", { name }).click();
export const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
/** Text in the app itself. The sheet for the printer repeats much of it, out of sight. */
export const text = (page: Page, content: string | RegExp, exact = false) => page.getByRole("main").getByText(content, { exact });

export const finished = (page: Page) => expect(page.getByRole("status").first()).toContainText("Audit finished", { timeout: 20_000 });

export async function open(page: Page, name: string, wait = true) {
  if (page.url() === "about:blank") await page.goto("./");
  const dialog = page.waitForEvent("filechooser");
  await button(page, /^(Choose|Check) a.* video$/).click();
  await (await dialog).setFiles(path(name));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  if (wait) await finished(page);
}

export const overview = async (page: Page) => {
  await page.getByRole("link", { name: "Videos", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Was this video edited?");
};
/** What the checks of the file came to. The hidden message for screen readers repeats it. */
export const headline = (page: Page) => page.getByRole("region", { name: "File integrity" }).locator("p").first();
/** The rows of the list, which has one for every video that was checked. */
export const rows = (page: Page) => page.getByRole("region", { name: "Your videos" }).getByRole("listitem");

/**
 * Reads the frame number out of a picture itself, on the stage or in one of the small copies. It is
 * drawn at the same size in every video, so a copy has to be as wide as its video again: 640 pixels.
 */
export const numberIn = (picture: Locator) =>
  picture.evaluate((element: HTMLCanvasElement | HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = element instanceof HTMLCanvasElement ? element.width : 640;
    canvas.height = (canvas.width * 9) / 16;
    const context = canvas.getContext("2d")!;
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 12, 240, 1);
    let code = 0;
    for (let bit = 0; bit < 10; bit++) if (data[4 * (24 * bit + 12)] > 128) code |= 1 << bit;
    let frame = 0;
    for (; code; code >>= 1) frame ^= code;
    return frame;
  });
export const inPicture = (page: Page) => numberIn(page.locator("#viewer canvas"));

/** Without a picture of its own, a frame must not show that of another one. */
export async function expectNoPicture(page: Page, frame: number) {
  await expect(text(page, new RegExp(`^Frame ${frame} could not be decoded\\.`))).toBeVisible();
  const empty = (canvas: HTMLCanvasElement) =>
    canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.every((value) => value === 0);
  expect(await page.locator("#viewer canvas").evaluate(empty)).toBe(true);
}

export async function expectFrame(page: Page, frame: number, picture = frame) {
  await expect(page.locator("#viewer canvas")).toHaveAttribute("data-shown", String(frame));
  expect(await inPicture(page)).toBe(picture);
  const seconds = String(Math.floor(frame / 30)).padStart(2, "0");
  await expect(page.getByTestId("timecode")).toHaveText(`00:00:${seconds}:${String(frame % 30).padStart(2, "0")}`);
}
