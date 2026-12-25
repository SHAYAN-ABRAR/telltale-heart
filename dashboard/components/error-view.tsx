import { RotateCw, Upload } from "lucide-react";
import type { ErrorCode } from "@/lib/protocol";
import type { Audit } from "@/lib/use-audit";
import { useApp } from "./app-provider";
import { Button, LevelIcon } from "./ui";

const MESSAGES: Record<ErrorCode, { title: string; help: string }> = {
  empty: {
    title: "This file is empty",
    help: "Copy or download it again, then choose the new copy.",
  },
  unreadable: {
    title: "The file can’t be read",
    help: "It was probably moved, changed or locked while it was being checked. Choose it again.",
  },
  type: {
    title: "This isn’t an MP4, MOV, WebM or MKV file",
    help: "The content decides, not the name. Choose the original video, or convert a copy, which then counts as a new file.",
  },
  video: {
    title: "There is no video in this file",
    help: "Its container is fine, but it holds no picture. It may be a sound recording.",
  },
  broken: {
    title: "The file is damaged",
    help: "The list of its frames can’t be read, which happens when a download or a recording is cut off. Get a complete copy.",
  },
};

export function ErrorView({ error, source }: { error: NonNullable<Audit["error"]>; source: File | null }) {
  const { choose, open } = useApp();
  const { title, help } = MESSAGES[error.code];
  return (
    <section role="alert" className="grid flex-1 place-items-center rounded-xl border border-line bg-black p-8 max-lg:min-h-[60dvh]">
      <div className="max-w-xl">
        <LevelIcon level="flag" size={28} />
        <h2 className="mt-4 text-3xl leading-tight font-semibold tracking-tight">{title}</h2>
        <p className="mt-3 text-[15px] leading-6 text-soft">{help}</p>
        <p className="figures mt-5 rounded-lg bg-panel px-4 py-3 text-xs break-words text-soft">{error.detail}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button kind="primary" onClick={choose}>
            <Upload size={14} /> Choose another file
          </Button>
          {source && (
            <Button onClick={() => open(source)}>
              <RotateCw size={14} /> Try again
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
