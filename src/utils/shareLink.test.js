import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  LONG_LINK, buildShareLink, fromShared, isShareHash, leaveSharedCopy, readShareHash, takeSharedCopy, toShared,
} from './shareLink';
import { metaFromRaw } from './shipmentStore';
import { normalizeShipmentItem } from './schema';
import { computeTotals } from './shipmentItems';

const PAGE = 'https://example.test/';
const hashOf = (link) => link.slice(PAGE.length);
const line = (over = {}) =>
  normalizeShipmentItem({
    id: 'a', name: 'Coffee – कॉफ़ी ☕', unit: 'cm', length: 60, width: 40, height: 30, cbmPerShipper: 0.072,
    packSize: 12, quantity: 25, totalPcs: 295, grossWeightPerShipper: 12.5, netWeightPerUnit: 0.95,
    sku: 'CB-1', hsCode: '090121', unitPrice: 4.25, notes: 'secret note', marks: 'secret marks', ...over,
  });
const secretMeta = metaFromRaw({
  poNumber: 'PO-7', containerType: '20ft', destinationCountry: 'US',
  loading: { pallet: 'euro', palletHeightCm: 150, palletMaxKg: 800, stackPallets: true },
  ruleOverrides: { payloadKg: 20000, divisorCm3PerKg: 4321 },
  notes: 'secret terms', invoiceNo: 'secret-inv', freightCharge: 98765, consigneeId: 'secret-id',
  oneOffParties: { consignee: { name: 'secret buyer', taxId: 'secret-tax' } },
  costs: { currency: 'USD', ocean_lcl: { rate: 7777 } },
});
const args = (over = {}) => ({ items: [line()], meta: secretMeta, title: 'Spring order', from: 'Acme', ...over });
const roundTrip = async (a) => (await readShareHash(hashOf(await buildShareLink(a, PAGE)))).shared;

describe('a shared link', () => {
  it('opens to the same shipment', async () => {
    const back = await roundTrip(args());
    expect(back).toMatchObject({ title: 'Spring order', from: 'Acme', hasPrices: false });
    expect(computeTotals(back.items)).toEqual(computeTotals([line()]));
    expect(back.items[0]).toMatchObject({ name: 'Coffee – कॉफ़ी ☕', sku: 'CB-1', totalPcs: 295, packSize: 12 });
    expect(back.meta).toMatchObject({
      poNumber: 'PO-7', containerType: '20ft', destinationCountry: 'US', loading: secretMeta.loading,
    });
    expect(back.meta.ruleOverrides).toEqual({ payloadKg: 20000 });
  });

  it('keeps units, loading rules, and lines known only by volume', async () => {
    const back = await roundTrip(args({
      items: [
        line({ unit: 'inches', length: 20, width: 10, height: 10, cbmPerShipper: 0.032774, canTilt: true, noStack: true }),
        line({ length: 0, width: 0, height: 0, cbmPerShipper: 0.5 }),
      ],
    }));
    expect(back.items[0]).toMatchObject({ unit: 'inches', canTilt: true, noStack: true });
    expect(back.items[0].cbmPerShipper).toBeCloseTo(0.032774, 5);
    expect(back.items[1]).toMatchObject({ length: 0, cbmPerShipper: 0.5 });
  });

  it('keeps a custom container', async () => {
    const custom = { label: 'Truck', cbm: 0, maxPayloadKg: 9000, lengthCm: 720, widthCm: 240, heightCm: 230 };
    const back = await roundTrip(args({ meta: metaFromRaw({ containerType: 'custom', customContainer: custom }) }));
    expect(back.meta.customContainer).toEqual(custom);
  });

  it('includes prices only when asked', async () => {
    expect((await roundTrip(args())).items[0].unitPrice).toBeFalsy();
    const priced = await roundTrip(args({ prices: true, currency: 'INR' }));
    expect(priced).toMatchObject({ hasPrices: true, currency: 'INR' });
    expect(priced.items[0].unitPrice).toBe(4.25);
    expect(priced.meta.trade.currency).toBe('INR');
  });

  it('never carries rates, parties, notes or invoice details', () => {
    const inside = JSON.stringify(toShared(args({ prices: true, currency: 'USD' })));
    for (const word of ['secret', '7777', '98765', '4321', '090121']) expect(inside).not.toContain(word);
  });

  it('is short enough to send for an ordinary shipment', async () => {
    const items = Array.from({ length: 20 }, (_, i) => line({ name: `Product number ${i}`, length: 30 + i, cbmPerShipper: 0, quantity: 5 + i }));
    expect((await buildShareLink(args({ items }), PAGE)).length).toBeLessThan(LONG_LINK);
  });
});

