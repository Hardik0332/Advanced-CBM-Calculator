/**
 * Carton labels: what each one says, how many there are, and what they are printed on.
 * `labelLayout.js` arranges one; the screen and the PDF both draw that.
 */
import { clampInt, trimFloat } from '../numbers';
import { canEncode } from './code128';

/** More than this in one file is slow to make and no printer is fed that many at once. */
export const MAX_LABELS = 2000;

const IN = 25.4;
/** One label per page, as label printers want. Millimetres. */
const roll = (w, h) => ({ page: [w, h], cols: 1, rows: 1, left: 0, top: 0, w, h, gapX: 0, gapY: 0 });
/** Plain paper, cut by hand along the lines. */
const cut = (page, cols, rows) => ({
  page, cols, rows, left: 0, top: 0, w: page[0] / cols, h: page[1] / rows, gapX: 0, gapY: 0, cut: true,
});
const A4 = [210, 297];
const LETTER = [8.5 * IN, 11 * IN];

export const LABEL_SIZES = {
  '100x150': { group: 'Label printer', label: '100 × 150 mm', ...roll(100, 150) },
  '4x6': { group: 'Label printer', label: '4 × 6 in', ...roll(4 * IN, 6 * IN) },
  '100x100': { group: 'Label printer', label: '100 × 100 mm', ...roll(100, 100) },
  'a4-2': { group: 'A4 paper', label: '2 per page, cut by hand', ...cut(A4, 1, 2) },
  'a4-4': { group: 'A4 paper', label: '4 per page, cut by hand', ...cut(A4, 2, 2) },
  'a4-8': {
    group: 'A4 paper', label: '8 stickers per sheet, 99.1 × 67.7 mm (such as Avery L7165)',
    page: A4, cols: 2, rows: 4, left: 4.65, top: 13.1, w: 99.1, h: 67.7, gapX: 2.5, gapY: 0,
  },
  'letter-2': { group: 'Letter paper', label: '2 per page, cut by hand', ...cut(LETTER, 1, 2) },
  'letter-4': { group: 'Letter paper', label: '4 per page, cut by hand', ...cut(LETTER, 2, 2) },
  'letter-6': {
    group: 'Letter paper', label: '6 stickers per sheet, 4 × 3⅓ in (such as Avery 5164)',
    page: LETTER, cols: 2, rows: 3, left: 0.15625 * IN, top: 0.5 * IN, w: 4 * IN, h: (10 / 3) * IN,
    gapX: 0.1875 * IN, gapY: 0,
  },
};
export const perSheet = (size) => size.cols * size.rows;

/** Handling marks, as on the side of every export carton. */
export const HANDLING = {
  up: 'This way up',
  fragile: 'Fragile',
  dry: 'Keep dry',
  nostack: 'Do not stack',
};
export const normalizeHandling = (raw) =>
  Object.keys(HANDLING).filter((key) => Array.isArray(raw) && raw.includes(key));

export const FIELDS = {
  to: 'Buyer',
  address: 'Buyer’s address',
  from: 'Your company',
  weights: 'Weights',
  size: 'Carton size',
  origin: 'Country of origin',
  marks: 'Shipping marks',
};

export const DEFAULT_LABELS = {
  size: '100x150',
  copies: 1,
  numbering: 'shipment', // or 'product'
  barcode: 'carton', // or 'sku', 'none'
  show: { to: true, address: false, from: true, weights: true, size: true, origin: true, marks: true },
};

/** Anything → usable settings. They are kept between visits, so may be old or edited. */
export const normalizeLabels = (raw) => ({
  size: Object.hasOwn(LABEL_SIZES, raw?.size ?? '') ? raw.size : DEFAULT_LABELS.size,
  copies: clampInt(raw?.copies ?? 1, 1, 10),
  numbering: raw?.numbering === 'product' ? 'product' : 'shipment',
  barcode: ['sku', 'none'].includes(raw?.barcode) ? raw.barcode : 'carton',
  show: Object.fromEntries(
    Object.keys(FIELDS).map((f) => [f, typeof raw?.show?.[f] === 'boolean' ? raw.show[f] : DEFAULT_LABELS.show[f]])
  ),
});

const text = (v) => String(v ?? '').trim();
const number = (v) => String(trimFloat(Number(v) || 0, 3));

/** Pieces in the last carton when it is not full, otherwise null. */
const shortLast = (r) => {
  const last = r.totalPcs - (r.quantity - 1) * r.packSize;
  return last > 0 && last < r.packSize ? last : null;
};

/**
 * Every product's run of carton numbers, as the packing list prints them.
 * @param {Array<object>} records - From `buildExportContext`.
 * @returns {{total: number, runs: Array<{record: object, first: number, last: number}>}}
 */
