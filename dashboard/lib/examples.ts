/** Videos to try the app with, for people who have none at hand. The README says where they come from. */

import { publicFile } from "./site";

export const EXAMPLES = [
  {
    name: "launch.mp4",
    title: "A rocket launch with a cut",
    about: "4 seconds were taken out, so the rocket leaps from one frame to the next.",
  },
  {
    name: "liftoff.mp4",
    title: "A liftoff with a repeat",
    about: "2 seconds were covered with a copy of what was shown shortly before.",
  },
  {
    name: "hurricane.mp4",
    title: "A hurricane, left as it was",
    about: "Nothing was edited. Only the encoder left its name, which counts as an anomaly.",
  },
];

/** The frames around the cut in `launch.mp4`: four before it and four after it. */
export const CUT = { frames: [146, 147, 148, 149, 150, 151, 152, 153], seconds: 4 };

export async function loadExample(name: string): Promise<File> {
  const response = await fetch(publicFile(`examples/${name}`));
  if (!response.ok) throw new Error(`The example could not be loaded (status ${response.status}).`);
  const lastModified = Date.parse(response.headers.get("last-modified") ?? "") || Date.now();
  return new File([await response.blob()], name, { type: "video/mp4", lastModified });
}
