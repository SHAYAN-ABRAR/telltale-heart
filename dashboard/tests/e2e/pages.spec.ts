import { expect, type Page } from "@playwright/test";
import { button, expectFrame, finished, headline, numberIn, open, overview, path, rows, sha256, test, text } from "./app";

const title = (page: Page) => page.getByRole("heading", { level: 1 });
/** The version for GitHub Pages has a slash at the end of every path. */
const address = (name: string) => new RegExp(`/video/?\\?id=${sha256(name)}$`);

test.describe("the list of videos", () => {
  test("takes the place of the introduction", async ({ page }) => {
    const introduction = button(page, /4 seconds are missing here/);
    await page.goto("./");
    await expect(introduction).toBeVisible();
    await open(page, "clean.mp4");
    await overview(page);
    await expect(rows(page)).toBeInViewport({ ratio: 1 });
    await expect(introduction).toHaveCount(0);
    await button(page, "Remove clean.mp4").click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(introduction).toBeVisible();
  });

  test("keeps a result, which opens again without the video", async ({ page }) => {
    await open(page, "cut.mp4");
    await overview(page);
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Signs of manipulation");
    await expect(rows(page).getByRole("img", { name: "1 manipulation, 1 anomaly, 1 note, 6 passed, 1 not judged" })).toBeVisible();
    await page.getByRole("link", { name: "cut.mp4", exact: true }).click();

    await expect(title(page)).toHaveText("cut.mp4");
    await expect(headline(page)).toHaveText("Signs of manipulation");
    await expect(button(page, "Play")).toBeDisabled();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("timecode")).toHaveText("00:00:01:20");
    await expect(text(page, /^A saved result keeps only a few small pictures\. The nearest one is frame 50\.$/)).toBeVisible();
    expect(await numberIn(page.locator("#viewer img"))).toBe(62);

    const dialog = page.waitForEvent("filechooser");
    await button(page, "Open the video again").click();
    await (await dialog).setFiles(path("cut.mp4"));
    await finished(page);
    await expect(button(page, "Play")).toBeEnabled();
    await expectFrame(page, 0);
    await overview(page);
    await expect(rows(page)).toHaveCount(1); // it is the same file
  });

  test("can be filtered and emptied", async ({ page }) => {
    await open(page, "clean.mp4");
    await open(page, "cut.mp4");
    await overview(page);
    const names = () => rows(page).getByRole("heading").allInnerTexts();
    expect(await names()).toEqual(["cut.mp4", "clean.mp4"]); // the newest comes first
    await button(page, /^With anomalies/).click();
    expect(await names()).toEqual(["clean.mp4"]);

    await button(page, "Remove clean.mp4").click();
    const dialog = page.getByRole("dialog", { name: "Remove the result of clean.mp4?" });
    await dialog.getByRole("button", { name: "Keep" }).click();
    await expect(dialog).toBeHidden();
    expect(await names()).toEqual(["clean.mp4"]);
    await button(page, "Remove clean.mp4").click();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(rows(page)).toHaveCount(1); // the filter has nothing left to show, so all others are
    expect(await names()).toEqual(["cut.mp4"]);

    await button(page, "Clear list").click();
    await page.getByRole("dialog", { name: "Remove the result of cut.mp4?" }).getByRole("button", { name: "Remove" }).click();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Open video/ })).toHaveCount(0);
    await page.goBack(); // to the result, which is gone
    await expect(title(page)).toHaveText("This result isn’t stored here");
    await page.reload();
    await expect(title(page)).toHaveText("This result isn’t stored here");
  });

  test("says so if the browser stores nothing, and the rest works", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { get: () => { throw new DOMException("Storage is blocked.", "SecurityError"); } });
    });
    await open(page, "cut.mp4");
    await expect(headline(page)).toHaveText("Signs of manipulation");
    await overview(page);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("doesn’t let the page store results");
    await expect(rows(page)).toHaveCount(0);
  });
});

test.describe("several videos", () => {
  test("can be switched between, and still play", async ({ page }) => {
    await open(page, "cut.mp4");
    await open(page, "clean.mp4");
    for (const [name, last] of [["cut.mp4", 107], ["clean.mp4", 119]] as const) {
      await overview(page);
      await rows(page).getByRole("link", { name }).click();
      await expect(title(page)).toHaveText(name);
      await expect(button(page, "Play")).toBeEnabled();
      await page.keyboard.press("End");
      await expectFrame(page, last, name === "cut.mp4" ? 119 : last);
    }
  });

  test("a check goes on while someone looks at another result", async ({ page }) => {
    await open(page, "cut.mp4");
    await open(page, "large.mp4", false);
    await overview(page);
    await rows(page).getByRole("link", { name: "cut.mp4" }).click();
    await expect(headline(page)).toHaveText("Signs of manipulation");
    await button(page, `Go to frame 50`).click();
    await expectFrame(page, 50, 62);
    const checked = page.getByRole("link", { name: "Open video: large.mp4" });
    await expect(checked).not.toHaveAttribute("aria-current");
    await expect(checked.getByRole("progressbar")).toBeVisible();

    await overview(page);
    await button(page, "Clear list").click(); // it isn't in the list yet
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(rows(page)).toHaveCount(0);
    await expect(rows(page).getByRole("link", { name: "large.mp4" })).toBeVisible({ timeout: 20_000 });
    await checked.click();
    await expect(title(page)).toHaveText("large.mp4");
    await expect(checked).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await page.goBack();
    await expect(title(page)).toHaveText("This result isn’t stored here");
  });

  test("another video doesn't stop a check without asking", async ({ page }) => {
    await open(page, "large.mp4", false);
    const choose = () => page.setInputFiles("input[type=file]", path("clean.mp4"));
    const dialog = page.getByRole("dialog", { name: "Stop checking large.mp4?" });
    await choose();
    await dialog.getByRole("button", { name: "Keep checking" }).click();
    await expect(dialog).toBeHidden();
    await expect(title(page)).toHaveText("large.mp4");
    await expect(button(page, "Cancel")).toBeVisible();
    await choose();
    await dialog.getByRole("button", { name: "Stop and open" }).click();
    await expect(title(page)).toHaveText("clean.mp4");
    await finished(page);
    await choose(); // nothing runs any more
    await expect(dialog).toBeHidden();
    await finished(page);
    await overview(page);
    await expect(rows(page)).toHaveCount(1);
  });
});

