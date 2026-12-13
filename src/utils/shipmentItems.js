/**
 * Shipment line construction — the pure half of `useShipment`.
 *
 * Kept out of the hook so the rules that decide which fields survive an add or an
 * edit can be tested directly. They used to be three separate object literals, each
 * of which silently dropped the trade fields the invoice prints.
 */
import { calcCBM } from './calculations';
import { clampInt, safeNonNegative, trimFloat } from './numbers';

/** Trade fields a line inherits from its catalog product. */
export const CARRIED_TRADE_FIELDS = [
  'sku', 'hsCode', 'origin', 'marks', 'unitPrice', 'currency', 'notes',
];

/** The trade fields of `source` that hold something; blanks are left out. */
export const pickTradeFields = (source) => {
  const out = {};
  for (const field of CARRIED_TRADE_FIELDS) {
    const v = source?.[field];
    if (v !== undefined && v !== null && v !== '') out[field] = v;
  }
  return out;
};

const positive = (v) => Number(v) > 0;

/** CBM per shipper: dimensions win, a pre-calculated figure is the fallback. */
const volumeOf = (src, preset) =>
  positive(src.length) && positive(src.width) && positive(src.height)
    ? calcCBM(src.length, src.width, src.height, src.unit || 'cm')
    : Number(preset) || 0;

/** A catalog product's CBM per shipper. Imported ones hold only dimensions. */
export const productCBM = (product) => trimFloat(volumeOf(product, product?.cbmPerShipper));

/**
 * The fields the calculator form owns, as a shipment line without an id.
 *
 * @param {object} form
 * @returns {object|null} Null when the form has no usable volume.
 */
export const itemFromForm = (form) => {
  const cbmPerShipper = volumeOf(form, form.presetCBM);
  if (cbmPerShipper <= 0) return null;

  const packSize = Number(form.packSize) || 1;
  const enteredPcs = Number(form.totalPcs) || 0;
  const quantity = enteredPcs > 0 && packSize > 0 ? Math.ceil(enteredPcs / packSize) : 1;

  return {
    name: form.name || 'Custom Item',
    unit: form.unit,
    length: Number(form.length) || 0,
    width: Number(form.width) || 0,
    height: Number(form.height) || 0,
    packSize,
    netWeightPerUnit: (Number(form.netWeight) || 0) / packSize,
    grossWeightPerShipper: Number(form.grossWeight) || 0,
    cbmPerShipper,
    quantity,
    // Keep the REAL piece count (e.g. 250), not shippers × packSize (300)
    totalPcs: enteredPcs > 0 ? enteredPcs : quantity * packSize,
    packingString: form.packingString || '',
  };
};

/**
 * One shipper of a catalog product, as a shipment line without an id.
 *
 * @param {object} product
 * @returns {object|null} Null when the product has no usable volume.
 */
export const itemFromProduct = (product) => {
  // Dimensions are the source of truth: recalculate whenever they exist so a stale
  // pre-calculated cbmPerShipper can never override the real volume.
  const cbmPerShipper = volumeOf(product, product.cbmPerShipper);
  if (cbmPerShipper <= 0) return null;

  const packSize = Number(product.packSize) || 1;
  return {
    ...pickTradeFields(product),
    name: product.name || 'Imported Item',
    unit: product.unit || 'cm',
    length: Number(product.length) || 0,
    width: Number(product.width) || 0,
    height: Number(product.height) || 0,
    packSize,
    netWeightPerUnit: Number(product.netWeightPerUnit) || 0,
    grossWeightPerShipper: Number(product.grossWeightPerShipper) || 0,
    cbmPerShipper,
    quantity: 1,
    totalPcs: packSize,
    packingString: product.packingString || '',
  };
};

/**
 * Imported rows as shipment lines without ids. Rows with no usable volume are left out.
 *
 * `rawData` — every original spreadsheet column — is dropped. Nothing reads it off a
 * shipment, and a shipment is saved whole to localStorage, where it alone could use up
 * the ~5 MB there is. The catalog keeps its copy in IndexedDB instead.
 *
 * @param {Array<object>} rows - Products from the import wizard.
 * @param {number} maxQty
 * @returns {Array<object>}
 */
export const itemsFromImport = (rows, maxQty) =>
  rows.flatMap((row) => {
    const cbmPerShipper = volumeOf(row, safeNonNegative(row.cbmPerShipper));
    if (cbmPerShipper <= 0) return [];
    const packSize = clampInt(row.packSize, 1);
    const quantity = clampInt(row.quantity, 1, maxQty);
    const item = { ...row, cbmPerShipper, packSize, quantity, totalPcs: packSize * quantity };
    delete item.rawData;
    return [item];
  });

/**
 * Trade fields to inherit when a form filled from a catalog product is added.
 *
 * Only while the name still matches: once it has been retyped the goods may be
 * something else, and the wrong HS code on a customs document is worse than none.
 */
export const tradeFieldsForForm = (form, product) => {
  const norm = (s) => String(s ?? '').trim().toLowerCase();
  return product && norm(form.name) === norm(product.name) ? pickTradeFields(product) : {};
};

/** Apply an edit in place: the line keeps its id, position and trade fields. */
export const updateItem = (shipment, id, fields) =>
  shipment.map((item) => (item.id === id ? { ...item, ...fields } : item));

/**
 * Net weight per shipper, for showing in a form that will divide it back per piece.
 *
 * Trimmed of float noise only. Rounding to 2 decimals here turned 0.045 kg into 0.04
 * on the next save, so merely renaming a light product changed its weight.
 */
export const netPerShipper = (item) =>
  trimFloat((Number(item?.netWeightPerUnit) || 0) * (Number(item?.packSize) || 1));

/**
 * Shipment totals.
 *
 * Coerces per item rather than trusting the record: schema normalisation covers
 * persisted data, but items also arrive from drag-drop and the form, and a single NaN
 * here silently turns every total into NaN. Sums are trimmed because 400 × 0.07 m³ adds
 * up to 28.000000000000004, which read as over a 28 m³ container.
 */
export const computeTotals = (shipment) => {
  const sum = { cbm: 0, grossWeight: 0, netWeight: 0, shippers: 0, totalPcs: 0 };
  for (const item of shipment) {
    const qty = clampInt(item?.quantity, 1);
    const pack = clampInt(item?.packSize, 1);
    const pcs = clampInt(item?.totalPcs, 0) || pack * qty;
    sum.cbm += safeNonNegative(item?.cbmPerShipper) * qty;
    sum.grossWeight += safeNonNegative(item?.grossWeightPerShipper) * qty;
    // Net weight follows the REAL piece count so a partial last box isn't billed as
    // full (matches the form preview maths).
    sum.netWeight += safeNonNegative(item?.netWeightPerUnit) * pcs;
    sum.shippers += qty;
    sum.totalPcs += pcs;
  }
  return {
    ...sum,
    cbm: trimFloat(sum.cbm),
    grossWeight: trimFloat(sum.grossWeight),
    netWeight: trimFloat(sum.netWeight),
  };
};
