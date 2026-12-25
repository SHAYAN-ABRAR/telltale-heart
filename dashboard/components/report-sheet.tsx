import { bytes, count } from "@/lib/format";
import { measurement } from "@/lib/checks";
import { KIND_LABELS } from "@/lib/signatures";
import type { Report } from "@/lib/report";
import { LEVELS } from "./ui";

const UTC = (iso: string) => iso.replace("T", " ").replace(/(\.\d+)?Z/, " UTC");

/** The audit on paper. It is only there while the page is being printed. */
export function ReportSheet({ report }: { report: Report }) {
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
    <article className="text-[10.5pt] leading-[1.45] text-black">
      <h1 className="text-[18pt] leading-tight font-semibold">Video audit</h1>
      <table className="mt-4 w-full">
        <tbody>
          {facts.map(([name, value]) =>
            value ? (
              <tr key={name} className="align-top">
                <th scope="row" className="w-32 py-0.5 text-left font-normal text-[#555]">{name}</th>
                <td className="figures py-0.5 text-[9.5pt] break-all">{value}</td>
              </tr>
            ) : null,
          )}
        </tbody>
      </table>

      <Part title="Result">
        <p><strong>File integrity: {integrity.headline}.</strong> {integrity.detail}</p>
        {integrity.incomplete && !integrity.detail.startsWith(integrity.incomplete) && <p>{integrity.incomplete}</p>}
        <p className="mt-1.5"><strong>Face authenticity: {face.headline}.</strong> {face.detail}</p>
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
              {findings.map(({ level, title, detail, from, to }) => (
                <tr key={`${title}${from.frame}`} className="break-inside-avoid border-b border-[#ccc] align-top">
                  <td className="figures py-1.5 pr-3 text-[9pt]">
                    {from.timecode}{to.frame > from.frame && ` – ${to.timecode}`}
                    <br />
                    {count(from.frame)}{to.frame > from.frame && ` – ${count(to.frame)}`}
                  </td>
                  <td className="py-1.5"><strong>{title}</strong> ({LEVELS[level].label.toLowerCase()}). {detail}</td>
                </tr>
              ))}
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

      {face.report && (
        <Part title="Face measurements">
          <p>
            {face.report.score === null ? "No score" : `Score ${face.report.score.toFixed(0)} of 100`}
            {face.report.verdict === "real" && face.report.bpm !== null && `, pulse ${face.report.bpm.toFixed(0)} per minute`}, from{" "}
            {face.report.readable_seconds.toFixed(1)} of {face.report.seconds.toFixed(1)} seconds. The score is not a probability.
          </p>
          <ul>
            {face.report.evidence.map(({ title, value, expected, digits, unit, better }) => (
              <li key={title}>
                {title}: {value.toFixed(digits)} {unit} (a real person gives {better === "higher" ? "at least" : "at most"}{" "}
                {expected.toFixed(digits)} {unit})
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

      <p className="mt-5 text-[9pt] text-[#555]">
        Every value was measured from the file with the SHA-256 above. Timecodes count hours, minutes, seconds and
        frames from the first frame, and frame numbers start at 0. This audit gives hints, not proof.
      </p>
    </article>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h2 className="mb-1.5 break-after-avoid text-[12.5pt] font-semibold">{title}</h2>
      {children}
    </section>
  );
}
