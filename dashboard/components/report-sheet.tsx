import { measurement } from "@/lib/checks";
import { shotsOf } from "@/lib/filmstrip";
import { bytes, count } from "@/lib/format";
import type { Picture } from "@/lib/protocol";
import type { Report } from "@/lib/report";
import { KIND_LABELS } from "@/lib/signatures";
import type { Level } from "@/lib/types";
import { LevelIcon, LEVELS, Shot } from "./ui";

const UTC = (iso: string) => iso.replace("T", " ").replace(/(\.\d+)?Z/, " UTC");
const GREY = "text-[#555]";

interface Props {
  report: Report;
  /** Time of every frame. The report itself only holds those of the findings. */
  time: Float64Array;
  pictures: Picture[];
}

/** The audit on paper. It is only there while the page is being printed. */
export function ReportSheet({ report, time, pictures }: Props) {
  const { file, video, integrity, face, checks, sources, frames, software } = report;
  const findings = checks.flatMap((check) => check.findings).sort((a, b) => a.from.frame - b.from.frame);
  const facts: [string, string | null | undefined][] = [
    ["File", file.name],
    ["SHA-256", file.sha256],
    ["Size", `${count(file.bytes)} bytes (${bytes(file.bytes)})`],
    ["Container", file.container],
    ["Video", video && `${video.codec}, ${video.width} × ${video.height}`],
    ["Frames", frames && `${count(frames.count)}, of which ${count(frames.measured)} measured`],
    ["Report made", UTC(report.created)],
    ["Software", `${software.name} ${software.version}`],
  ];
  return (
    <article className="text-[10.5pt] leading-[1.45] text-black [print-color-adjust:exact]">
      <h1 className="text-[20pt] leading-tight font-semibold tracking-tight">Video audit</h1>
      <table className="mt-4 w-full">
        <tbody>
          {facts.map(([name, value]) =>
            value ? (
              <tr key={name} className="align-top">
                <th scope="row" className={`w-32 py-0.5 text-left font-normal ${GREY}`}>{name}</th>
                <td className="figures py-0.5 text-[9.5pt] break-all">{value}</td>
              </tr>
            ) : null,
          )}
        </tbody>
      </table>

      <Part title="Result">
        <div className="grid grid-cols-2 gap-4">
          <Result name="File integrity" level={integrity.level} headline={integrity.headline}>
            {integrity.detail}
            {integrity.incomplete && !integrity.detail.startsWith(integrity.incomplete) && ` ${integrity.incomplete}`}
          </Result>
          <Result name="Face authenticity" level={face.level} headline={face.headline}>
            {face.detail}
          </Result>
        </div>
        <p className={`mt-3 text-[9pt] ${GREY}`}>
          This audit gives hints, not proof. Every value was measured from the file with the SHA-256 above. Timecodes
          count hours, minutes, seconds and frames from the first frame, and frame numbers start at 0.
        </p>
      </Part>

      <Part title={`Findings (${findings.length})`}>
        {findings.length ? (
          <table className="w-full">
            <thead>
              <tr className="border-b border-black text-left">
                <th className="w-52 py-1 pr-3 font-semibold">Timecode and frame</th>
                <th className="py-1 font-semibold">Finding</th>
              </tr>
            </thead>
            <tbody>
              {findings.map(({ level, title, detail, from, to, twin }) => {
                const shots = level === "notice" ? [] : shotsOf({ from: from.frame, twin: twin?.frame }, time, pictures);
                return (
                  <tr key={`${title}${from.frame}`} className="break-inside-avoid border-b border-[#ccc] align-top">
                    <td className="figures py-2 pr-3 text-[9pt]">
                      {from.timecode}{to.frame > from.frame && ` – ${to.timecode}`}
                      <br />
                      {count(from.frame)}{to.frame > from.frame && ` – ${count(to.frame)}`}
                    </td>
                    <td className="py-2">
                      <strong>{title}</strong> ({LEVELS[level].label.toLowerCase()}). {detail}
                      {shots.length > 0 && (
                        <span className="mt-2 flex gap-2">
                          {shots.map(({ frame, image }) => (
                            <span key={frame} className="w-44">
                              <Shot image={image} fit="object-contain" className="block w-full" />
                              <span className={`text-[8.5pt] ${GREY}`}>Frame {count(frame)}</span>
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>None.</p>
        )}
      </Part>

      <Part title="Checks">
        <table className="w-full">
          <tbody>
            {checks.map((check) => (
              <tr key={check.id} className="break-inside-avoid border-b border-[#ccc] align-top">
                <th scope="row" className="w-52 py-1.5 pr-3 text-left font-semibold">
                  {check.title}
                  <br />
                  <span className="font-normal">{LEVELS[check.level].label}</span>
                </th>
                <td className="py-1.5">
                  {check.summary} {measurement(check)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Part>

      {face.report && face.report.score !== null && (
        <Part title="Face measurements">
          <p>
            Score {face.report.score.toFixed(0)} of 100
            {face.report.verdict === "real" && face.report.bpm !== null && `, pulse ${face.report.bpm.toFixed(0)} per minute`}, from{" "}
            {face.report.readable_seconds.toFixed(1)} of {face.report.seconds.toFixed(1)} seconds. The score is not a probability.
          </p>
          <ul>
            {face.report.evidence.map(({ title, value, expected, digits, unit, better }) => (
              <li key={title}>
                {title}: {value.toFixed(digits)} {unit} (real is typically {expected.toFixed(digits)} {unit.split(" ")[0]} or{" "}
                {better === "higher" ? "more" : "less"})
              </li>
            ))}
          </ul>
        </Part>
      )}

      <Part title="Names left by devices and software">
        {sources.length ? (
          <ul>
            {sources.map(({ kind, name, field }) => (
              <li key={kind + name}>{KIND_LABELS[kind]}: {name} ({field})</li>
            ))}
          </ul>
        ) : (
          <p>None.</p>
        )}
      </Part>
    </article>
  );
}

function Result(props: { name: string; level: Level; headline: string; children: React.ReactNode }) {
  const { name, level, headline, children } = props;
  return (
    <div className="break-inside-avoid rounded-lg border border-[#bbb] p-3">
      <p className={GREY}>{name}</p>
      <p className="mt-0.5 mb-1 flex items-center gap-2 text-[12.5pt] font-semibold">
        <LevelIcon level={level} size={18} /> {headline}
      </p>
      <p>{children}</p>
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2 break-after-avoid text-[13pt] font-semibold">{title}</h2>
      {children}
    </section>
  );
}
