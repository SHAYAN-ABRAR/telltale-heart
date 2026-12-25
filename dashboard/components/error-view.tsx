import { RotateCw, Upload } from "lucide-react";
import type { ErrorCode } from "@/lib/protocol";
import { FileButton, PRIMARY } from "./drop-zone";
import { Button } from "./ui";

const MESSAGES: Record<ErrorCode, { title: string; help: string }> = {
  empty: {
    title: "This file is empty",
    help: "Copy or download it again, then choose the new copy.",
  },
  unreadable: {
    title: "The file can’t be read",
    help: "It was probably moved, changed or locked while the audit was running. Choose it again.",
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

interface Props {
  error: { code: ErrorCode; detail: string };
  file: File;
  onFile: (file: File) => void;
}

export function ErrorView({ error, file, onFile }: Props) {
  const { title, help } = MESSAGES[error.code];
  return (
    <section role="alert" className="flex flex-1 flex-col justify-end p-8 max-lg:min-h-[60dvh] sm:p-16">
      <h2 className="text-3xl leading-tight font-medium tracking-tight">{title}</h2>
      <p className="mt-3 max-w-[56ch] text-base leading-6 text-soft">{help}</p>
      <p className="figures mt-4 max-w-[80ch] border-l-2 border-flag pl-3 text-xs break-words text-soft">{error.detail}</p>
      <div className="mt-6 flex gap-2">
        <FileButton onFile={onFile} className={PRIMARY}>
          <Upload size={16} /> Choose another file
        </FileButton>
        <Button className="h-9" onClick={() => onFile(file)}>
          <RotateCw size={14} /> Try again
        </Button>
      </div>
    </section>
  );
}
