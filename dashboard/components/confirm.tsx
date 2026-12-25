"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "./ui";

interface Props {
  open: boolean;
  /** The question. */
  title: string;
  /** What happens if the answer is yes. */
  children: React.ReactNode;
  no: string;
  yes: string;
  onAnswer: (yes: boolean) => void;
}

/** Asks before something is lost. */
export function Confirm({ open, title, children, no, yes, onAnswer }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    dialog.current!.returnValue = ""; // otherwise Escape would repeat the last answer
    dialog.current!.showModal();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onClose={(event) => onAnswer(event.currentTarget.returnValue === "yes")}
      className="m-auto w-[min(420px,calc(100vw-32px))] rounded-xl border border-edge bg-panel p-5 text-ink backdrop:bg-black/70"
    >
      <form method="dialog">
        <h2 id={id} className="text-base font-semibold break-words">
          {title}
        </h2>
        <p className="mt-1.5 break-words text-soft">{children}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="submit" value="">
            {no}
          </Button>
          <Button type="submit" value="yes" kind="primary">
            {yes}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
