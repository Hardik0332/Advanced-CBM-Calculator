/**
 * useAppMode — Basic or Advanced, remembered in this browser.
 *
 * Both show the same shipment. Basic only leaves controls out, so switching never changes
 * or deletes anything. Not part of a backup: it is about this browser, like the theme.
 */
import { useCallback, useEffect, useState } from 'react';

const MODE_KEY = 'cbm-app-mode';

/** The saved choice, or null when none was ever made. */
export const readAppMode = () => {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === 'basic' || saved === 'advanced' ? saved : null;
  } catch {
    return null;
  }
};

export const saveAppMode = (mode) => {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Full or blocked storage: the choice lasts until the page closes.
  }
};

/**
 * @param {boolean} hasData - Is anything saved here? Someone who used the app before Basic
 *   existed needs telling where the rest went; someone new does not.
 */
export function useAppMode(hasData) {
  const [mode, setMode] = useState(() => readAppMode() ?? 'basic');
  const [showIntro, setShowIntro] = useState(() => readAppMode() === null && hasData);

  // A new visitor counts as having chosen, or they would be told on their second visit.
  useEffect(() => {
    if (!showIntro && readAppMode() === null) saveAppMode('basic');
  }, [showIntro]);

  const setAppMode = useCallback((next) => {
    saveAppMode(next);
    setMode(next);
    setShowIntro(false);
  }, []);

  return { appMode: mode, basic: mode === 'basic', setAppMode, showIntro };
}
