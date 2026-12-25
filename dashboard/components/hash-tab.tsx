"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { count } from "@/lib/format";
import type { Audit } from "@/lib/use-audit";
import { Facts, Section } from "./section";
import { Button, LevelIcon } from "./ui";

const COMMANDS = [
  ["Windows", "Get-FileHash FILE"],
  ["macOS, Linux", "shasum -a 256 FILE"],
];

export function HashTab({ audit: { hash, file, status } }: { audit: Audit }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [known, setKnown] = useState("");
  if (!hash) return <p className="p-4 text-soft">{status === "running" ? "The file is being hashed." : "The audit stopped before the file was hashed."}</p>;

  const other = known.replace(/[\s:-]/g, "").toLowerCase();
  const complete = /^[0-9a-f]{64}$/.test(other);
  return (
    <div className="divide-y divide-line">
      <Section title="SHA-256">
        <p className="figures grid grid-cols-4 gap-y-1 text-[15px]" data-testid="hash" data-hash={hash}>
          {hash.match(/.{8}/g)!.map((part, i) => (
            <span key={i}>{part}</span>
          ))}
        </p>
        <p className="mt-3 text-soft">
          The fingerprint of this exact file. Changing a single bit gives a completely different one, so it proves that
          two copies are the same. It says nothing about whether the content is genuine.
        </p>
        <Button
          className="mt-3"
          onClick={() =>
            navigator.clipboard.writeText(hash).then(
              () => setCopied(hash),
              () => setCopied(null),
            )
          }
        >
          {copied === hash ? <Check size={14} /> : <Copy size={14} />} {copied === hash ? "Copied" : "Copy hash"}
        </Button>
      </Section>

      <Section title="Compare with a known hash">
        <input
          value={known}
          onChange={(event) => setKnown(event.target.value)}
          aria-label="Known SHA-256"
          placeholder="Paste a SHA-256"
          spellCheck={false}
          className="figures h-9 w-full rounded-md border border-edge bg-canvas px-3 text-xs placeholder:text-faint"
        />
        <p className="mt-2 flex min-h-5 items-center gap-2" role="status">
          {other !== "" &&
            (!complete ? (
              <span className="text-soft">A SHA-256 has 64 characters from 0 to 9 and a to f. This one has {count(other.length)}.</span>
            ) : other === hash ? (
              <>
                <LevelIcon level="verified" /> The same file, bit for bit.
              </>
            ) : (
              <>
                <LevelIcon level="flag" /> A different file.
              </>
            ))}
        </p>
      </Section>

      <Section title="Check it without this page">
        <Facts rows={COMMANDS.map(([system, command]) => [system, command])} />
        <p className="mt-2 text-soft">
          FILE stands for the path of the file, which has <span className="figures">{count(file.size)}</span> bytes.
        </p>
      </Section>
    </div>
  );
}
