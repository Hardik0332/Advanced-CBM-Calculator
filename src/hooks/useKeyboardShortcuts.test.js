import { describe, it, expect } from 'vitest';
import { SHORTCUTS, formatShortcut, isTyping, matchesShortcut } from './useKeyboardShortcuts';

const press = (key, mods = {}) => ({
  key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods,
});

describe('matchesShortcut', () => {
  it('accepts Ctrl or ⌘ for mod, whatever the letter case', () => {
    expect(matchesShortcut(press('e', { ctrlKey: true }), 'mod+e')).toBe(true);
    expect(matchesShortcut(press('E', { metaKey: true }), 'mod+e')).toBe(true);
    expect(matchesShortcut(press('Enter', { ctrlKey: true }), 'mod+enter')).toBe(true);
  });
  it('leaves the browser’s own combinations alone', () => {
    expect(matchesShortcut(press('I', { ctrlKey: true, shiftKey: true }), 'mod+i')).toBe(false);
    expect(matchesShortcut(press('e', { ctrlKey: true, altKey: true }), 'mod+e')).toBe(false);
    expect(matchesShortcut(press('/', { ctrlKey: true }), '/')).toBe(false);
  });
  it('needs the modifier when one is asked for', () => {
    expect(matchesShortcut(press('e'), 'mod+e')).toBe(false);
  });
  it('accepts symbols that take Shift to type', () => {
    expect(matchesShortcut(press('?', { shiftKey: true }), '?')).toBe(true);
    expect(matchesShortcut(press('/', { shiftKey: true }), '/')).toBe(true); // German layout
  });
  it('copes with a key event that has no key (autofill fires these)', () => {
    expect(matchesShortcut(press(undefined), '/')).toBe(false);
  });
});

describe('isTyping', () => {
  it('spots text fields and nothing else', () => {
    expect(['INPUT', 'TEXTAREA', 'SELECT'].map((tagName) => isTyping({ tagName }))).toEqual([true, true, true]);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: 'BUTTON' })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('formatShortcut', () => {
  it('reads naturally on each platform', () => {
    expect(formatShortcut('mod+enter', false)).toBe('Ctrl + Enter');
    expect(formatShortcut('mod+k', true)).toBe('⌘ K');
    expect(formatShortcut('?', false)).toBe('?');
  });
  it('has no two entries sharing a key', () => {
    const keys = SHORTCUTS.flatMap((s) => s.keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
