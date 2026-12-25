import { useEffect } from "react";
import { create } from "zustand";

const STORAGE_KEY = "kupa:last-active:v1";
/** Shorter breaks are not worth a summary. */
const AWAY_MS = 10 * 60_000;
const HEARTBEAT_MS = 60_000;

interface Away {
  readonly since: string;
  readonly until: string;
}

const useAwayStore = create<{ readonly away: Away | null }>()(() => ({ away: null }));

function lastActive(): string | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved !== null && !Number.isNaN(Date.parse(saved)) ? saved : null;
  } catch {
    return null;
  }
}

function noteActive() {
  const now = new Date().toISOString();
  const since = lastActive();
  if (since !== null && Date.parse(now) - Date.parse(since) >= AWAY_MS) {
    useAwayStore.setState(({ away }) => ({
      // A summary nobody has put away grows to cover the next break too.
      away: { since: away?.since ?? since, until: now },
    }));
  }
  try {
    localStorage.setItem(STORAGE_KEY, now);
  } catch {
    // Without storage there is no summary after a restart, and nothing else is lost.
  }
}

/** Remembers when the user last had the app in front of them, across restarts. */
export function useTrackAway() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the window's focus and writes a heartbeat to storage
  useEffect(() => {
    const beat = () => {
      if (document.hasFocus()) noteActive();
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    window.addEventListener("focus", beat);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", beat);
    };
  }, []);
}

/** The latest break the user has not dismissed the summary of. */
export const useAway = () => useAwayStore((state) => state.away);

export const dismissAway = () => useAwayStore.setState({ away: null });
