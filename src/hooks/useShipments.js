/**
 * useShipments — the list of saved shipments and which one is open.
 *
 * Owns persistence for all of them. `useShipment` sits on top and works on the active
 * one, so everything it did before saved shipments existed still applies to whichever
 * is open.
 */
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { stopAutosaves, useAutosave } from './useAutosave';
import {
  RESTORED_KEY,
  STORAGE_KEYS,
  readJSON,
  readPersisted,
  removeKey,
  writeJSON,
} from '../utils/storage';
import {
  isMetaIntact,
  isShipmentIntact,
  isShipmentsIntact,
  migrateShipment,
  migrateShipments,
} from '../utils/schema';
import {
  SHIPMENT_SOFT_CAP,
  addSharedCopy,
  addShipment,
  copyShipment,
  createStore,
  getActive,
  mergeIncoming,
  metaFromRaw,
  newShipment,
  nextName,
  patchShipment,
  removeShipment,
  renameShipment,
  restoreShipment,
  selectShipment,
  serializeList,
} from '../utils/shipmentStore';
import { takeSharedCopy } from '../utils/shareLink';
import { sampleShipment } from '../utils/sampleShipment';

const readList = () =>
  migrateShipments(readPersisted(STORAGE_KEYS.shipments, isShipmentsIntact)).items.map((s) => ({
    ...s,
    meta: metaFromRaw(s.meta),
  }));

/** The one unnamed shipment kept by builds before saved shipments, if there is one. */
const readLegacy = () => {
  const items = readPersisted(STORAGE_KEYS.shipment, isShipmentIntact);
  const meta = readPersisted(STORAGE_KEYS.meta, isMetaIntact);
  if (items === null && meta === null) return [];
  return [newShipment({ items: migrateShipment(items).items, meta: metaFromRaw(meta) })];
};

const loadStore = () => {
  const saved = readList();
  const store = createStore(saved.length > 0 ? saved : readLegacy(), readJSON(STORAGE_KEYS.activeShipment));
  // "Save a copy" on a shared link ends here.
  const copy = takeSharedCopy();
  return copy ? addSharedCopy(store, copy) : store;
};

/**
 * @param {object} deps
 * @param {Function} deps.showNotice
 * @param {Function} deps.reportStorageError
 */
export function useShipments({ showNotice, reportStorageError }) {
  const [store, setStore] = useState(loadStore);
  const { list, activeId } = store;

  /** Ids known to be in storage — see `mergeIncoming`. */
  const savedIds = useRef(new Set());

  useAutosave(
    useCallback(() => {
      if (!writeJSON(STORAGE_KEYS.shipments, serializeList(list)).ok) {
        reportStorageError();
        return;
      }
      savedIds.current = new Set(list.map((s) => s.id));
      // The old single-shipment keys are only let go once their contents are safe.
      removeKey(STORAGE_KEYS.shipment);
      removeKey(STORAGE_KEYS.meta);
    }, [list, reportStorageError])
  );

  useEffect(() => {
    writeJSON(STORAGE_KEYS.activeShipment, activeId);
  }, [activeId]);

  /* Another tab saved. `newValue` is null when storage was cleared, which is a reset in
     that tab, not a reason to empty this one. */
  useEffect(() => {
    const onStorage = (e) => {
      // A backup was restored there. Everything in this tab is out of date, so start over.
      if (e.key === RESTORED_KEY && e.newValue !== null) {
        stopAutosaves();
        window.location.reload();
        return;
      }
      if (e.key !== STORAGE_KEYS.shipments || e.newValue === null) return;
      const incoming = readList();
      if (incoming.length === 0) return;
      setStore((s) => mergeIncoming(s, incoming, savedIds.current));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const patch = useCallback(
    (id, field, update) => setStore((s) => patchShipment(s, id, field, update)),
    []
  );

  const actions = useMemo(() => {
    /** Creating past the soft cap works, but says why it may stop working. */
    const add = (record, message) => {
      setStore((s) => addShipment(s, record));
      const many = list.length + 1 > SHIPMENT_SOFT_CAP;
      showNotice(
        {
          type: many ? 'error' : 'success',
          message: many ? `${list.length + 1} saved shipments` : message,
          detail: many
            ? 'The browser has limited space. Delete some you no longer need.'
            : record.name,
        },
        many ? 8000 : 2500
      );
    };

    return {
      select: (id) => setStore((s) => selectShipment(s, id)),
      create: () => add(newShipment({ name: nextName(list) }), 'New shipment started'),
      addSample: () => {
        setStore((s) => addSharedCopy(s, sampleShipment()));
        showNotice(
          { type: 'success', message: 'This is an example', detail: 'Try everything. Press New when you are ready for your own.' },
          7000
        );
      },
      duplicate: (id) => {
        const source = list.find((s) => s.id === id);
        if (source) add(copyShipment(list, source), 'Shipment duplicated');
      },
      rename: (id, name) => setStore((s) => renameShipment(s, id, name)),
      remove: (id) => {
        const index = list.findIndex((s) => s.id === id);
        if (index === -1) return;
        const record = list[index];
        const blank = newShipment();
        setStore((s) => removeShipment(s, id, blank));
        showNotice(
          {
            type: 'undo',
            message: `Deleted "${record.name}"`,
            onUndo: () => setStore((s) => restoreShipment(s, record, index, blank.id)),
          },
          6000
        );
      },
    };
  }, [list, showNotice]);

  return { shipments: list, active: getActive(store), patch, actions };
}
