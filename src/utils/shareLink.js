/**
 * A shipment inside a link.
 *
 * There is no server to keep it on, so the link carries the whole shipment, compressed, after
 * the `#`. Browsers never send that part to the website, so nobody but the people holding the
 * link can read it. It also means a link is a copy of that moment: it cannot be updated or
 * taken back.
 *
 * What goes in is listed here field by field rather than copied from the shipment, so that a
 * field added to the app later stays private until someone decides otherwise. Freight rates,
 * parties, tax numbers and notes are never included.
 *
 * Reading one treats it as hostile: anyone can write a link. Sizes are capped before anything
 * is unpacked, and the contents go through the same checks as data read from storage.
 */
import { calcCBM } from './calculations';
import { trimFloat } from './numbers';
import { VALID_UNITS, normalizeShipmentItem } from './schema';
import { metaFromRaw } from './shipmentStore';
import { CURRENCY_OPTIONS } from './numberToWords';

const PREFIX = '#s=';
const VERSION = 1;

/** Mail and chat apps start to cut or break links somewhere past this. */
export const LONG_LINK = 2000;
/** Past this a link is not worth having. */
export const MAX_LINK = 16000;

const MAX_UNPACKED = 2_000_000; // bytes
const MAX_ITEMS = 2000;
const MAX_TEXT = 200;

/* The order of a line inside the link. Only ever add to the end: old links must still open. */
const FIELDS = [
  'name', 'unit', 'length', 'width', 'height', 'quantity', 'packSize', 'totalPcs',
  'grossWeightPerShipper', 'netWeightPerUnit', 'cbmPerShipper', 'rules', 'sku', 'packingString', 'unitPrice',
];
const CAN_TILT = 1;
const NO_STACK = 2;

/** Overrides that change how much a container may carry. The rest concern freight rates. */
const PAYLOAD_RULES = ['payloadKg', 'roadMaxGvwKg', 'tractorKg', 'chassisKg', 'tareKg'];

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, MAX_TEXT) : '');
const number = (v) => trimFloat(Number(v) || 0, 6);

/* ══════════════════════════════════════════════════════════
   Shipment ⇄ the compact form inside the link
   ══════════════════════════════════════════════════════════ */

const packLine = (item, prices) => {
  const pack = number(item.packSize) || 1;
  const sized = item.length > 0 && item.width > 0 && item.height > 0;
  const fromSize = sized ? calcCBM(item.length, item.width, item.height, item.unit) : 0;
  const values = {
    name: text(item.name),
    unit: Math.max(0, VALID_UNITS.indexOf(item.unit || 'cm')),
    length: number(item.length),
    width: number(item.width),
    height: number(item.height),
    quantity: number(item.quantity),
    packSize: pack,
    // Left out where the app would work out the same figure by itself.
    totalPcs: number(item.totalPcs) === pack * number(item.quantity) ? 0 : number(item.totalPcs),
    grossWeightPerShipper: number(item.grossWeightPerShipper),
    netWeightPerUnit: number(item.netWeightPerUnit),
    cbmPerShipper: Math.abs(fromSize - number(item.cbmPerShipper)) < 1e-6 ? 0 : number(item.cbmPerShipper),
    rules: (item.canTilt === true ? CAN_TILT : 0) + (item.noStack === true ? NO_STACK : 0),
    sku: text(item.sku),
    packingString: text(item.packingString),
    unitPrice: prices ? number(item.unitPrice) : 0,
  };
  const line = FIELDS.map((f) => values[f] || 0);
  while (line.length > 1 && !line.at(-1)) line.pop();
  return line;
};

const unpackLine = (line, index) => {
  if (!Array.isArray(line)) return null;
  const raw = Object.fromEntries(FIELDS.map((f, i) => [f, line[i] || 0]));
  const unit = VALID_UNITS[raw.unit] || 'cm';
  const [length, width, height] = [raw.length, raw.width, raw.height].map(number);
  const sized = length > 0 && width > 0 && height > 0;
  return normalizeShipmentItem(
    {
      id: `shared-${index}`,
      name: text(raw.name) || `Product ${index + 1}`,
      unit, length, width, height,
      quantity: raw.quantity,
      packSize: raw.packSize || 1,
      totalPcs: raw.totalPcs,
      grossWeightPerShipper: raw.grossWeightPerShipper,
      netWeightPerUnit: raw.netWeightPerUnit,
      cbmPerShipper: raw.cbmPerShipper || (sized ? calcCBM(length, width, height, unit) : 0),
      canTilt: Boolean(raw.rules & CAN_TILT),
      noStack: Boolean(raw.rules & NO_STACK),
      sku: raw.sku ? text(raw.sku) : '',
      packingString: raw.packingString ? text(raw.packingString) : '',
      unitPrice: raw.unitPrice || '',
    },
    index
  );
};

/**
 * @param {object} args
 * @param {Array<object>} args.items
 * @param {object} args.meta - The shipment's `meta`.
 * @param {string} [args.title] - What the reader sees it called.
 * @param {string} [args.from] - Who it is from.
 * @param {boolean} [args.prices] - Include unit prices.
 * @param {string} [args.currency] - Of the prices.
 */
