import { describe, it, expect } from 'vitest';
import {
  addSharedCopy,
  addShipment,
  copyName,
  copyShipment,
  createStore,
  getActive,
  mergeIncoming,
  metaFromRaw,
  metaToRaw,
  newShipment,
  nextName,
  patchShipment,
  removeShipment,
  renameShipment,
  restoreShipment,
  selectShipment,
  serializeList,
} from './shipmentStore';
import { migrateShipments } from './schema';

const rec = (id, over = {}) => ({
  ...newShipment({ name: id.toUpperCase() }), id, createdAt: 1, updatedAt: 1, ...over,
});
const ids = (store) => store.list.map((s) => s.id);
const abc = (active = 'a') => createStore([rec('a'), rec('b'), rec('c')], active);

describe('createStore', () => {
  it('always has a shipment open', () => {
    const fresh = createStore([], null);
    expect(fresh.list).toHaveLength(1);
    expect(getActive(fresh).name).toBe('Shipment 1');
    expect(abc('missing').activeId).toBe('a');
    expect(abc('c').activeId).toBe('c');
  });
});

describe('loading settings', () => {
  it('survive saving and loading, with the rules of each line', () => {
    const meta = metaFromRaw({
      containerType: 'custom',
      customContainer: { lengthCm: 1360, widthCm: 248, heightCm: 270 },
      loading: { pallet: 'euro', palletHeightCm: '160', palletMaxKg: 800, stackPallets: true },
    });
    const items = [
      { id: 'x', name: 'X', quantity: 1, canTilt: true, noStack: true },
      { id: 'y', name: 'Y', quantity: 1, canTilt: false },
    ];
    const saved = JSON.parse(JSON.stringify(serializeList([rec('a', { items, meta: metaToRaw(meta) })])));
    const [back] = migrateShipments(saved).items;
    expect(back.items[0]).toMatchObject({ canTilt: true, noStack: true });
    expect(back.items[1].canTilt).not.toBe(true);
    const again = metaFromRaw(back.meta);
    expect(again.loading).toEqual({ pallet: 'euro', palletHeightCm: 160, palletMaxKg: 800, stackPallets: true });
    expect(again.customContainer).toMatchObject({ lengthCm: 1360, widthCm: 248, heightCm: 270 });
  });

  it('keep freight rates, blank ones still blank', () => {
    const costs = { currency: 'INR', ocean_fcl: { '40hc': '2500' }, air: { rate: 3.2, fuel: 0 } };
    const saved = JSON.parse(JSON.stringify(serializeList([rec('a', { meta: metaFromRaw({ costs }) })])));
    const again = metaFromRaw(migrateShipments(saved).items[0].meta).costs;
    expect(again).toMatchObject({
      currency: 'INR', ocean_fcl: { '40hc': 2500, '20ft': '' }, air: { rate: 3.2, fuel: 0, min: '' },
    });
  });

  it('keep the handling marks, and only real ones', () => {
    const saved = JSON.parse(JSON.stringify(serializeList([rec('a', { meta: metaFromRaw({ handling: ['dry', 'x', 'up'] }) })])));
    expect(metaFromRaw(migrateShipments(saved).items[0].meta).handling).toEqual(['up', 'dry']);
    expect(metaFromRaw(null).handling).toEqual([]);
  });

  it('default to loose cartons for shipments saved before they existed', () => {
    expect(metaFromRaw(null).loading.pallet).toBe('');
  });
});

describe('names', () => {
  it('picks a free number', () => {
    expect(nextName([rec('a', { name: 'Shipment 1' })])).toBe('Shipment 2');
    expect(nextName([rec('a', { name: 'shipment 2' })])).toBe('Shipment 3');
  });
  it('numbers copies without stacking suffixes', () => {
    const list = [rec('a', { name: 'Acme' })];
    expect(copyName(list, 'Acme')).toBe('Acme (copy)');
    list.push(rec('b', { name: 'Acme (copy)' }));
    expect(copyName(list, 'Acme')).toBe('Acme (copy 2)');
    expect(copyName(list, 'Acme (copy)')).toBe('Acme (copy 2)');
  });
});

describe('patchShipment', () => {
  it('changes the shipment it is told to, whichever is open', () => {
    const next = patchShipment(abc('a'), 'b', 'items', (items) => [...items, { id: 'x' }]);
    expect(next.list[1].items).toEqual([{ id: 'x' }]);
    expect(next.list[1].updatedAt).toBeGreaterThan(1);
    expect(next.list[0].items).toEqual([]);
    expect(next.activeId).toBe('a');
  });
  it('is a no-op for a deleted shipment or an unchanged value', () => {
    const store = abc();
    expect(patchShipment(store, 'gone', 'items', [])).toBe(store);
    expect(patchShipment(store, 'a', 'items', (i) => i)).toBe(store);
  });
});

describe('addSharedCopy', () => {
  const shared = { name: 'Acme', items: [{ id: 'shared-0', name: 'X', quantity: 2 }], meta: metaFromRaw(null) };
  it('takes the place of a first visit’s blank shipment', () => {
    const next = addSharedCopy(createStore([], null), shared);
    expect(next.list.map((s) => s.name)).toEqual(['Acme']);
    expect(getActive(next).items[0].id).not.toBe('shared-0');
  });
  it('never replaces or renames anything the person has', () => {
    const mine = createStore([rec('a', { name: 'acme', updatedAt: 2 }), rec('b')], 'b');
    const next = addSharedCopy(mine, shared);
    expect(next.list.slice(0, 2)).toEqual(mine.list);
    expect(getActive(next).name).toBe('Acme (copy)');
  });
});