test.describe("the address", () => {
  test("leads to the result, also after a reload", async ({ page }) => {
    await open(page, "cut.mp4");
    await expect(page).toHaveURL(address("cut.mp4"));
    await expect(page).toHaveTitle("cut.mp4 | Telltale Heart");
    await page.reload();
    await expect(title(page)).toHaveText("cut.mp4");
    await open(page, "clean.mp4");
    await expect(page).toHaveURL(address("clean.mp4"));
    await page.goBack();
    await expect(title(page)).toHaveText("cut.mp4");
    await expect(headline(page)).toHaveText("Signs of manipulation");
    await page.goForward();
    await expect(title(page)).toHaveText("clean.mp4");
    await expect(headline(page)).toHaveText("Anomalies found");
  });

  test("of nothing offers to choose a video", async ({ page }) => {
    await page.goto("./video");
    await expect(title(page)).toHaveText("No video is open");
    await page.goto("./video?id=unknown");
    await expect(title(page)).toHaveText("This result isn’t stored here");
    await open(page, "clean.mp4");
    await expectFrame(page, 0);
  });
});

test.describe("the examples show what they promise", () => {
  const examples = [
    { card: "A rocket launch with a cut", name: "launch.mp4", result: "Signs of manipulation", at: 150, edits: [/Jump inside a scene 00:00:05:00 /] },
    {
      card: "A liftoff with a repeat",
      name: "liftoff.mp4",
      result: "Signs of manipulation",
      at: 240,
      edits: [
        /Jump inside a scene 00:00:08:00 /,
        /60 frames shown before 00:00:08:00 – 00:00:09:29 The same pictures as in frames 120 to 179\./,
        /Jump inside a scene 00:00:10:00 /,
      ],
    },
    { card: "A hurricane, left as it was", name: "hurricane.mp4", result: "Anomalies found", at: 0, edits: [] },
  ];
  for (const { card, name, result, at, edits } of examples)
    test(name, async ({ page }) => {
      await page.goto("./");
      await button(page, new RegExp(card)).click();
      await expect(title(page)).toHaveText(name);
      await finished(page);
      await expect(headline(page)).toHaveText(result);
      const found = button(page, /^Manipulation /);
      await expect(found).toHaveCount(edits.length);
      for (const [i, edit] of edits.entries()) await expect(found.nth(i)).toHaveAccessibleName(edit);
      if (edits.length) await found.first().click();
      await expect(page.locator("#viewer canvas")).toHaveAttribute("data-shown", String(at));
      await overview(page);
      await expect(rows(page)).toContainText(result);
    });

  test("the picture at the top leads to the first one", async ({ page }) => {
    await page.goto("./");
    await button(page, /4 seconds are missing here/).click();
    await expect(title(page)).toHaveText("launch.mp4");
  });
});

test("the pictures of a finding show its own frames and lead to them", async ({ page }) => {
  await open(page, "cut.mp4");
  // Frame 50 of this file is frame 62 of the film: 12 frames were taken out.
  for (const [frame, picture] of [[49, 49], [50, 62]]) {
    const shot = button(page, `Go to frame ${frame}`);
    await expect.poll(() => numberIn(shot.getByRole("presentation"))).toBe(picture);
    await shot.click();
    await expectFrame(page, frame, picture);
  }
});

test("a click beside a mark on the timeline leads to its frame", async ({ page }) => {
  await open(page, "cut.mp4");
  const slider = page.getByRole("slider");
  const { width } = (await slider.boundingBox())!;
  const mark = (width * 50) / 108;
  await slider.click({ position: { x: mark - 6, y: 26 } });
  await expectFrame(page, 50, 62);
  await slider.click({ position: { x: mark - 6, y: 60 } }); // on the pictures below, the place itself counts
  await expectFrame(page, 49);
});

test("the guide explains every check", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(title(page)).toHaveText("Guide");
  await expect(page.getByRole("region", { name: "The ten checks" }).getByRole("term")).toHaveCount(10);
});
