"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { listVideos, loadVideo, removeAllVideos, removeVideo, saveVideo, type VideoEntry } from "@/lib/history";
import { isBusy, reopen, useAudit, type Audit } from "@/lib/use-audit";
import { Confirm } from "./confirm";

const ACCEPT = ".mp4,.m4v,.mov,.webm,.mkv";

interface App {
  /** The video that is open, on whichever page someone is. */
  audit: Audit | null;
  /** A saved result that someone looks at while the open video is still being checked. */
  aside: Audit | null;
  /** Everything checked in this browser so far, or null while that is being read. */
  videos: VideoEntry[] | null;
  /** Set if this browser doesn't let the page store anything. */
  storageError: string | null;
  /** Lets someone pick a file, and checks it. */
  choose: () => void;
  /** Checks a file and shows it. Asks first if that ends another check. */
  open: (file: File) => void;
  /** Brings back a saved result. The answer is false if there is none. */
  restore: (id: string) => Promise<boolean>;
  close: () => void;
  /** Forgets one video, or all of them. */
  remove: (id?: string) => Promise<void>;
  retryFace: () => void;
}

const Context = createContext<App | null>(null);
export const useApp = () => use(Context)!;

/** Keeps the open video and the list of all videos while someone moves between the pages. */
export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { audit, start, restore: show, reset: close, runFace } = useAudit();
  const [videos, setVideos] = useState<VideoEntry[] | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [aside, setAside] = useState<Audit | null>(null);
  useEffect(() => () => aside?.player?.dispose(), [aside]);
  /** The video that has to wait for an answer, because it would end the check of the open one. */
  const [next, setNext] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** The saved result that was asked for last. One that takes longer to load must not replace it. */
  const wanted = useRef<string | null>(null);
  /** The videos opened since the page was loaded, by their hash. With them a saved result can still play. */
  const files = useRef(new Map<string, File>());
  const busy = audit !== null && isBusy(audit);

  /** Waits for a change to the store, then reads the list again. */
  const store = useCallback(
    (change: Promise<unknown> = Promise.resolve()) =>
      change.then(listVideos).then(
        (videos) => {
          setVideos(videos);
          setStorageError(null);
        },
        (error: unknown) => {
          setVideos((videos) => videos ?? []);
          setStorageError(error instanceof Error ? error.message : String(error));
        },
      ),
    [],
  );

  // A result is stored as soon as it is there, and again when the face check or pictures add to it.
  const save = useEffectEvent(() => {
    if (!audit?.source || audit.status !== "done") return void store();
    files.current.set(audit.hash!, audit.source);
    void store(saveVideo(audit));
  });
  const status = audit?.status;
  const faceStatus = audit?.face.status;
  const pictured = status === "done" ? audit?.pictures.length : 0;
  useEffect(() => save(), [status, faceStatus, pictured]);

  const choose = useCallback(() => input.current?.click(), []);
  const begin = useCallback(
    (file: File) => {
      wanted.current = null;
      setAside(null);
      start(file);
      router.push("/video");
    },
    [start, router],
  );
  const open = useCallback((file: File) => (busy ? setNext(file) : begin(file)), [busy, begin]);
  const restore = useCallback(
    async (id: string) => {
      wanted.current = id;
      const saved = await loadVideo(id).catch(() => undefined);
      if (saved && wanted.current === id) {
        const reopened = reopen(saved, files.current.get(id) ?? null);
        setAside(busy ? reopened : null);
        if (!busy) show(reopened);
      }
      return !!saved;
    },
    [busy, show],
  );
  const hash = audit?.hash;
  const listed = status === "done";
  const remove = useCallback(
    (id?: string) => {
      setAside(null);
      // It would be stored again with the next result. One that isn't in the list yet goes on.
      if (listed && (!id || id === hash)) close();
      return store(id ? removeVideo(id) : removeAllVideos());
    },
    [hash, listed, close, store],
  );
  const source = audit?.source;
  const retryFace = useCallback(() => void (source && runFace(source)), [source, runFace]);

  return (
    <Context value={{ audit, aside, videos, storageError, choose, open, restore, close, remove, retryFace }}>
      {children}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        aria-label="Video file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = ""; // choosing the same file twice in a row works as well
          if (file) open(file);
        }}
      />
      <Confirm
        open={next !== null}
        title={`Stop checking ${audit?.file.name}?`}
        no="Keep checking"
        yes="Stop and open"
        onAnswer={(yes) => {
          if (yes && next) begin(next);
          setNext(null);
        }}
      >
        Videos are checked one at a time. If you open {next?.name} now, this check ends without a result.
      </Confirm>
    </Context>
  );
}
