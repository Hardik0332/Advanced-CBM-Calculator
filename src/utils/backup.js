/**
 * Whole-app backup and restore, for the Backup screen.
 *
 * `storage.js` owns the raw read and write of each key. This adds what a person needs
 * around it: the imported spreadsheet columns kept in IndexedDB, a summary to check
 * before replacing anything, and a restore that either completes or changes nothing.
 *
 * Restoring replaces. Merging two sets of data has no right answer when both have edited
 * the same shipment, and a restore that quietly keeps some of the old data is worse than
 * one that plainly does not.
 */
import {
  BACKUP_VERSION,
  DATA_KEYS,
  RESTORED_KEY,
  STORAGE_KEYS,
  applyBackup,
  buildBackup,
  clearKeys,
  getAllRawData,
  parseBackup,
  putRawData,
} from './storage';
import {
  SCHEMA_VERSION,
  migrateProducts,
  migrateShipment,
  migrateShipments,
  normalizeCompany,
  unwrap,
} from './schema';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Everything the app holds, including the original columns of imported files. */
export const buildFullBackup = async () => ({
  ...buildBackup(),
  rawData: await getAllRawData(),
});

/** One key of a backup, parsed; null when absent or unreadable. */
const readKey = (backup, key) => {
  try {
    return JSON.parse(backup.keys[key]);
  } catch {
    return null;
  }
};

/**
 * What a backup holds, in terms a user can check against what they expect.
 * Works on files from before saved shipments too, which count as one.
 *
 * @param {object} backup
 * @returns {{shipments: number, items: number, products: number, company: string}}
 */
export const summarizeBackup = (backup) => {
  let shipments = migrateShipments(readKey(backup, STORAGE_KEYS.shipments)).items;
  if (shipments.length === 0 && backup.keys[STORAGE_KEYS.shipment] !== undefined) {
    shipments = [migrateShipment(readKey(backup, STORAGE_KEYS.shipment))];
  }
  return {
    shipments: shipments.length,
    items: shipments.reduce((n, s) => n + s.items.length, 0),
    products: migrateProducts(readKey(backup, STORAGE_KEYS.products)).items.length,
    company: normalizeCompany(unwrap(readKey(backup, STORAGE_KEYS.company)).data).name,
  };
};

/**
 * Read a chosen file. Nothing is written.
 *
 * @param {string} text
 * @returns {{ok: true, backup: object, summary: object} | {ok: false, error: string}}
 */
export const openBackup = (text) => {
  const parsed = parseBackup(text);
  if (!parsed.ok) return parsed;
  const { backup } = parsed;

  // Everything this build cannot fully understand is refused before it replaces
  // something it can.
  const newer =
    backup.backupVersion > BACKUP_VERSION ||
    DATA_KEYS.some((key) => unwrap(readKey(backup, key)).version > SCHEMA_VERSION);
  if (newer) {
    return {
      ok: false,
      error: 'This backup was made by a newer version of the app. Reload to update, then try again.',
    };
  }
  if (!DATA_KEYS.some((key) => typeof backup.keys[key] === 'string')) {
    return { ok: false, error: 'This backup has no shipments, products or company details in it.' };
  }
  return { ok: true, backup, summary: summarizeBackup(backup) };
};

/**
 * Replace the app's data with a backup. The page must be reloaded afterwards.
 *
 * All or nothing: if any part will not fit, the previous data is put back.
 *
 * @param {object} backup - From `openBackup`.
 * @returns {Promise<{ok: boolean, rawDataMissing: boolean}>} `rawDataMissing` — the
 *   original spreadsheet columns could not be stored; everything else was.
 */
export const restoreBackup = async (backup) => {
  const before = buildBackup();
  /* Cleared first, not only overwritten: a backup from before saved shipments has no
     `cbm-shipments`, and the one left behind would hide everything it restored. */
  clearKeys(DATA_KEYS);
  if (applyBackup(backup).failed > 0) {
    clearKeys(DATA_KEYS);
    applyBackup(before);
    return { ok: false, rawDataMissing: false };
  }

  /* Tells other open tabs to reload. Straight after the data and before the slower part
     below, or one of them could save what it still has in memory over the top. */
  try {
    localStorage.setItem(RESTORED_KEY, String(Date.now()));
  } catch {
    /* only matters with a second tab open */
  }

  const raw = Object.entries(isObject(backup.rawData) ? backup.rawData : {})
    .filter(([, rawData]) => isObject(rawData))
    .map(([id, rawData]) => ({ id, rawData }));
  const stored = await putRawData(raw);
  return { ok: true, rawDataMissing: stored < raw.length };
};
