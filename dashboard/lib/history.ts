/**
 * The videos that were checked in this browser, with their results. They stay until someone removes
 * them. The videos themselves are not stored, only small pictures of some frames.
 */

import { CHECKS } from "./checks";
import { pictureAt } from "./filmstrip";
import type { Level } from "./types";
import type { Audit, SavedAudit } from "./use-audit";
import { faceVerdict, integrity, type Verdict } from "./verdict";

/** What the list shows of a video. */
export interface VideoEntry {
  /** The SHA-256 of the file, so that the same file is listed only once. */
  id: string;
  name: string;
  size: number;
  seconds: number;
  width: number;
  height: number;
  checkedAt: number;
  poster: string | null;
  integrity: Verdict;
  face: Verdict;
  /** One for each check, in the order of `CHECKS`. */
  levels: Level[];
}

/** Raise it when `SavedAudit` or `VideoEntry` changes. Browsers then start with an empty list. */
const VERSION = 1;

let connection: Promise<IDBDatabase> | null = null;

const connect = () =>
  (connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("telltale-heart", VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of database.objectStoreNames) database.deleteObjectStore(name);
      database.createObjectStore("entries", { keyPath: "id" });
      database.createObjectStore("audits");
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onclose = () => (connection = null); // someone cleared the data of this website
      database.onversionchange = () => {
        database.close(); // a newer page is open and waits
        connection = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      connection = null; // the next change tries again
      reject(request.error);
    };
  }));

/** Runs requests as one transaction. The answer comes once everything is stored. */
async function run<T>(
  mode: IDBTransactionMode,
  work: (entries: IDBObjectStore, audits: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const transaction = (await connect()).transaction(["entries", "audits"], mode);
  const request = work(transaction.objectStore("entries"), transaction.objectStore("audits"));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function listVideos(): Promise<VideoEntry[]> {
  const entries = await run<VideoEntry[]>("readonly", (store) => store.getAll());
  return entries.sort((a, b) => b.checkedAt - a.checkedAt);
}

export const loadVideo = (id: string) => run<SavedAudit | undefined>("readonly", (_, audits) => audits.get(id));

export function saveVideo(audit: Audit): Promise<unknown> {
  // Neither the video nor its player can or should be stored.
  const saved: SavedAudit & Partial<Audit> = { ...audit };
  delete saved.source;
  delete saved.player;
  const { hash, file, frames, video, face, checks, partial, pictures, startedAt } = saved;
  if (!hash || !frames || !video) return Promise.resolve();
  if (["checking", "sending", "running"].includes(face.status))
    saved.face = { status: "failed", reason: "This check was stopped before it had a result." };
  const seconds = frames.time[frames.count - 1] + frames.duration[frames.count - 1] - frames.time[0];
  const entry: VideoEntry = {
    id: hash,
    name: file.name,
    size: file.size,
    seconds,
    width: video.width,
    height: video.height,
    checkedAt: startedAt.getTime(),
    // The start is often black or a title.
    poster: pictureAt(pictures, frames.time[0] + seconds / 3)?.image ?? null,
    integrity: integrity(checks, partial),
    face: faceVerdict(saved.face),
    levels: CHECKS.map(({ id }) => checks.find((check) => check.id === id)?.level ?? "skipped"),
  };
  return run("readwrite", (entries, audits) => {
    audits.put(saved, hash);
    return entries.put(entry);
  });
}

export const removeVideo = (id: string) =>
  run("readwrite", (entries, audits) => {
    audits.delete(id);
    return entries.delete(id);
  });

export const removeAllVideos = () =>
  run("readwrite", (entries, audits) => {
    audits.clear();
    return entries.clear();
  });