describe('select, add, rename', () => {
  it('switches only to a shipment that exists', () => {
    const store = abc('a');
    expect(selectShipment(store, 'b').activeId).toBe('b');
    expect(selectShipment(store, 'gone')).toBe(store);
  });
  it('opens what it adds', () => {
    const next = addShipment(abc(), rec('d'));
    expect([ids(next), next.activeId]).toEqual([['a', 'b', 'c', 'd'], 'd']);
  });
  it('trims a new name and ignores a blank one', () => {
    const store = abc();
    expect(renameShipment(store, 'a', '  Acme  ').list[0].name).toBe('Acme');
    expect(renameShipment(store, 'a', '   ')).toBe(store);
  });
});

describe('copyShipment', () => {
  it('copies the cargo and settings under new ids, without the invoice number', () => {
    const source = rec('a', {
      name: 'Acme',
      items: [{ id: 'i1', name: 'Box', hsCode: '0901.21' }],
      meta: metaFromRaw({ poNumber: 'PO-1', invoiceNo: 'INV-9', invoiceDate: '2026-01-01', incoterm: 'FOB' }),
    });
    const copy = copyShipment([source], source);
    expect(copy).toMatchObject({ name: 'Acme (copy)', meta: { poNumber: 'PO-1', trade: { incoterm: 'FOB', invoiceNo: '', invoiceDate: '' } } });
    expect(copy.items[0]).toMatchObject({ name: 'Box', hsCode: '0901.21' });
    expect(copy.items[0].id).not.toBe('i1');
    expect(copy.id).not.toBe('a');
    expect(source.meta.trade.invoiceNo).toBe('INV-9');
  });
});

describe('remove and undo', () => {
  it('opens the neighbour, and undo puts it back in place and open', () => {
    const store = abc('b');
    const removed = removeShipment(store, 'b', newShipment());
    expect([ids(removed), removed.activeId]).toEqual([['a', 'c'], 'c']);
    const back = restoreShipment(removed, store.list[1], 1, 'unused');
    expect([ids(back), back.activeId]).toEqual([['a', 'b', 'c'], 'b']);
  });
  it('leaves the open shipment alone when another is deleted', () => {
    expect(removeShipment(abc('a'), 'c', newShipment()).activeId).toBe('a');
  });
  it('replaces the last one with a blank, which undo takes away again', () => {
    const store = createStore([rec('a')], 'a');
    const blank = newShipment();
    const removed = removeShipment(store, 'a', blank);
    expect(removed.list).toEqual([blank]);
    expect(ids(restoreShipment(removed, store.list[0], 0, blank.id))).toEqual(['a']);
  });
  it('keeps the blank if it was used before the undo', () => {
    const store = createStore([rec('a')], 'a');
    const blank = rec('blank');
    const used = patchShipment(removeShipment(store, 'a', blank), 'blank', 'items', [{ id: 'x' }]);
    expect(ids(restoreShipment(used, store.list[0], 0, 'blank'))).toEqual(['a', 'blank']);
  });
});

describe('mergeIncoming (another tab saved)', () => {
  const saved = new Set(['a', 'b', 'c']);

  it('takes new and newer shipments and drops ones deleted there', () => {
    const next = mergeIncoming(abc('a'), [rec('a', { updatedAt: 9, name: 'Newer' }), rec('c'), rec('d')], saved);
    expect(ids(next)).toEqual(['a', 'c', 'd']);
    expect(next.list[0].name).toBe('Newer');
    expect(next.activeId).toBe('a');
  });
  it('keeps this tab’s newer edits and unsaved new shipments', () => {
    const store = addShipment(patchShipment(abc('a'), 'a', 'items', [{ id: 'x' }]), rec('mine'));
    const next = mergeIncoming(store, [rec('a'), rec('b'), rec('c')], saved);
    expect(next.list[0].items).toEqual([{ id: 'x' }]);
    expect(ids(next)).toContain('mine');
  });
  it('changes nothing for an equal list, so two tabs cannot ping-pong', () => {
    const store = abc();
    expect(mergeIncoming(store, [rec('a'), rec('b'), rec('c')], saved)).toBe(store);
  });
  it('moves on when the open shipment was deleted elsewhere', () => {
    expect(mergeIncoming(abc('b'), [rec('a')], saved).activeId).toBe('a');
  });
});

describe('persistence round-trip', () => {
  it('reloads exactly what was saved', () => {
    const meta = metaFromRaw({ poNumber: 'PO-7', freightMode: 'air', invoiceNo: 'INV-1', ruleOverrides: { payloadKg: 100 } });
    const [saved] = JSON.parse(JSON.stringify(serializeList([rec('a', { meta })]))).data;
    expect(saved.meta.invoiceNo).toBe('INV-1'); // flat, as the document builders read it
    const [loaded] = migrateShipments({ v: 1, data: [saved] }).items;
    expect(metaFromRaw(loaded.meta)).toEqual(meta);
    expect(metaToRaw(meta)).not.toHaveProperty('trade');
  });
});

describe('one-off parties', () => {
  it('survive saving, tidied and limited to real roles', () => {
    const meta = metaFromRaw({
      consigneeId: 'one-off',
      oneOffParties: { consignee: { name: ' Buyer GmbH ', address: 'Hamburg' }, other: { name: 'x' }, notify: 'junk' },
    });
    expect(meta.trade.oneOffParties).toEqual({
      consignee: { name: 'Buyer GmbH', address: 'Hamburg', contact: '', taxId: '' },
    });
    expect(metaFromRaw(metaToRaw(meta))).toEqual(meta);
    expect(metaFromRaw(null).trade.oneOffParties).toEqual({});
  });
});