describe('a bad link', () => {
  it('is recognised as a share link either way', () => {
    expect(isShareHash('#s=nonsense')).toBe(true);
    for (const h of ['', '#', '#section', null]) expect(isShareHash(h)).toBe(false);
  });

  it('survives what a chat app adds after it, and is refused when cut short', async () => {
    const hash = hashOf(await buildShareLink(args(), PAGE));
    expect((await readShareHash(`${hash}).`)).ok).toBe(true);
    for (const cut of [1, 2, 10, hash.length >> 1]) {
      expect(await readShareHash(hash.slice(0, -cut))).toEqual({ ok: false, reason: 'damaged' });
    }
    for (const junk of ['#s=', '#s=z.', '#s=z.AAAA', '#s=j.e30', '#s=q.abc']) {
      expect((await readShareHash(junk)).ok).toBe(false);
    }
  });

  it('is refused when it would unpack to something enormous', async () => {
    const link = await buildShareLink(args({ items: Array(9000).fill(line({ name: 'x'.repeat(200), sku: 'y'.repeat(150) })) }), PAGE);
    expect(link.length).toBeLessThan(100000);
    expect((await readShareHash(hashOf(link))).ok).toBe(false);
  });

  it('asks for an update when made by a newer version', async () => {
    const hash = `#s=j.${btoa(JSON.stringify({ v: 99, i: [] })).replace(/=+$/, '')}`;
    expect(await readShareHash(hash)).toEqual({ ok: false, reason: 'newer' });
  });

  it('cannot put anything but plain values into the app', () => {
    const back = fromShared({
      v: 1, n: { evil: 1 }, f: ['x'], c: 'constructor', k: 'abc', l: [{}, 'x', -1], d: '__proto__', o: 'x', u: '<b>',
      i: [[{ a: 1 }, 99, 'NaN', -5, 1e99, 'lots', -3, {}, 'x', null, {}, 'z', [], {}, 'free'], 'junk', null, {}],
    });
    expect(back.title).toBe('Shared shipment');
    expect(back.items).toHaveLength(1);
    expect(back.items[0].name).toBe('Product 1');
    expect(Number.isFinite(computeTotals(back.items).cbm)).toBe(true);
    expect(back.meta.containerType).toBe('40hc');
    expect(back.meta.destinationCountry).toBe('DEFAULT');
    expect(fromShared({ v: 1, i: [] })).toBeNull();
    for (const word of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const { meta } = fromShared({ v: 1, c: word, d: word, l: [word], i: [['X', 1, 10, 10, 10, 1]] });
      expect([meta.containerType, meta.destinationCountry, meta.loading.pallet]).toEqual(['40hc', 'DEFAULT', '']);
    }
  });
});

describe('without compression in the browser', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('still makes a link anyone can open, and explains one it cannot', async () => {
    const packed = await buildShareLink(args(), PAGE);
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    const plain = await buildShareLink(args(), PAGE);
    expect((await readShareHash(hashOf(plain))).shared.title).toBe('Spring order');
    expect(await readShareHash(hashOf(packed))).toEqual({ ok: false, reason: 'browser' });
  });
});

describe('saving a copy', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is handed over once', () => {
    const box = new Map();
    vi.stubGlobal('sessionStorage', {
      getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k),
    });
    expect(takeSharedCopy()).toBeNull();
    expect(leaveSharedCopy({ title: 'T', items: [line()], meta: secretMeta })).toBe(true);
    expect(takeSharedCopy()).toMatchObject({ name: 'T' });
    expect(takeSharedCopy()).toBeNull();
  });
  it('reports a browser with no storage', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(leaveSharedCopy({ title: 'T', items: [], meta: {} })).toBe(false);
  });
});