export const numberCartons = (records) => {
  const runs = records.map((record) => ({ record, first: record.cartonFirst, last: record.cartonLast }));
  return { total: runs.at(-1)?.last ?? 0, runs };
};

const originLine = (origin) => {
  if (!origin) return '';
  if (/^made in\b/i.test(origin)) return origin.toUpperCase();
  // A country code or another script would read oddly after "Made in".
  return /^[a-z][a-z .'-]{3,}$/i.test(origin) ? `MADE IN ${origin.toUpperCase()}` : `ORIGIN: ${origin}`;
};

/** PO numbers as they can go in a barcode: "PO 7/A" → "PO-7/A". */
const codeRef = (po) => text(po).toUpperCase().replace(/\s+/g, '-');

/**
 * What the label of carton `n` says.
 *
 * @param {object} ctx - From `buildExportContext`.
 * @param {{total: number, runs: Array<object>}} numbered
 * @param {number} n - Counted through the whole shipment, whatever is printed.
 * @param {object} settings - See `DEFAULT_LABELS`.
 * @param {string[]} handling
 */
export const labelFor = (ctx, numbered, n, settings, handling) => {
  const run = numbered.runs.find((r) => n >= r.first && n <= r.last);
  if (!run) return null;
  const { record: r, first, last } = run;
  const { show } = settings;
  const meta = ctx.meta || {};
  const pcs = (n === last && shortLast(r)) || r.packSize;
  const [number1, of] = settings.numbering === 'product' ? [n - first + 1, r.quantity] : [n, numbered.total];

  const ref = codeRef(meta.poNumber);
  // Same length on every carton, so every label is laid out alike and the codes sort.
  const padded = String(n).padStart(String(numbered.total).length, '0');
  const code = { carton: `${ref || 'CTN'}-${padded}`, sku: text(r.sku), none: '' }[settings.barcode];

  return {
    number: number1,
    of,
    to: show.to ? text(ctx.consignee?.name) : '',
    address: show.to && show.address ? text(ctx.consignee?.address).replace(/\s*\r?\n\s*/g, ', ') : '',
    port: show.to ? text(meta.portOfDischarge) : '',
    from: show.from ? text(ctx.shipper?.name) : '',
    po: text(meta.poNumber),
    product: r.name,
    sku: text(r.sku),
    facts: [
      ['Quantity', `${number(pcs)} PCS`],
      show.weights && r.grossPerShipper > 0 && ['Gross weight', `${number(r.grossPerShipper)} KG`],
      show.weights && r.netPerUnit > 0 && ['Net weight', `${number(r.netPerUnit * pcs)} KG`],
      show.size && r.dimsLabel && ['Size', r.dimsLabel.toUpperCase()],
    ].filter(Boolean),
    marks: show.marks ? text(r.marks) || text(meta.marksNumbers) : '',
    origin: show.origin ? originLine(text(r.origin) || text(meta.countryOfOrigin)) : '',
    // "Nothing on top" in the loading view means the same thing on the carton.
    handling: Object.keys(HANDLING).filter((h) => handling.includes(h) || (h === 'nostack' && r.noStack)),
    code: canEncode(code) ? code : '',
  };
};

/** Things about these labels the person should know before printing hundreds. */
export const labelNotes = (ctx, numbered, settings) => {
  const notes = [];
  const named = (runs) => {
    const names = runs.slice(0, 3).map((r) => r.record.name).join(', ');
    return runs.length > 3 ? `${names} and ${runs.length - 3} more` : names;
  };
  const short = numbered.runs.filter((r) => shortLast(r.record));
  if (short.length > 0 && settings.show.weights && short.some((r) => r.record.grossPerShipper > 0)) {
    notes.push(
      `The last carton of ${named(short)} is part-filled. Its label shows the right quantity and net weight, ` +
        'but the gross weight of a full carton, as on your packing list.'
    );
  }
  if (settings.numbering === 'product' && numbered.runs.length > 1) {
    notes.push('Your packing list numbers cartons through the whole shipment, so these labels will not match it.');
  }
  if (settings.show.to && !ctx.consignee?.name) {
    notes.push('No buyer is chosen, so labels have no “To”. Choose one under Shipment & Document Details.');
  }
  if (settings.barcode === 'sku') {
    const without = numbered.runs.filter((r) => !canEncode(text(r.record.sku)));
    if (without.length > 0) notes.push(`No barcode for ${named(without)}: there is no SKU a barcode can hold.`);
  }
  if (settings.barcode === 'carton' && ctx.meta?.poNumber && !canEncode(`${codeRef(ctx.meta.poNumber)}-1`)) {
    notes.push('The PO number has letters a barcode cannot hold, so labels have no barcode.');
  }
  return notes;
};
