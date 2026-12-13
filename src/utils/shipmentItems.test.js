import { describe, it, expect } from 'vitest';
import {
  computeTotals,
  itemFromForm,
  itemFromProduct,
  itemsFromImport,
  netPerShipper,
  pickTradeFields,
  tradeFieldsForForm,
  updateItem,
} from './shipmentItems';

const form = {
  unit: 'cm', length: '50', width: '40', height: '30', packSize: 10,
  netWeight: 5, grossWeight: 6, name: 'Bracket', totalPcs: 25, presetCBM: 0, packingString: '',
};
const trade = { hsCode: '8471.30', unitPrice: 5, origin: 'India', sku: 'S-1' };

describe('itemFromForm', () => {
  it('derives cartons and keeps the real piece count', () => {
    expect(itemFromForm(form)).toMatchObject({
      quantity: 3, totalPcs: 25, cbmPerShipper: 0.06, netWeightPerUnit: 0.5,
    });
  });
  it('returns null without a usable volume', () => {
    expect(itemFromForm({ ...form, length: '' })).toBeNull();
    expect(itemFromForm({ ...form, length: '', presetCBM: 0.2 })).toMatchObject({ cbmPerShipper: 0.2 });
  });
});

describe('editing a line', () => {
  const shipment = [
    { id: 'a', ...itemFromForm(form), ...trade },
    { id: 'b', ...itemFromForm({ ...form, name: 'Other' }) },
  ];

  it('updates in place and keeps the trade fields', () => {
    const next = updateItem(shipment, 'a', itemFromForm({ ...form, length: '60' }));
    expect(next.map((i) => i.id)).toEqual(['a', 'b']);
    expect(next[0]).toMatchObject({ length: 60, ...trade });
    expect(next[1]).toBe(shipment[1]);
  });
});

describe('adding from the catalog', () => {
  const product = { id: 'p', name: 'Bracket', unit: 'cm', length: 50, width: 40, height: 30, packSize: 10, ...trade, marks: '' };

  it('carries the trade fields when dropped on the shipment', () => {
    const item = itemFromProduct(product);
    expect(item).toMatchObject({ quantity: 1, totalPcs: 10, ...trade });
    expect(item).not.toHaveProperty('marks');
  });
  it('carries them through the form, but not onto a renamed item', () => {
    expect(tradeFieldsForForm(form, product)).toEqual(trade);
    expect(tradeFieldsForForm({ ...form, name: 'Something else' }, product)).toEqual({});
    expect(tradeFieldsForForm(form, undefined)).toEqual({});
  });
  it('keeps a zero price but not a blank one', () => {
    expect(pickTradeFields({ unitPrice: 0, origin: '' })).toEqual({ unitPrice: 0 });
  });
});

describe('netPerShipper', () => {
  it('keeps light weights exact instead of rounding to 2 decimals', () => {
    expect(netPerShipper({ netWeightPerUnit: 0.0045, packSize: 10 })).toBe(0.045);
    expect(netPerShipper({ netWeightPerUnit: 0.1, packSize: 3 })).toBe(0.3); // not 0.30000000000000004
    expect(netPerShipper({})).toBe(0);
  });
});

describe('computeTotals', () => {
  it('does not let float noise push an exact load over the container', () => {
    expect(0.07 * 400).not.toBe(28); // the noise this guards against
    expect(computeTotals([{ cbmPerShipper: 0.07, quantity: 400 }]).cbm).toBe(28);
  });
  it('weighs real pieces, and survives junk', () => {
    const item = { packSize: 10, quantity: 3, totalPcs: 25, netWeightPerUnit: 0.5, grossWeightPerShipper: 6, cbmPerShipper: 0.06 };
    expect(computeTotals([item, { quantity: NaN }])).toEqual({
      cbm: 0.18, grossWeight: 18, netWeight: 12.5, shippers: 4, totalPcs: 26,
    });
  });
});

describe('itemsFromImport', () => {
  const row = { name: 'A', unit: 'cm', length: 50, width: 40, height: 30, packSize: 10, quantity: 3, hsCode: '0901.21', rawData: { A: 'x'.repeat(500) } };

  it('costs each row and leaves the original spreadsheet columns behind', () => {
    const [item] = itemsFromImport([row], 100);
    expect(item).toMatchObject({ cbmPerShipper: 0.06, quantity: 3, totalPcs: 30, hsCode: '0901.21' });
    expect(item).not.toHaveProperty('rawData');
    expect(row).toHaveProperty('rawData'); // the caller's row is untouched
  });
  it('drops rows with no volume and caps absurd quantities', () => {
    expect(itemsFromImport([{ name: 'no dims' }], 100)).toEqual([]);
    expect(itemsFromImport([{ ...row, quantity: 5000 }], 100)[0].quantity).toBe(100);
    expect(itemsFromImport([{ name: 'cbm only', cbmPerShipper: 0.2 }], 100)[0].cbmPerShipper).toBe(0.2);
  });
});
