import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildFullBackup, openBackup, restoreBackup, summarizeBackup } from './backup';
import { BACKUP_FORMAT, BACKUP_VERSION, LAST_BACKUP_KEY, RESTORED_KEY, STORAGE_KEYS } from './storage';

class MemoryStorage {
  constructor() { this.map = new Map(); this.limit = Infinity; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    const others = [...this.map].filter(([key]) => key !== k).reduce((n, [, x]) => n + x.length, 0);
    if (others + String(v).length > this.limit) throw new Error('quota exceeded');
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
}

let store;
beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
});

const { products, shipment, shipments, meta, company, theme } = STORAGE_KEYS;
const put = (key, value) => store.setItem(key, JSON.stringify(value));
const seed = (name) => {
  put(shipments, { v: 1, data: [{ id: 's1', name, items: [{ name: 'A' }, { name: 'B' }], meta: {} }] });
  put(products, { v: 1, data: [{ id: 'p1', name: 'Widget' }] });
  put(company, { v: 1, data: { name: `${name} Ltd` } });
};
const snapshot = () => Object.fromEntries(store.map);
const file = (over = {}) => JSON.stringify({ format: BACKUP_FORMAT, backupVersion: BACKUP_VERSION, keys: {}, ...over });

describe('round trip', () => {
  it('brings everything back exactly, replacing what is there', async () => {
    seed('Old');
    store.setItem(theme, 'dark'); // stored bare, not as JSON
    const saved = snapshot();
    const text = JSON.stringify(await buildFullBackup());

    seed('Current');
    const opened = openBackup(text);
    expect(opened.summary).toEqual({ shipments: 1, items: 2, products: 1, company: 'Old Ltd' });
    expect(await restoreBackup(opened.backup)).toEqual({ ok: true, rawDataMissing: false });

    const now = snapshot();
    expect(Number(now[RESTORED_KEY])).toBeGreaterThan(0); // other tabs are told
    delete now[RESTORED_KEY];
    expect(now).toEqual(saved);
  });

  it('leaves this browser’s own notes out of the file', async () => {
    seed('Old');
    store.setItem(LAST_BACKUP_KEY, 'x');
    store.setItem(RESTORED_KEY, '1');
    const { keys } = await buildFullBackup();
    expect(keys).not.toHaveProperty(LAST_BACKUP_KEY);
    expect(keys).not.toHaveProperty(RESTORED_KEY);
  });
});

describe('restoreBackup', () => {
  it('removes newer keys an old backup does not have, which would hide it', async () => {
    seed('Current');
    const old = openBackup(file({ keys: { [shipment]: '[{"name":"Legacy"}]', [meta]: '{"poNumber":"PO-1"}' } }));
    expect(old.summary).toMatchObject({ shipments: 1, items: 1, products: 0 });
    await restoreBackup(old.backup);
    expect(store.getItem(shipments)).toBeNull();
    expect(store.getItem(products)).toBeNull();
    expect(store.getItem(shipment)).toContain('Legacy');
  });

  it('keeps the theme when the backup has none', async () => {
    store.setItem(theme, 'dark');
    await restoreBackup(openBackup(file({ keys: { [products]: '[]' } })).backup);
    expect(store.getItem(theme)).toBe('dark');
  });

  it('puts the current data back untouched when the backup does not fit', async () => {
    seed('Current');
    const before = snapshot();
    const big = file({ keys: { [products]: '[]', [shipments]: JSON.stringify({ v: 1, data: [], pad: 'x'.repeat(5000) }) } });
    store.limit = 2000;
    expect((await restoreBackup(openBackup(big).backup)).ok).toBe(false);
    expect(snapshot()).toEqual(before);
  });

  it('says so when the original spreadsheet columns could not be stored', async () => {
    // No IndexedDB here, as in some private windows.
    const { backup } = openBackup(file({ keys: { [products]: '[]' }, rawData: { p1: { Col: 1 }, bad: 'text' } }));
    expect(await restoreBackup(backup)).toEqual({ ok: true, rawDataMissing: true });
  });
});

describe('openBackup', () => {
  it('refuses other files, and says why', () => {
    expect(openBackup('hello').error).toMatch(/JSON/);
    expect(openBackup('{"a":1}').error).toMatch(/not a CBM Calculator backup/);
    expect(openBackup(file({ keys: { [theme]: 'dark' } })).error).toMatch(/no shipments/);
  });
  it('refuses a newer backup rather than dropping what it cannot read', () => {
    expect(openBackup(file({ backupVersion: 99, keys: { [products]: '[]' } })).error).toMatch(/newer version/);
    expect(openBackup(file({ keys: { [products]: '{"v":99,"data":[]}' } })).error).toMatch(/newer version/);
  });
  it('opens one with a damaged part, counting what is readable', () => {
    const opened = openBackup(file({ keys: { [products]: '{"v":1,"data":[{"na', [company]: '{"v":1,"data":{"name":"Acme"}}' } }));
    expect(opened.ok).toBe(true);
    expect(opened.summary).toEqual({ shipments: 0, items: 0, products: 0, company: 'Acme' });
  });
});

describe('summarizeBackup', () => {
  it('reads an empty app as empty', () => {
    expect(summarizeBackup({ keys: {} })).toEqual({ shipments: 0, items: 0, products: 0, company: '' });
  });
});
