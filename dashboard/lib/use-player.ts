"use client";

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { IDLE, type FramePlayer, type PlayerState } from "./player";
import type { Finding } from "./types";

const nothing = () => () => {};

export const usePlayerState = (player: FramePlayer | null): PlayerState =>
  useSyncExternalStore(
    player?.subscribe ?? nothing,
    () => player?.state ?? IDLE,
    () => IDLE,
  );

/** The nearest finding before or after a frame. `findings` are sorted by their first frame. */
export const neighbour = (findings: Finding[], frame: number, direction: 1 | -1): Finding | undefined =>
  direction === 1 ? findings.find((e) => e.from > frame) : findings.findLast((e) => e.from < frame);

/** What `useShortcuts` listens for. */
export const SHORTCUTS: [keys: string[], meaning: string][] = [
  [["Space"], "Play or pause"],
  [["←", "→"], "One frame back or forward"],
  [["Shift", "←", "→"], "Ten frames back or forward"],
  [["↑", "↓"], "Previous or next finding"],
  [["Home", "End"], "First or last frame"],
];

export function useShortcuts(player: FramePlayer | null, findings: Finding[]) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!player || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input:not([type=checkbox]), textarea, select")) return;
    const many = event.shiftKey ? 10 : 1;
    const actions: Record<string, (() => void) | undefined> = {
      ArrowLeft: () => player.step(-many),
      ArrowRight: () => player.step(many),
    };
    // Inside the inspector these keys scroll, and so do the arrows without a finding to go to.
    if (!target?.closest("#tab-panel")) {
      const finding = (direction: 1 | -1) => {
        const next = neighbour(findings, player.state.frame, direction);
        return next && (() => player.go(next.from));
      };
      actions.ArrowUp = finding(-1);
      actions.ArrowDown = finding(1);
      actions.Home = () => player.go(0);
      actions.End = () => player.go(Infinity);
    }
    // Space already presses whatever someone has tabbed to.
    if (!target?.closest("button, a, summary, input")) actions[" "] = () => player.toggle();
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  });
  useEffect(() => {
    // A mouse click leaves the focus on the button, where Space would press it again. Give the
    // keys back to the player. A click that comes from the keyboard has no `detail`.
    const release = (event: MouseEvent) => {
      const focused = document.activeElement;
      if (event.detail && focused instanceof HTMLElement && focused.matches("button, summary")) focused.blur();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", release);
    };
  }, []);
}
