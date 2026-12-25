import { ChevronRight, RotateCw } from "lucide-react";
import { CHECKS, measurement } from "@/lib/checks";
import { count, duration } from "@/lib/format";
import { timecode } from "@/lib/timecode";
import type { Check, Finding } from "@/lib/types";
import type { Audit } from "@/lib/use-audit";
import { faceScale, faceVerdict, integrity, type Verdict } from "@/lib/verdict";
import type { FaceReport } from "@/services/forensicsApi";
import { Section } from "./section";
import { Steps } from "./steps";
import { Button, LevelIcon, LEVELS } from "./ui";

interface Props {
  audit: Audit;
  findings: Finding[];
  onSeek: (frame: number) => void;
  onRetryFace: () => void;
}

export function VerdictTab({ audit, findings, onSeek, onRetryFace }: Props) {
  const { checks, face, frames, partial, status } = audit;
  return (
    <div className="divide-y divide-line">
      <Section title="File integrity">
        {status === "done" ? <Headline verdict={integrity(checks, partial)} /> : <Steps audit={audit} />}
        {status === "done" && partial && integrity(checks, partial).level !== "skipped" && (
          <p className="mt-2 text-soft">{partial}</p>
        )}
      </Section>

      <Section title="Face authenticity">
        <Headline verdict={faceVerdict(face)} />
        {face.status === "offline" && (
          <p className="mt-2 text-soft">
            To connect it, run <code className="figures text-ink">uv run telltale-heart serve</code> in the main
            folder of this project.
          </p>
        )}
        {(face.status === "offline" || face.status === "failed") && (
          <Button className="mt-3" onClick={onRetryFace}>
            <RotateCw size={14} /> Try again
          </Button>
        )}
        {face.status === "done" && <FaceDetails report={face.report} />}
      </Section>

      {frames && findings.length > 0 && (
        <Section title={`Findings (${count(findings.length)})`}>
          <ul className="-mx-2">
            {findings.map((finding) => (
              <li key={`${finding.title}${finding.from}`} className="[contain-intrinsic-size:auto_76px] [content-visibility:auto]">
                <button
                  type="button"
                  onClick={() => onSeek(finding.from)}
                  className="grid w-full grid-cols-[16px_minmax(0,1fr)] gap-x-3 rounded-md px-2 py-2 text-left hover:bg-line"
                >
                  <span className="mt-0.5">
                    <LevelIcon level={finding.level} />
                  </span>
                  <span>
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span>{finding.title}</span>
                      <span className="figures text-xs text-soft">
                        {timecode(frames.time, finding.from)}
                        {finding.to > finding.from && ` – ${timecode(frames.time, finding.to)}`}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-soft">{finding.detail}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Checks">
        <ul className="-mx-2">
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
      </Section>
    </div>
  );
}

function Headline({ verdict: { level, headline, detail } }: { verdict: Verdict }) {
  return (
    <>
      <p className={`flex items-center gap-2.5 text-lg font-medium ${level === "skipped" ? "text-ink" : LEVELS[level].color}`}>
        <LevelIcon level={level} size={20} />
        {headline}
      </p>
      <p className="mt-1.5 text-soft">{detail}</p>
    </>
  );
}

function CheckRow(props: { title: string; about: string; check: Check | undefined; pending: boolean }) {
  const { title, about, check, pending } = props;
  return (
    <details className="group rounded-md open:bg-line">
      <summary className="grid list-none grid-cols-[16px_minmax(0,1fr)_14px] gap-x-3 rounded-md px-2 py-2 hover:bg-line [&::-webkit-details-marker]:hidden">
        <span className="mt-0.5">
          {check ? <LevelIcon level={check.level} /> : <span className="block size-4 rounded-full border border-edge" />}
        </span>
        <span>
          <span className="block">{title}</span>
          <span className="block text-soft">{check?.summary ?? (pending ? "Not checked yet." : "Not checked.")}</span>
        </span>
        <ChevronRight size={14} className="mt-0.5 text-faint group-open:rotate-90" />
      </summary>
      <div className="space-y-2 pr-2 pb-3 pl-9 text-soft">
        <p>{about}</p>
        {check && <p className="text-ink">{measurement(check)}</p>}
      </div>
    </details>
  );
}

function FaceDetails({ report }: { report: FaceReport }) {
  const { verdict, score, summary, bpm, evidence, readable_seconds: readable, seconds } = report;
  // The reason for withholding a verdict is already in the summary.
  const issues = report.issues.filter(({ message }) => !summary.includes(message));
  return (
    <div className="mt-3 space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {score !== null && (
          <Fact name="Score" title={faceScale}>
            {score.toFixed(0)} of 100
          </Fact>
        )}
        {verdict === "real" && bpm !== null && <Fact name="Pulse">{bpm.toFixed(0)} per minute</Fact>}
        <Fact name="Usable face">
          {duration(readable)} of {duration(seconds)}
        </Fact>
      </dl>
      {score !== null && <p className="text-soft">{faceScale}</p>}
      {evidence.length > 0 && (
        <table className="w-full text-left">
          <thead className="text-xs text-soft">
            <tr>
              <th className="pb-1 font-normal">Measurement</th>
              <th className="pb-1 text-right font-normal">Value</th>
              <th className="pb-1 text-right font-normal">Real person</th>
            </tr>
          </thead>
          <tbody>
            {evidence.map(({ title, meaning, value, expected, digits, better, unit, vote }) => (
              <tr key={title} title={meaning} className="border-t border-line align-top">
                <td className="py-1.5 pr-2">{title}</td>
                <td
                  className={`figures py-1.5 text-right text-xs ${vote < 0 ? "text-flag" : (better === "higher" ? value >= expected : value <= expected) ? "text-verified" : ""}`}
                >
                  {value.toFixed(digits)} {unit}
                </td>
                <td className="figures py-1.5 pl-2 text-right text-xs text-soft">
                  {better === "higher" ? "from" : "up to"} {expected.toFixed(digits)} {unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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

function Fact({ name, title, children }: { name: string; title?: string; children: React.ReactNode }) {
  return (
    <div title={title}>
      <dt className="text-xs text-soft">{name}</dt>
      <dd className="figures">{children}</dd>
    </div>
  );
}
