/** Recognises a container by its first bytes, because names and MIME types can say anything. */

export type Container = "MP4" | "QuickTime" | "WebM" | "Matroska";

/** Enough of a file for `sniff`. */
export const HEAD_BYTES = 4096;

const NAME_ENDINGS: Record<string, Container[]> = {
  mp4: ["MP4"],
  m4v: ["MP4"],
  "3gp": ["MP4"],
  mov: ["QuickTime"],
  qt: ["QuickTime"],
  webm: ["WebM"],
  mkv: ["Matroska", "WebM"], // WebM is a subset of Matroska
};

export function sniff(head: Uint8Array): Container | null {
  const text = String.fromCharCode(...head.subarray(0, HEAD_BYTES));
  const atom = text.slice(4, 8);
  if (atom === "ftyp") return text.slice(8, 12) === "qt  " ? "QuickTime" : "MP4";
  // QuickTime files from before 2001 have no ftyp and start with one of these.
  if (["moov", "mdat", "wide", "free", "skip", "pnot"].includes(atom)) return "QuickTime";
  if (text.startsWith("\x1a\x45\xdf\xa3")) {
    const type = /\x42\x82[\x80-\xff]([a-z]+)/.exec(text)?.[1]; // the DocType element
    if (type === "webm") return "WebM";
    if (type === "matroska") return "Matroska";
  }
  return null;
}

/** The containers that fit the ending of a file name, or null for an ending that says nothing. */
export const expected = (name: string): Container[] | null =>
  NAME_ENDINGS[/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ""] ?? null;
