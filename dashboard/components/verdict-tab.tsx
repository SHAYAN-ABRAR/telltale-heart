import { ChevronDown, RotateCw } from "lucide-react";
import { CHECKS, measurement } from "@/lib/checks";
import { shotsOf } from "@/lib/filmstrip";
import { count, duration } from "@/lib/format";
import type { Picture } from "@/lib/protocol";
import { INSTALL, ONLINE } from "@/lib/site";
import { timecode } from "@/lib/timecode";
import type { Check, Finding, Frames } from "@/lib/types";
import type { Audit } from "@/lib/use-audit";
import { faceVerdict, integrity, type Verdict } from "@/lib/verdict";
import { FACE_LIMITS, type FaceReport } from "@/services/forensicsApi";
import { Steps } from "./steps";
import { Button, LevelIcon, LEVELS, OutLink, Shot, SignalBars, tally } from "./ui";

interface Props {
  audit: Audit;
  findings: Finding[];
  onSeek: (frame: number) => void;
  onRetryFace?: () => void;
}

export function VerdictTab({ audit, findings, onSeek, onRetryFace }: Props) {
  const { checks, face, frames, partial, pictures, source, status } = audit;
  const verdict = integrity(checks, partial);
  const levels = CHECKS.map(({ id }) => checks.find((check) => check.id === id)?.level ?? "skipped");

  return (
    <div className="space-y-6 p-4">
      <div className="space-y-3">
        {status === "done" ? (
          <Result title="File integrity" verdict={verdict}>
            {partial && verdict.level !== "skipped" && <p className="mt-2 text-soft">{partial}</p>}
            <SignalBars levels={levels} className="mt-4 h-9" rise={source !== null} />
            <ul aria-hidden="true" className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft">
              {tally(levels).map(([level, text]) => (
                <li key={level} className="flex items-center gap-1.5">
                  <LevelIcon level={level} size={13} /> {text}
                </li>
              ))}
            </ul>
          </Result>
        ) : (
          <section aria-label="File integrity" className="rounded-lg border border-line bg-raised p-4">
            <h2 className="mb-4 text-base font-semibold">{status === "failed" ? "The check stopped" : "Checking the file"}</h2>
            <Steps audit={audit} />
          </section>
        )}

        {status !== "failed" && (
          <Result title="Face authenticity" verdict={faceVerdict(face)}>
            {ONLINE && (
              <p className="mt-2">
                <OutLink href={INSTALL}>Check faces on your own computer</OutLink>
              </p>
            )}
            {face.status === "offline" && (
              <p className="mt-2 text-soft">
                To connect it, run <code className="figures text-xs text-ink">uv run telltale-heart serve</code> in the main
                folder of this project.
              </p>
            )}
            {(face.status === "offline" || face.status === "failed") && source && onRetryFace && (
              <Button className="mt-3" onClick={onRetryFace}>
                <RotateCw size={14} /> Try again
              </Button>
            )}
            {face.status === "done" && <FaceDetails report={face.report} />}
          </Result>
        )}
      </div>

      {frames && findings.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold">Findings ({count(findings.length)})</h2>
          <ul className="space-y-2">
            {findings.map((finding) => (
              <FindingCard
                key={`${finding.title}${finding.from}`}
                finding={finding}
                frames={frames}
                pictures={pictures}
                onSeek={onSeek}
              />
            ))}
          </ul>
        </section>
      )}

      {status !== "failed" && (
        <section>
          <h2 className="mb-3 text-base font-semibold">Checks</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {CHECKS.map(({ id, title, about }) => (
              <li key={id}>
                <CheckRow
                  title={title}
                  about={about}
                  check={checks.find((check) => check.id === id)}
                  pending={status === "running"}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Result(props: { title: string; verdict: Verdict; children?: React.ReactNode }) {
  const { title, verdict, children } = props;
  const { level, headline, detail } = verdict;
  return (
    <section aria-label={title} className={`rounded-lg border p-4 ${LEVELS[level].card}`}>
      <h2 className="text-soft">{title}</h2>
      <p className={`mt-1 flex items-center gap-2.5 text-xl leading-7 font-semibold tracking-tight ${level === "skipped" ? "" : LEVELS[level].text}`}>
        <LevelIcon level={level} size={20} />
        {headline}
      </p>
      <p className="mt-1.5 text-soft">{detail}</p>
      {children}
    </section>
  );
}

interface FindingProps {
  finding: Finding;
  frames: Frames;
  pictures: Picture[];
  onSeek: (frame: number) => void;
}

function FindingCard({ finding, frames, pictures, onSeek }: FindingProps) {
  const { level, title, detail, from, to, twin } = finding;
  const shots = level === "notice" ? [] : shotsOf(finding, frames.time, pictures);
  return (
    <li className="overflow-hidden rounded-lg border border-line [contain-intrinsic-size:auto_84px] [content-visibility:auto]">
      <button
        type="button"
        onClick={() => onSeek(from)}
        className="grid w-full grid-cols-[16px_minmax(0,1fr)] gap-x-3 p-3 text-left hover:bg-raised"
      >
        <span className="mt-0.5">
          <LevelIcon level={level} />
        </span>
        <span>
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium">{title}</span>
            <span className="figures text-xs text-soft">
              {timecode(frames.time, from)}
              {to > from && ` – ${timecode(frames.time, to)}`}
            </span>
          </span>
          <span className="mt-1 block text-soft">{detail}</span>
        </span>
      </button>
      {shots.length === 2 && (
        <div className="grid grid-cols-2 gap-0.5 border-t border-line bg-line">
          {shots.map(({ frame, image }, i) => (
            <button
              key={frame}
              type="button"
              onClick={() => onSeek(frame)}
              aria-label={`Go to frame ${frame}`}
              className="group relative bg-black outline-offset-[-2px]"
            >
              <Shot image={image} fit="object-contain" className="max-h-52 w-full" />
              <span className="absolute bottom-1.5 left-1.5 rounded-sm bg-canvas/90 px-1.5 text-[11px]">
                <span className="figures">{count(frame)}</span>
                {twin !== undefined && <span className="ml-1.5 text-soft">{i ? "shown again" : "shown first"}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

function CheckRow(props: { title: string; about: string; check: Check | undefined; pending: boolean }) {
  const { title, about, check, pending } = props;
  return (
    <details className="group open:bg-raised">
      <summary className="grid list-none grid-cols-[16px_minmax(0,1fr)_16px] gap-x-3 px-3 py-2.5 outline-offset-[-2px] hover:bg-raised [&::-webkit-details-marker]:hidden">
        <span className="mt-0.5">
          {check ? <LevelIcon level={check.level} /> : <span className="block size-4 rounded-full border border-edge" />}
        </span>
        <span>
          <span className="block font-medium">{title}</span>
          <span className="mt-0.5 block text-soft">{check?.summary ?? (pending ? "Not checked yet." : "Not checked.")}</span>
        </span>
        <ChevronDown size={16} className="mt-0.5 text-faint group-open:rotate-180" />
      </summary>
      <div className="space-y-2 pr-9 pb-3.5 pl-10 text-soft">
        <p>{about}</p>
        {check && <p className="text-ink">{measurement(check)}</p>}
      </div>
    </details>
  );
}

function FaceDetails({ report }: { report: FaceReport }) {
  const { verdict, score, summary, bpm, evidence: measurements, readable_seconds: readable, seconds } = report;
  // The reason for withholding a verdict is already in the summary.
  const issues = report.issues.filter(({ message }) => !summary.includes(message));
  return (
    <div className="mt-4 space-y-4">
      {score !== null && <Score score={score} />}
      <dl className="grid grid-cols-2 gap-x-4">
        {verdict === "real" && bpm !== null && <Fact name="Pulse">{bpm.toFixed(0)} per minute</Fact>}
        <Fact name="Usable face">
          {duration(readable)} of {duration(seconds)}
        </Fact>
      </dl>
      {measurements.length > 0 && (
        <ul aria-label="Measurements" className="divide-y divide-line border-t border-line">
          {measurements.map(({ title, meaning, value, expected, digits, better, unit, vote }) => (
            <li key={title} title={meaning} className="py-2.5 last:pb-0">
              <div className="flex items-baseline justify-between gap-3">
                <span>{title}</span>
                <span className="text-xs">
                  <span className="figures">{value.toFixed(digits)}</span> {unit}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <Vote vote={vote} />
                <span className="text-xs text-soft">
                  Real is typically <span className="figures">{expected.toFixed(digits)}</span> {unit.split(" ")[0]} or{" "}
                  {better === "higher" ? "more" : "less"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {issues.length > 0 && (
        <ul className="space-y-1 text-soft">
          {issues.map(({ code, message }) => (
            <li key={code + message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The score on its scale, with the limits from which the service makes up its mind. */
function Score({ score }: { score: number }) {
  const { deepfake, real } = FACE_LIMITS;
  const zones = [
    { name: "Deepfake", width: deepfake, fill: "bg-flag/50" },
    { name: "Can’t tell", width: real - deepfake, fill: "bg-edge" },
    { name: "Real", width: 100 - real, fill: "bg-verified/50" },
  ];
  return (
    <div>
      <p className="flex items-baseline justify-between">
        <span>Score</span>
        <span className="figures">{score.toFixed(0)} of 100</span>
      </p>
      <div className="relative mt-2.5 flex h-1.5 gap-0.5">
        {zones.map(({ name, width, fill }) => (
          <span key={name} className={`rounded-full ${fill}`} style={{ width: `${width}%` }} />
        ))}
        <span className="absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-full bg-white" style={{ left: `${score}%` }} />
      </div>
      <div className="mt-2 flex gap-0.5 text-xs text-soft">
        {zones.map(({ name, width }) => (
          <span key={name} style={{ width: `${width}%` }}>
            {name}
          </span>
        ))}
      </div>
      <p className="mt-2 text-soft">The score is not a probability.</p>
    </div>
  );
}

/** To the left it speaks for a deepfake, to the right for a real person, as on the scale of the score. */
function Vote({ vote }: { vote: number }) {
  const share = 50 * Math.min(1, Math.abs(vote));
  return (
    <span
      role="img"
      aria-label={vote < 0 ? "Speaks for a deepfake." : "Speaks for a real person."}
      className="relative h-1.5 w-20 shrink-0 rounded-full bg-edge/60"
    >
      <span
        className={`absolute inset-y-0 rounded-full ${vote < 0 ? "bg-flag" : "bg-verified"}`}
        style={vote < 0 ? { right: "50%", width: `${share}%` } : { left: "50%", width: `${share}%` }}
      />
      <span className="absolute -inset-y-0.5 left-1/2 w-px bg-soft" />
    </span>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-soft">{name}</dt>
      <dd className="figures">{children}</dd>
    </div>
  );
}
