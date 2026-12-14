/**
 * Saved shipments — the pure half of `useShipments`.
 *
 * The store is `{ list, activeId }`: every saved shipment, and which one is on screen.
 * `list` is never empty, so the rest of the app always has a shipment to work on.
 * Each operation takes a store and returns a new one, or the same object when nothing
 * changed, which is what lets React skip the render and the save.
 */
import { isValidContainerType, normalizeFreightMode } from './calculations';
import { DEFAULT_COUNTRY, isValidCountry } from './countryProfiles';
import { DEFAULT_CARRIER, isValidCarrier } from './carrierProfiles';
import { normalizeLoading } from './loadPlan';
import { normalizeCosts } from './costCompare';
import { normalizeHandling } from './labels/labels';
import { safeNonNegative } from './numbers';
import { normalizeMeta, wrap } from './schema';

/** Past this many, creating another warns about browser storage. It is not a limit. */
export const SHIPMENT_SOFT_CAP = 50;

const genId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
export const genItemId = () => genId('item');

/* ══════════════════════════════════════════════════════════
   Shipment metadata
   ══════════════════════════════════════════════════════════ */

/**
 * Trade metadata the export documents read. All optional — a shipment with none of
 * them still exports, it just produces a leaner document.
 *
 * Held in one nested object rather than fifteen more top-level meta fields so the
 * setter and `ShipmentDetailsPanel` each deal with one thing.
 */
export const EMPTY_TRADE_META = {
  invoiceNo: '',
  invoiceDate: '',
  incoterm: '',
  portOfLoading: '',
  portOfDischarge: '',
  vesselFlight: '',
  marksNumbers: '',
  currency: '',
  paymentTerms: '',
  countryOfOrigin: '',
  invoiceDeclaration: '',
  notes: '',
  shipperId: '',
  consigneeId: '',
  notifyId: '',
  freightCharge: '',
  insuranceCharge: '',
  /* Filled in only for a role whose id above is `ONE_OFF_PARTY`. */
  oneOffParties: {},
};

/**
 * Persisted metadata → the shape the app works with: PO number, container, freight
 * mode, rule selections, and the trade fields nested under `trade`.
 *
 * @param {*} raw - Anything; junk yields the defaults.
 */
export const metaFromRaw = (raw) => {
  const m = normalizeMeta(raw);
  const custom = m.customContainer;

  const trade = {};
  for (const [key, empty] of Object.entries(EMPTY_TRADE_META)) trade[key] = m[key] ?? empty;

  return {
    poNumber: m.poNumber || '',
    // 'none' (LCL / loose cargo) and 'custom' are valid selections now, so this
    // guard checks the whole option set rather than only the ISO container table.
    containerType: isValidContainerType(m.containerType) ? m.containerType : '40hc',
    freightMode: normalizeFreightMode(m.freightMode),
    customContainer: {
      label: typeof custom?.label === 'string' ? custom.label : '',
      cbm: safeNonNegative(custom?.cbm),
      maxPayloadKg: safeNonNegative(custom?.maxPayloadKg),
      lengthCm: safeNonNegative(custom?.lengthCm),
      widthCm: safeNonNegative(custom?.widthCm),
      heightCm: safeNonNegative(custom?.heightCm),
    },
    /* Rule selections default to the profiles that reproduce pre-Phase-2b
       behaviour, so an existing shipment reloads with identical numbers. */
    destinationCountry: isValidCountry(m.destinationCountry)
      ? m.destinationCountry
      : DEFAULT_COUNTRY,
    carrierProfile: isValidCarrier(m.carrierProfile) ? m.carrierProfile : DEFAULT_CARRIER,
    ruleOverrides: m.ruleOverrides || {},
    loading: normalizeLoading(m.loading),
    costs: normalizeCosts(m.costs),
    handling: normalizeHandling(m.handling),
    trade,
  };
};

/** Back to the flat shape `normalizeMeta` and the document builders read. */
export const metaToRaw = ({ trade, ...meta }) => ({ ...meta, ...trade });

/* ══════════════════════════════════════════════════════════
   Records
   ══════════════════════════════════════════════════════════ */

/** A new shipment record. Blank unless given contents. */
export const newShipment = ({ name = 'Shipment 1', items = [], meta = metaFromRaw(null) } = {}) => {
  const now = Date.now();
  return { id: genId('shipment'), name, createdAt: now, updatedAt: now, items, meta };
};

const hasName = (list, name) =>
  list.some((s) => s.name.toLowerCase() === name.toLowerCase());

/** The first free "Shipment N". */
export const nextName = (list) => {
  let n = list.length + 1;
  while (hasName(list, `Shipment ${n}`)) n++;
  return `Shipment ${n}`;
};

/** "Acme" → "Acme (copy)" → "Acme (copy 2)", whichever of the two was duplicated. */
export const copyName = (list, name) => {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, '');
  let candidate = `${base} (copy)`;
  for (let n = 2; hasName(list, candidate); n++) candidate = `${base} (copy ${n})`;
  return candidate;
};

/* ══════════════════════════════════════════════════════════
   Operations
   ══════════════════════════════════════════════════════════ */

export const getActive = (store) =>
  store.list.find((s) => s.id === store.activeId) || store.list[0];

