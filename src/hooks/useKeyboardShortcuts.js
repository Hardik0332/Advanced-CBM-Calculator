/**
 * Keyboard shortcuts.
 *
 * Each component registers the keys for its own actions, so a shortcut runs exactly the
 * code its button does. `SHORTCUTS` is the list the help dialog prints.
 */
import { useEffect, useRef } from 'react';

const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

/** What the help dialog shows. `keys` are alternatives. */
export const SHORTCUTS = [
  { keys: ['mod+enter'], label: 'Add the form to the shipment, or save the edit' },
  { keys: ['/', 'mod+k'], label: 'Search products' },
  { keys: ['mod+i'], label: 'Import a file' },
  { keys: ['mod+e'], label: 'Export the shipment' },
  { keys: ['esc'], label: 'Close a dialog' },
  { keys: ['?'], label: 'Show this list' },
];

const KEY_NAMES = { enter: 'Enter', esc: 'Esc' };

/** `mod+k` → `Ctrl + K`, or `⌘ K` on a Mac. */
export const formatShortcut = (combo, mac = isMac()) => {
  const parts = combo.split('+').map((part) => {
    if (part === 'mod') return mac ? '⌘' : 'Ctrl';
    return KEY_NAMES[part] || part.toUpperCase();
  });
  return parts.join(mac ? ' ' : ' + ');
};

/**
 * Does a key press match a shortcut?
 *
 * `mod` is Ctrl or ⌘. Extra modifiers must be absent: Ctrl+Shift+I is the browser's
 * developer tools, not Import. Shift is allowed only for a bare symbol, because that is
 * how `?` — and on many keyboards `/` — is typed at all.
 */
export const matchesShortcut = (e, combo) => {
  const parts = combo.split('+');
  const key = parts.at(-1);
  if (e.key?.toLowerCase() !== key || e.altKey) return false;
  const mod = e.ctrlKey || e.metaKey;
  return parts.includes('mod') ? mod && !e.shiftKey : !mod;
};

/** Is the user typing somewhere a plain character belongs to the text? */
export const isTyping = (target) =>
  /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || Boolean(target?.isContentEditable);

/**
 * Run `handler` when any of `combos` is pressed.
 *
 * Ignored while a dialog is open: the page behind it is out of reach, and opening one
 * dialog on top of another by keyboard would be a surprise. Ctrl shortcuts do work from
 * inside a text box — finishing a form is when Ctrl+Enter is wanted.
 *
 * @param {string[]} combos
 * @param {(e: KeyboardEvent) => void} handler
 */
export function useShortcut(combos, handler) {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });

  const list = combos.join(' ');
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.defaultPrevented || e.repeat) return;
      const combo = list.split(' ').find((c) => matchesShortcut(e, c));
      if (!combo) return;
      if (!combo.includes('mod') && isTyping(e.target)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      latest.current(e);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [list]);
}
