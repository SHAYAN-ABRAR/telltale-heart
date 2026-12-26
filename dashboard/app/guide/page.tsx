import type { Metadata } from "next";
import { Shortcuts } from "@/components/viewer";
import { LevelIcon, LEVELS, OutLink } from "@/components/ui";
import { CHECKS } from "@/lib/checks";
import { INSTALL, ONLINE, publicFile } from "@/lib/site";
import type { Level } from "@/lib/types";

export const metadata: Metadata = { title: "Guide" };

const MEANINGS: Record<Level, string> = {
  flag: "The picture itself shows an edit: frames are missing, or footage appears twice.",
  anomaly: "The file isn’t as a camera leaves it. Editing does that, but so do messengers and converters.",
  notice: "Worth knowing, but common in untouched files. A change of scene is one.",
  verified: "Measured, and within its limit.",
  skipped: "Nothing could be said, for example because too little moves. The result tells you why.",
};

const PARTS = [
  { id: "results", title: "What the results mean" },
  { id: "trust", title: "Before you trust a result" },
  { id: "checks", title: "The ten checks" },
  { id: "face", title: "The face check" },
  { id: "keys", title: "Keys" },
  { id: "privacy", title: "What happens to your video" },
];

export default function Guide() {
  return (
    <main className="mx-auto grid w-full max-w-[1100px] gap-x-16 p-5 pb-24 md:p-10 lg:grid-cols-[180px_minmax(0,1fr)]">
      <h1 className="text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] lg:col-span-2">Guide</h1>
      <nav aria-label="On this page" className="mt-10 max-lg:hidden">
        <ul className="sticky top-10 space-y-1">
          {PARTS.map(({ id, title }) => (
            <li key={id}>
              <a href={`#${id}`} className="block py-1 text-soft hover:text-ink">
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-10 max-w-[72ch] space-y-14 text-[15px] leading-6">
        <Part id="results">
          <dl className="divide-y divide-line rounded-xl border border-line bg-panel">
            {(Object.keys(LEVELS) as Level[]).map((level) => (
              <div key={level} className="grid gap-x-6 px-5 py-3.5 sm:grid-cols-[136px_1fr]">
                <dt className="flex items-center gap-2.5 font-medium">
                  <LevelIcon level={level} size={18} /> {LEVELS[level].label}
                </dt>
                <dd className="text-soft">{MEANINGS[level]}</dd>
              </div>
            ))}
          </dl>
          <p>
            The most serious result decides the headline. The ten bars beside it stand for the ten checks, in the order
            of the list below. The more serious a result, the higher its bar, so a video without findings gives a flat
            line.
          </p>
        </Part>

        <Part id="trust">
          <ul className="list-disc space-y-3 pl-5 marker:text-faint">
            <li>
              <strong className="font-medium">Results are hints, not proof.</strong> A careful edit can pass every
              check, and an honest video can fail one. Don’t accuse anyone with a result alone.
            </li>
            <li>
              <strong className="font-medium">Look for the original file.</strong> WhatsApp, YouTube and other platforms
              encode a video again. That wipes many traces and leaves anomalies of its own.
            </li>
            <li>
              <strong className="font-medium">Look at the frames yourself.</strong> A click on a finding leads to its
              exact frame. Compare it with the one before.
            </li>
            <li>
              <strong className="font-medium">Keep the hash.</strong> The SHA-256 proves later that a report is about
              this very file.
            </li>
          </ul>
        </Part>

        <Part id="checks">
          <dl className="divide-y divide-line border-y border-line">
            {CHECKS.map(({ id, title, about }) => (
              <div key={id} className="grid gap-x-6 py-3.5 sm:grid-cols-[156px_1fr]">
                <dt className="font-medium">{title}</dt>
                <dd className="text-soft">{about}</dd>
              </div>
            ))}
          </dl>
        </Part>

        <Part id="face">
          <p>
            With every heartbeat, blood colours the skin a little, far too little to see. The face check measures it on
            several parts of a face. On a real person they pulse together. On a swapped or generated face they usually
            don’t.
          </p>
          <p>
            It needs a clear, well-lit face for several seconds, and heavy compression can hide the pulse. Then it says
            that it can’t tell. A good face swap can also carry over the pulse of the video it was made from.
          </p>
          {ONLINE ? (
            <p>
              This online version can’t do that, because the measuring is done by a Python program. You can{" "}
              <OutLink href={INSTALL}>run it on your own computer</OutLink>. Without it, no result says whether a face is
              real.
            </p>
          ) : (
            <>
              <p>
                The Python service of this project does the measuring. Start it in the main folder, and the mark at the
                bottom of the menu turns green:
              </p>
              <pre className="figures overflow-x-auto rounded-lg border border-line bg-panel px-4 py-3 text-[13px]">uv run telltale-heart serve</pre>
            </>
          )}
        </Part>

        <Part id="keys">
          <div className="text-[13px]">
            <Shortcuts />
          </div>
        </Part>

        <Part id="privacy">
          <p>
            Your browser reads the video straight from your disk and measures it itself. The video isn’t uploaded or
            stored anywhere.
            {!ONLINE && " Only the face check hands it on, to the service you run yourself, which doesn’t keep it."}
          </p>
          {ONLINE ? (
            <p>
              GitHub hosts this page and{" "}
              <OutLink href="https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection">
                stores the IP address
              </OutLink>{" "}
              of every visitor for security. The address of a result contains the hash of the video, so GitHub can see
              that too when you load one.
            </p>
          ) : (
            <p>
              To find the face, that service uses MediaPipe, which sends Google{" "}
              <OutLink href="https://developers.google.com/edge/mediapipe/solutions/privacy">statistics about its use</OutLink>,
              but no images.
            </p>
          )}
          <p>
            Results stay in this browser, with a few small pictures from the video, until you remove them from the list.
            Nobody else gets them.
          </p>
        </Part>

        <p className="border-t border-line pt-6 text-soft">
          This page contains <OutLink href={publicFile("licences.txt")}>software and fonts by others</OutLink>.
        </p>
      </div>
    </main>
  );
}

function Part({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-10 space-y-4 max-md:scroll-mt-20">
      <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">
        {PARTS.find((part) => part.id === id)!.title}
      </h2>
      {children}
    </section>
  );
}
