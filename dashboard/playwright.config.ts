import { defineConfig } from "@playwright/test";

const SERVICE = "http://127.0.0.1:8210";
/** The copy that has the face-pulse service. The other tests don't wait for it. */
export const CONNECTED = "http://localhost:3210";
const OFFLINE = "http://localhost:3211";
/** The version for GitHub Pages, in the folder it has there. */
const ONLINE = "http://localhost:3212/telltale-heart/";

/** Runs against both builds: `npm run build:online`, then `npm run build`. */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  fullyParallel: true,
  workers: 4,
  use: {
    channel: "chrome", // Playwright's own Chromium can't decode H.264
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "app", testMatch: /(audit|pages)\.spec/, use: { baseURL: OFFLINE } },
    { name: "online", testMatch: /(online|pages)\.spec/, use: { baseURL: ONLINE } },
  ],
  webServer: [
    { command: "npm start -- -p 3210", url: CONNECTED, env: { FORENSICS_API_URL: SERVICE } },
    { command: "npm start -- -p 3211", url: OFFLINE, env: { FORENSICS_API_URL: "http://127.0.0.1:9" } },
    { command: "node --env-file=online.env tests/e2e/github-pages.mjs 3212", url: ONLINE },
    { command: "uv run --no-sync telltale-heart serve --no-browser --port 8210", cwd: "..", url: `${SERVICE}/api/health` },
  ],
});
