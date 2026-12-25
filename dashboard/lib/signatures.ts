/** Names that devices and programs leave in a file, found in the fields that MediaInfo reads. */

/** One stream of the file, or the file as a whole, with the field names of MediaInfo. */
export type MediaTrack = { "@type": string } & Record<string, unknown>;

export type SourceKind = "camera" | "editor" | "converter" | "platform" | "recorder" | "library";

export interface Source {
  kind: SourceKind;
  name: string;
  /** Where the name was found, and the full text there. */
  field: string;
  text: string;
}

export const KIND_LABELS: Record<SourceKind, string> = {
  camera: "Camera or phone",
  editor: "Editing program",
  converter: "Converter or encoder",
  platform: "Online platform",
  recorder: "Screen or browser recorder",
  library: "General library",
};

const SIGNATURES: [SourceKind, name: string, pattern: RegExp][] = [
  ["editor", "Adobe", /\bAdobe\b[ A-Za-z]*/],
  ["editor", "DaVinci Resolve", /\bDaVinci Resolve\b|\bBlackmagic Design\b/i],
  ["editor", "Final Cut Pro", /\bFinal Cut Pro\b/i],
  ["editor", "iMovie", /\biMovie\b/i],
  ["editor", "Avid Media Composer", /\bAvid Media Composer\b/i],
  ["editor", "VEGAS Pro", /\b(Sony )?VEGAS\b/i],
  ["editor", "CapCut", /\bCapCut\b/i],
  ["editor", "Filmora", /\bFilmora\b|\bWondershare\b/i],
  ["editor", "Kdenlive", /\bkdenlive\b/i],
  ["editor", "Shotcut", /\bShotcut\b/i],
  ["editor", "OpenShot", /\bOpenShot\b/i],
  ["editor", "Camtasia", /\bCamtasia\b/i],
  ["editor", "InShot", /\bInShot\b/i],
  ["editor", "KineMaster", /\bKineMaster\b/i],
  ["editor", "Blender", /\bBlender\b/i],
  ["editor", "Clipchamp", /\bClipchamp\b/i],
  ["converter", "HandBrake", /\bHandBrake( [\d.]+)?/i],
  ["converter", "FFmpeg", /\bLav[fc]\d[\d.]*/],
  ["converter", "x264", /\bx264( - core \d+)?/],
  ["converter", "x265", /\bx265( - [\d.]+)?/],
  ["converter", "GPAC", /\bGPAC\b|\bMP4Box\b/],
  ["converter", "MKVToolNix", /\bmkvmerge( v[\d.]+)?/i],
  ["converter", "mkclean", /\bmkclean( [\d.]+)?/i],
  ["converter", "GStreamer", /\bGStreamer\b/i],
  ["converter", "3ivx", /\b3ivx\b/i],
  ["converter", "SVT-AV1", /\bSVT-AV1\b/i],
  ["platform", "Google or YouTube", /\bISO ?Media file produced by Google\b/i],
  ["platform", "Vimeo", /\bVimeo\b/i],
  ["platform", "Twitter", /\bTwitter-vork\b/i],
  ["platform", "TikTok", /\bvid:v[0-9a-z]{16,}/],
  ["recorder", "Chrome", /^Chrome$/],
  ["recorder", "OBS Studio", /\bobs-studio\b|\bOBS Studio\b/i],
  ["camera", "GoPro", /\bGoPro\b/i],
  ["camera", "DJI", /\bDJI\b/],
  ["camera", "Sony XAVC", /\bXAVC\b/],
  ["camera", "Canon", /\bCanon\b/],
  ["camera", "Nikon", /\bNikon\b/i],
  ["camera", "Panasonic", /\bPanasonic\b/i],
  ["camera", "Fujifilm", /\bFujifilm\b/i],
  ["camera", "FLIR", /\bFLIR\b/],
  ["camera", "Insta360", /\bInsta360\b/i],
];

/** Fields in which people write what they like. A trip to Las Vegas is not VEGAS Pro. */
const FREE_TEXT =
  /(^|_)(title|movie|album|track|performer|artist|author|composer|director|producer|publisher|comment|description|synopsis|summary|keywords|subject|copyright|lyrics|genre)(_|$)/i;
/** Names that a program leaves even there, and that nobody writes by chance. */
const UNMISTAKABLE = ["GPAC", "Google or YouTube", "Twitter", "TikTok", "FLIR"];

/** All texts of a track, including the nested ones MediaInfo files under "extra". */
export function* texts(track: object, prefix = ""): Generator<[field: string, text: string]> {
  for (const [field, value] of Object.entries(track)) {
    if (field === "@type" || value === null || value === undefined) continue;
    if (typeof value === "object") yield* texts(value, field === "extra" ? prefix : `${prefix}${field}.`);
    else yield [prefix + field, String(value)];
  }
}

export function findSources(tracks: MediaTrack[]): Source[] {
  const found: Source[] = [];
  const general = tracks.find((track) => track["@type"] === "General") ?? { "@type": "General" };
  const join = (...fields: string[]) => fields.map((field) => general[field]).filter(Boolean).join(" ");
  const system = join("Encoded_OperatingSystem_Name", "Encoded_OperatingSystem_Version");
  const device = join("Encoded_Hardware_CompanyName", "Encoded_Hardware_Name");
  if (device || system)
    found.push({
      kind: "camera",
      name: [device, system].filter(Boolean).join(", "),
      field: device ? "Encoded_Hardware_Name" : "Encoded_OperatingSystem_Name",
      text: [device, system].filter(Boolean).join(", "),
    });
  for (const track of tracks)
    for (const [field, text] of texts(track))
      for (const [kind, label, pattern] of SIGNATURES) {
        if (FREE_TEXT.test(field) && !UNMISTAKABLE.includes(label)) continue;
        const match = pattern.exec(text)?.[0].trim();
        if (!match || found.some((source) => source.kind === kind && source.name.startsWith(label))) continue;
        // Keep a version or product name: "FFmpeg (Lavf58.17.103)", "Adobe Premiere Pro".
        const name = match.startsWith(label) ? match : match.toLowerCase() === label.toLowerCase() ? label : `${label} (${match})`;
        found.push({ kind, name, field: `${track["@type"]}: ${field}`, text });
      }
  const quicktime = general.Encoded_Library === "Apple QuickTime";
  if (quicktime && !device) found.push({ kind: "library", name: "Apple QuickTime", field: "General: Encoded_Library", text: "Apple QuickTime" });
  return found;
}
