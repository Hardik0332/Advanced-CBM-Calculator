/**
 * useAutosave — run `save` half a second after it last changed.
 *
 * The wait keeps typing from writing on every keystroke. It also meant that closing the
 * tab, or reloading for an update, inside that half second dropped the last edit — so a
 * save still waiting is run at once when the page is hidden or closed.
 *
 * Unmounting cancels instead of saving: after a crash, what is in memory may be the very
 * thing that caused it.
 *
 * @param {() => void} save - From `useCallback`; its identity says the data has changed.
 */
import { useEffect } from 'react';

const DELAY_MS = 500;

/** Saves currently waiting, one per mounted hook at most. */
const waiting = new Set();
let stopped = false;

/** Write anything still waiting, so a backup taken now is complete. */
export const flushAutosaves = () => [...waiting].forEach((run) => run());

/**
 * Stop saving until the page reloads. Called around a restore: from then on what is in
 * memory is the old data, and the save that runs as the page closes would write it back.
 *
 * @returns {() => void} Resumes, for when the restore fails and the page carries on.
 */
export const stopAutosaves = () => {
  stopped = true;
  return () => {
    stopped = false;
  };
};

export function useAutosave(save) {
  useEffect(() => {
    let timer = null;
    const run = () => {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      waiting.delete(run);
      if (!stopped) save();
    };
    // Phones often discard a background tab without ever firing `pagehide`.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') run();
    };

    timer = setTimeout(run, DELAY_MS);
    waiting.add(run);
    window.addEventListener('pagehide', run);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      timer = null;
      waiting.delete(run);
      window.removeEventListener('pagehide', run);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [save]);
}