/** Build a store around loaded records, starting a blank shipment if there are none. */
export const createStore = (list, activeId) => {
  const full = list.length > 0 ? list : [newShipment()];
  return {
    list: full,
    activeId: full.some((s) => s.id === activeId) ? activeId : full[0].id,
  };
};

/**
 * Update `items` or `meta` of one shipment.
 *
 * Addressed by id rather than "the active one": an Undo pressed after switching away
 * must put the item back where it came from, not into whatever is open now.
 *
 * @param {object} store
 * @param {string} id
 * @param {'items'|'meta'} field
 * @param {Function|*} update - New value, or a function of the current one.
 */
export const patchShipment = (store, id, field, update) => {
  const target = store.list.find((s) => s.id === id);
  if (!target) return store;
  const value = typeof update === 'function' ? update(target[field]) : update;
  if (value === target[field]) return store;
  const next = { ...target, [field]: value, updatedAt: Date.now() };
  return { ...store, list: store.list.map((s) => (s === target ? next : s)) };
};

export const selectShipment = (store, id) =>
  store.activeId === id || !store.list.some((s) => s.id === id)
    ? store
    : { ...store, activeId: id };

/** Add a record and open it. */
export const addShipment = (store, record) => ({
  list: [...store.list, record],
  activeId: record.id,
});

/**
 * A copy of a shipment under a new name.
 *
 * Lines get fresh ids. The invoice number and date are cleared: two shipments must not
 * go out under one invoice number because the second began as a copy of the first.
 */
export const copyShipment = (list, source) =>
  newShipment({
    name: copyName(list, source.name),
    items: source.items.map((item) => ({ ...item, id: genItemId() })),
    meta: {
      ...source.meta,
      trade: { ...source.meta.trade, invoiceNo: '', invoiceDate: '' },
    },
  });

/**
 * Add a shipment someone shared, and open it. It gets its own ids, and a new name if that
 * one is taken. A first-time visitor has nothing but one untouched blank shipment, which
 * gives up its place.
 *
 * @param {object} store
 * @param {{name: string, items: Array<object>, meta: object}} shared
 */
export const addSharedCopy = (store, { name, items, meta }) => {
  const [first] = store.list;
  const unused = store.list.length === 1 && first.items.length === 0 && first.updatedAt === first.createdAt;
  const used = unused ? [] : store.list;
  const clean = String(name ?? '').trim().slice(0, 80) || nextName(used);
  const record = newShipment({
    name: hasName(used, clean) ? copyName(used, clean) : clean,
    items: items.map((item) => ({ ...item, id: genItemId() })),
    meta,
  });
  return addShipment({ ...store, list: used }, record);
};

/** Rename. A blank name is ignored rather than leaving an unnamed row. */
export const renameShipment = (store, id, name) => {
  const clean = String(name ?? '').trim().slice(0, 80);
  const target = store.list.find((s) => s.id === id);
  if (!target || !clean || clean === target.name) return store;
  const next = { ...target, name: clean, updatedAt: Date.now() };
  return { ...store, list: store.list.map((s) => (s === target ? next : s)) };
};

/**
 * Delete a shipment, opening its neighbour if it was the one on screen.
 * @param {object} blank - Takes its place when it was the last one.
 */
export const removeShipment = (store, id, blank) => {
  const index = store.list.findIndex((s) => s.id === id);
  if (index === -1) return store;
  const rest = store.list.filter((s) => s.id !== id);
  const list = rest.length > 0 ? rest : [blank];
  return {
    list,
    activeId:
      store.activeId === id ? list[Math.min(index, list.length - 1)].id : store.activeId,
  };
};

/** Undo a delete: put the record back where it was and open it. */
export const restoreShipment = (store, record, index, blankId) => {
  if (store.list.some((s) => s.id === record.id)) return store;
  // Drop the stand-in for a deleted last shipment, unless it has been used since.
  const list = store.list.filter((s) => s.id !== blankId || s.updatedAt !== s.createdAt);
  list.splice(Math.min(index, list.length), 0, record);
  return { list, activeId: record.id };
};

/**
 * Take in a list another tab has just saved.
 *
 * Without this, two open tabs each held their own full list and the last one to save
 * wiped out whatever the other had created. The newer copy of each shipment wins; on a
 * tie this tab's stays, so a field being typed into is never rewritten underneath.
 *
 * @param {object} store
 * @param {Array<object>} incoming
 * @param {Set<string>} savedIds - Ids this tab knows to have been saved. One missing from
 *   `incoming` was deleted elsewhere; any other is new here and not yet saved.
 */
export const mergeIncoming = (store, incoming, savedIds) => {
  const local = new Map(store.list.map((s) => [s.id, s]));
  const merged = incoming.map((theirs) => {
    const ours = local.get(theirs.id);
    return ours && ours.updatedAt >= theirs.updatedAt ? ours : theirs;
  });
  const theirIds = new Set(incoming.map((s) => s.id));
  merged.push(...store.list.filter((s) => !theirIds.has(s.id) && !savedIds.has(s.id)));

  const same =
    merged.length === store.list.length && merged.every((s, i) => s === store.list[i]);
  return same ? store : createStore(merged, store.activeId);
};

/** The persisted form of the list. */
export const serializeList = (list) =>
  wrap(list.map((s) => ({ ...s, meta: metaToRaw(s.meta) })));
