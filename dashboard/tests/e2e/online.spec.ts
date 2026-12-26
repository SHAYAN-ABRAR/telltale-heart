import { expect } from "@playwright/test";
import { button, finished, headline, open, overview, rows, tab, test, text } from "./app";

/** The version on GitHub Pages: plain files below the name of the repository, without a server. */

test("everything it needs lies in its own folder, and nothing is missing", async ({ page, baseURL }) => {
  const elsewhere: string[] = [];
  const missing: string[] = [];
  page.on("request", (request) => {
    if (/^http/.test(request.url()) && !request.url().startsWith(baseURL!)) elsewhere.push(request.url());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) missing.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("./");
  const pictures = page.getByRole("main").locator("img");
  await expect(pictures).toHaveCount(11); // eight around the cut and one for each example
  const widths = () => pictures.evaluateAll((all) => all.map((picture) => (picture as HTMLImageElement).naturalWidth));
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(0);

  await button(page, /A rocket launch with a cut/).click();
  await finished(page);
  await expect(headline(page)).toHaveText("Signs of manipulation");
  await tab(page, "Container Metadata");
  await expect(page.getByRole("tabpanel")).toContainText("1024 × 576");
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Guide");
  await expect(page.getByRole("link", { name: "Guide" })).toHaveAttribute("aria-current", "page");
  await overview(page);
  await expect(page.getByRole("link", { name: "Open video: launch.mp4" })).toBeVisible(); // the page was never loaded again
  expect(elsewhere).toEqual([]);
  expect(missing).toEqual([]);
});

test("the page can't send anything to another server", async ({ page }) => {
  await page.goto("./");
  const refused = () => fetch("https://example.com/", { mode: "no-cors" }).then(() => false, () => true);
  expect(await page.evaluate(refused)).toBe(true);
  await expect(page.locator("head meta[http-equiv=Content-Security-Policy]")).toHaveAttribute("content", /connect-src 'self'/);
});

test("says that it doesn't check faces, and never offers to", async ({ page }) => {
  await page.goto("./");
  await expect(text(page, "Faces aren’t checked for deepfakes in this online version.")).toBeVisible();
  await expect(button(page, /^Face check/)).toHaveCount(0);

  await open(page, "face.mp4");
  const face = page.getByRole("region", { name: "Face authenticity" });
  await expect(face).toContainText("Not assessed");
  await expect(face).toContainText("so this result can’t rule out a deepfake");
  await expect(face.getByRole("link")).toHaveAttribute("href", /^https:\/\/github\.com\/SHAYAN-ABRAR\/telltale-heart/);
  await expect(face.getByRole("link")).toHaveAttribute("target", "_blank"); // leaving would end a running check
  await expect(face.getByRole("button")).toHaveCount(0);

  await overview(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).not.toContainText("Not assessed");
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(text(page, "This online version can’t do that")).toBeVisible();
  await expect(text(page, "uv run telltale-heart serve")).toHaveCount(0);
  await expect(text(page, /GitHub .* IP address/)).toBeVisible();
});

test("a browser that decodes no video at all, like Firefox on Android, names some that do", async ({ page }) => {
  await page.addInitScript("delete window.VideoDecoder");
  await page.route(/turbopack-worker/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `delete self.VideoDecoder;${await response.text()}` });
  });
  await open(page, "clean.mp4");
  await expect(page.getByRole("heading", { name: "This browser can’t decode video", exact: true })).toBeVisible();
  await expect(text(page, /use a current version of Chrome, Edge or Safari, or Firefox on a computer/)).toBeVisible();
  await expect(text(page, "This browser can’t decode video, so the pixels were not measured.")).toBeVisible();
  await expect(text(page, /H\.264/)).toHaveCount(0); // no other codec would help
  await expect(headline(page)).not.toHaveText("No manipulation found");
});

test("an unknown address says so and leads back", async ({ page }) => {
  expect((await page.goto("./nothing-here"))!.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("There is no page at this address");
  await page.getByRole("link", { name: "Go to the start page" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Was this video edited?");
});
