import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAppMode, saveAppMode } from './useAppMode';

const withStorage = (saved) => {
  const store = new Map(saved ? [['cbm-app-mode', saved]] : []);
  vi.stubGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  });
};

afterEach(() => vi.unstubAllGlobals());

describe('saved Basic or Advanced choice', () => {
  it('reads back what was saved', () => {
    withStorage();
    saveAppMode('advanced');
    expect(readAppMode()).toBe('advanced');
  });

  it('knows when no usable choice was made', () => {
    withStorage();
    expect(readAppMode()).toBeNull();
    withStorage('expert');
    expect(readAppMode()).toBeNull();
  });

  it('does not throw when storage is blocked', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(readAppMode()).toBeNull();
    expect(() => saveAppMode('basic')).not.toThrow();
  });
});