export const toShared = ({ items, meta, title = '', from = '', prices = false, currency = '' }) => {
  const c = meta.customContainer;
  const l = meta.loading;
  const limits = Object.fromEntries(
    PAYLOAD_RULES.filter((k) => Number.isFinite(parseFloat(meta.ruleOverrides?.[k])))
      .map((k) => [k, number(meta.ruleOverrides[k])])
  );
  return {
    v: VERSION,
    n: text(title),
    ...(text(from) && { f: text(from) }),
    ...(text(meta.poNumber) && { p: text(meta.poNumber) }),
    c: meta.containerType,
    ...(meta.containerType === 'custom' && {
      k: [text(c.label), c.cbm, c.maxPayloadKg, c.lengthCm, c.widthCm, c.heightCm].map((v, i) => (i ? number(v) : v)),
    }),
    ...(l?.pallet && { l: [l.pallet, number(l.palletHeightCm), number(l.palletMaxKg), l.stackPallets ? 1 : 0] }),
    ...(meta.destinationCountry && meta.destinationCountry !== 'DEFAULT' && { d: meta.destinationCountry }),
    ...(Object.keys(limits).length > 0 && { o: limits }),
    ...(prices && { u: currency || 'USD' }),
    i: items.map((item) => packLine(item, prices)),
  };
};

/** The compact form → `{ title, from, currency, hasPrices, items, meta }`, or null for junk. */
export const fromShared = (raw) => {
  if (!isObject(raw) || !Array.isArray(raw.i)) return null;
  const items = raw.i.slice(0, MAX_ITEMS).map(unpackLine).filter(Boolean);
  if (items.length === 0) return null;
  const k = Array.isArray(raw.k) ? raw.k : [];
  const l = Array.isArray(raw.l) ? raw.l : [];
  const currency = CURRENCY_OPTIONS.includes(raw.u) ? raw.u : 'USD';
  const hasPrices = Boolean(raw.u) && items.some((i) => i.unitPrice > 0);
  return {
    title: text(raw.n) || 'Shared shipment',
    from: text(raw.f),
    currency,
    hasPrices,
    items,
    meta: metaFromRaw({
      poNumber: text(raw.p),
      containerType: raw.c,
      customContainer: { label: text(k[0]), cbm: k[1], maxPayloadKg: k[2], lengthCm: k[3], widthCm: k[4], heightCm: k[5] },
      loading: { pallet: l[0], palletHeightCm: l[1], palletMaxKg: l[2], stackPallets: l[3] === 1 },
      destinationCountry: raw.d,
      ruleOverrides: isObject(raw.o) ? Object.fromEntries(PAYLOAD_RULES.map((f) => [f, raw.o[f]])) : {},
      ...(hasPrices && { currency }),
    }),
  };
};

/* ══════════════════════════════════════════════════════════
   Compact form ⇄ text that is safe in a link
   ══════════════════════════════════════════════════════════ */

const toBase64Url = (bytes) => {
  let s = '';
  // In pieces: spreading a large array into one call overflows the stack.
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Run bytes through a (de)compressor, giving up once more than `limit` bytes come out. */
const through = async (bytes, stream, limit = Infinity) => {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw new Error('too large');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/**
 * Build a link.
 *
 * @param {object} args - As for `toShared`.
 * @param {string} page - The address of the app, without any `#`.
 * @returns {Promise<string>}
 */
export const buildShareLink = async (args, page) => {
  const bytes = new TextEncoder().encode(JSON.stringify(toShared(args)));
  // `deflate` rather than `deflate-raw`: it ends in a checksum, so a cut link is noticed.
  return typeof CompressionStream === 'function'
    ? `${page}${PREFIX}z.${toBase64Url(await through(bytes, new CompressionStream('deflate')))}`
    : `${page}${PREFIX}j.${toBase64Url(bytes)}`;
};

/** Does this address hold a shared shipment, readable or not? */
export const isShareHash = (hash) => String(hash || '').startsWith(PREFIX);

/**
 * Read a shared shipment out of the part of an address after the page.
 *
 * @param {string} hash
 * @returns {Promise<{ok: true, shared: object} | {ok: false, reason: 'damaged'|'newer'|'browser'}>}
 */
export const readShareHash = async (hash) => {
  // Only what can belong to the link: chat apps like to hand over the full stop after it too.
  const [, kind, data] = /^#s=([zj])\.([\w-]+)/.exec(String(hash || '')) || [];
  if (!data) return { ok: false, reason: 'damaged' };
  if (kind === 'z' && typeof DecompressionStream !== 'function') return { ok: false, reason: 'browser' };
  try {
    const bytes = fromBase64Url(data);
    const plain = kind === 'z' ? await through(bytes, new DecompressionStream('deflate'), MAX_UNPACKED) : bytes;
    if (plain.length > MAX_UNPACKED) return { ok: false, reason: 'damaged' };
    const raw = JSON.parse(new TextDecoder().decode(plain));
    if (raw?.v > VERSION) return { ok: false, reason: 'newer' };
    const shared = fromShared(raw);
    return shared ? { ok: true, shared } : { ok: false, reason: 'damaged' };
  } catch {
    return { ok: false, reason: 'damaged' };
  }
};

/* ══════════════════════════════════════════════════════════
   Keeping a copy
   ══════════════════════════════════════════════════════════ */

/* The page showing a link has nothing to do with saved data. To keep a copy it leaves the
   shipment here, for this tab only, and opens the app, which adds it like any other. */
const HANDOVER_KEY = 'cbm-shared-copy';

/** @returns {boolean} False when the browser allows no storage. */
export const leaveSharedCopy = ({ title, items, meta }) => {
  try {
    sessionStorage.setItem(HANDOVER_KEY, JSON.stringify({ name: title, items, meta }));
    return true;
  } catch {
    return false;
  }
};

/** @returns {{name: string, items: Array, meta: object}|null} Once only. */
export const takeSharedCopy = () => {
  try {
    const copy = JSON.parse(sessionStorage.getItem(HANDOVER_KEY));
    sessionStorage.removeItem(HANDOVER_KEY);
    return isObject(copy) && Array.isArray(copy.items) ? copy : null;
  } catch {
    return null;
  }
};
