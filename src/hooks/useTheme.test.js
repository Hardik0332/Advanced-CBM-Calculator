import { describe, it, expect, afterEach, vi } from 'vitest';
import { readTheme, saveTheme } from './useTheme';

const blocked = () => {
  throw new Error('storage is blocked');
};

const withStorage = (saved) => {
  const store = new Map(saved ? [['cbm-theme', saved]] : []);
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  });
};

afterEach(() => vi.unstubAllGlobals());

describe('saved theme', () => {
  it('reads back what was saved', () => {
    withStorage();
    saveTheme('dark');
    expect(readTheme()).toBe('dark');
  });

  it('follows the system when nothing usable is saved', () => {
    withStorage();
    expect(readTheme()).toBe('system');
    withStorage('purple');
    expect(readTheme()).toBe('system');
  });

  it('does not throw when storage is blocked or full', () => {
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(readTheme()).toBe('system');
    expect(() => saveTheme('dark')).not.toThrow();
  });
});
