import { Check, Circle, LoaderCircle, X } from "lucide-react";
import { bytes, count, duration, plural } from "@/lib/format";
import { ONLINE } from "@/lib/site";
import { STEP_IDS, type Audit, type StepState } from "@/lib/use-audit";
import type { StepId } from "@/lib/protocol";
import type { FaceState } from "@/services/forensicsApi";
import { Progress } from "./ui";

const TITLES: Record<StepId, string> = {
  type: "File type",
  hash: "SHA-256",
  container: "Metadata",
  index: "Frame index",
  pixels: "Pixels",
};

const DOING: Record<StepId, string> = {
  type: "Checking the file type",
  hash: "Hashing the file",
  container: "Reading the metadata",
  index: "Listing the frames",
  pixels: "Measuring the pixels",
};

/** What a step has done so far, in numbers that were counted. */
function describe(id: StepId, step: StepState, audit: Audit): string {
  const { status, done, total, ms } = step;
  if (status === "waiting") return "";
  const rate = ms > 0 ? (1000 * done) / ms : 0;
  switch (id) {
    case "type":
      return audit.container ?? "";
    case "hash": {
      const speed = rate ? `, ${bytes(rate)}/s` : "";
      return status === "done" ? `${bytes(done)}${speed}` : `${bytes(done)} of ${bytes(total ?? audit.file.size)}${speed}`;
    }
    case "container":
      return status === "done" ? plural(Math.max(0, done - 1), "stream") : "";
    case "index":
      return done ? plural(done, "frame") : "";
    case "pixels": {
      if (status === "done") return `${plural(done, "frame")} in ${duration(ms / 1000)}`;
      if (!total || !done) return "";
      // The first frames take longer, because the decoder starts with them.
      return `${count(done)} of ${count(total)}${ms > 700 ? `, ${duration((total - done) / rate)} left` : ""}`;
    }
  }
}

function describeFace(face: FaceState): [status: StepState["status"], text: string] {
  switch (face.status) {
    case "checking":
      return ["running", "Looking for the service"];
    case "offline":
      return ["failed", "Service not connected"];
    case "sending":
      return ["running", "Sending the video"];
    case "running":
      return ["running", `${duration(face.seconds)}${face.total ? ` of ${duration(face.total)}` : ""}`];
    case "failed":
    case "skipped":
      return ["failed", "No result"];
    case "done":
      return ["done", `${duration(face.report.readable_seconds)} of usable face`];
  }
}

/** Fills the stage until there is a picture to show. */
export function CurrentStep({ audit }: { audit: Audit }) {
  const id = STEP_IDS.findLast((candidate) => audit.steps[candidate].status !== "waiting") ?? "type";
  const step = audit.steps[id];
  return (
    <section
      aria-label="Current step"
      className="flex flex-1 flex-col justify-end rounded-xl border border-line bg-black p-8 max-lg:min-h-[60dvh] sm:p-12"
    >
      <h2 className="text-3xl leading-tight font-semibold tracking-tight">{DOING[id]}</h2>
      <p className="figures mt-3 mb-4 min-h-6 text-sm leading-6 text-soft">{describe(id, step, audit)}</p>
      <Progress done={step.done} total={step.total} label={TITLES[id]} />
    </section>
  );
}

export function Steps({ audit }: { audit: Audit }) {
  const started = audit.container !== null || audit.status === "failed";
  const [faceStatus, faceText] = started ? describeFace(audit.face) : (["waiting", ""] as const);
  return (
    <ol className="space-y-3" aria-label="Progress">
      {STEP_IDS.map((id) => {
        const step = audit.steps[id];
        return (
          <Row key={id} title={TITLES[id]} status={step.status} text={describe(id, step, audit)}>
            {step.status === "running" && step.total !== null && (
              <Progress done={step.done} total={step.total} label={TITLES[id]} />
            )}
          </Row>
        );
      })}
      {!ONLINE && (
        <Row title="Face pulse" status={faceStatus} text={faceText}>
          {audit.face.status === "running" && (
            <Progress done={audit.face.seconds} total={audit.face.total} label="Face pulse" />
          )}
        </Row>
      )}
    </ol>
  );
}

function Row(props: { title: string; status: StepState["status"]; text: string; children?: React.ReactNode }) {
  const { title, status, text, children } = props;
  const icons = {
    waiting: <Circle size={16} className="text-edge" aria-label="Waiting" />,
    running: <LoaderCircle size={16} className="text-ink motion-safe:animate-spin" aria-label="Running" />,
    done: <Check size={16} className="text-verified" aria-label="Done" />,
    failed: <X size={16} className="text-faint" aria-label="Not available" />,
  };
  return (
    <li className="grid grid-cols-[16px_88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2" data-status={status}>
      {icons[status]}
      <span className={status === "waiting" ? "text-faint" : ""}>{title}</span>
      <span className="figures text-right text-xs text-soft">{text}</span>
      {children && <div className="col-span-2 col-start-2">{children}</div>}
    </li>
  );
}
