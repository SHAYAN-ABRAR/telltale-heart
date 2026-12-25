import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const CLIPS = join(__dirname, ".clips");

/** Makes the test videos once, and again whenever the script that makes them has changed. */
export default function setup() {
  const script = join(__dirname, "clips.py");
  const last = join(CLIPS, "sound.mp4");
  if (existsSync(last) && statSync(last).mtimeMs > statSync(script).mtimeMs) return;
  execFileSync("uv", ["run", "--no-sync", "python", script, CLIPS], { cwd: join(__dirname, "../../.."), stdio: "inherit" });
}
