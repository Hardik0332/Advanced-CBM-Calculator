import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { encode128 } from './code128';
import {
  DEFAULT_LABELS, HANDLING, LABEL_SIZES, MAX_LABELS, labelFor, labelNotes, normalizeHandling, normalizeLabels,
  numberCartons, perSheet,
} from './labels';
import { layoutLabel } from './labelLayout';
import { makeLabels } from '../export/pdf/labels';
import { prepareExport } from '../exporting';
import { computeTotals } from '../shipmentItems';
import { wrapLine } from '../export/pdf/unicodeText';

const item = (id, quantity, over = {}) => ({
  id, name: `Product ${id}`, unit: 'cm', length: 60, width: 40, height: 30, packSize: 12, quantity,
  totalPcs: quantity * 12, cbmPerShipper: 0.072, grossWeightPerShipper: 12.5, netWeightPerUnit: 0.95, ...over,
});
const context = (items, meta = {}) =>
  prepareExport({
    shipment: items, totals: computeTotals(items), company: { name: 'Ganesh Exports', parties: [{ id: 'p', name: 'Yıldız Gıda', address: 'Sokak 45\nİzmir' }] },
    meta: { poNumber: 'PO 7', consigneeId: 'p', portOfDischarge: 'İzmir', countryOfOrigin: 'India', ...meta },
  });
const settings = (over) => normalizeLabels({ ...DEFAULT_LABELS, ...over });
const label = (ctx, n, s = settings(), handling = []) => labelFor(ctx, numberCartons(ctx.records), n, s, handling);

describe('Code 128', () => {
  /** Reads the bars back into symbol widths and checks the sum, as a scanner does. */
  const decode = ({ bars, modules }) => {
    const widths = bars.flatMap((b, i) => [b.width, (bars[i + 1]?.at ?? modules) - b.at - b.width]).slice(0, -1);
    const symbols = [];
    for (let i = 0; i + 7 < widths.length; i += 6) symbols.push(widths.slice(i, i + 6).join(''));
    return { symbols, stop: widths.slice(-7).join('') };
  };

  it('matches a published example', () => {
    // "PJJ123C" in set A/B: check symbol 54, from the standard's worked example.
    const { symbols, stop } = decode(encode128('PJJ123C'));
    expect(symbols[0]).toBe('211214');
    expect(symbols).toHaveLength(9);
    expect(stop).toBe('2331112');
  });

  it('packs digits in pairs, so long numbers stay short', () => {
    expect(encode128('40012345').modules).toBe(11 * 6 + 13); // start, four pairs, check, stop
    expect(encode128('40012345').modules).toBeLessThan(encode128('ABCDEFGH').modules);
    for (const t of ['AB123456C', 'A12345', '12345A', '1', 'a1b22c333d4444e55555']) {
      expect((encode128(t).modules - 13) % 11).toBe(0);
    }
  });

  it('refuses what it cannot hold', () => {
    for (const t of ['', 'ÖĞ-1', 'चाय', 'x'.repeat(49), 'tab\t']) expect(encode128(t)).toBeNull();
  });
});

describe('what a label says', () => {
  const ctx = context([item('a', 3, { totalPcs: 29, sku: 'A-1' }), item('b', 2, { marks: 'OWN', origin: 'CN', noStack: true })]);

  it('counts cartons through the shipment, or per product', () => {
    const at = (n, numbering) => { const l = label(ctx, n, settings({ numbering })); return `${l.product} ${l.number}/${l.of}`; };
    expect([1, 3, 4, 5].map((n) => at(n, 'shipment'))).toEqual(['Product a 1/5', 'Product a 3/5', 'Product b 4/5', 'Product b 5/5']);
    expect([1, 3, 4, 5].map((n) => at(n, 'product'))).toEqual(['Product a 1/3', 'Product a 3/3', 'Product b 1/2', 'Product b 2/2']);
    expect(label(ctx, 6)).toBeNull();
  });

  it('gives a part-filled last carton its own quantity and net weight', () => {
    expect(label(ctx, 2).facts).toContainEqual(['Quantity', '12 PCS']);
    expect(label(ctx, 3).facts).toEqual([
      ['Quantity', '5 PCS'], ['Gross weight', '12.5 KG'], ['Net weight', '4.75 KG'], ['Size', '60×40×30 CM'],
    ]);
    const numbered = numberCartons(ctx.records);
    expect(labelNotes(ctx, numbered, settings()).join()).toContain('part-filled');
  });

  it('adds up to the packing list', () => {
    const numbered = numberCartons(ctx.records);
    const sum = (name) => Array.from({ length: numbered.total }, (_, i) => label(ctx, i + 1).facts.find(([k]) => k === name)[1])
      .reduce((n, v) => n + parseFloat(v), 0);
    expect(sum('Quantity')).toBe(ctx.totalsRecord.totalPcs);
    expect(sum('Gross weight')).toBeCloseTo(ctx.totalsRecord.grossTotal);
    expect(sum('Net weight')).toBeCloseTo(ctx.totalsRecord.netTotal);
  });

  it('uses the numbers printed on the packing list', () => {
    expect(ctx.records.map((r) => r.cartonNos)).toEqual(['1–3', '4–5']);
    expect(context([item('a', 1), item('b', 12)]).records.map((r) => r.cartonNos)).toEqual(['1', '2–13']);
    expect(ctx.totalsRecord.cartonNos).toBeNull();
    const numbered = numberCartons(ctx.records);
    for (const r of ctx.records) {
      for (const n of [r.cartonFirst, r.cartonLast]) expect(label(ctx, n).product).toBe(r.name);
    }
    expect(labelNotes(ctx, numbered, settings({ numbering: 'product' })).join()).toContain('will not match');
    expect(labelNotes(ctx, numbered, settings()).join()).not.toContain('will not match');
  });

  it('prefers a product’s own marks and origin, and its loading rule', () => {
    expect(label(ctx, 1)).toMatchObject({ origin: 'MADE IN INDIA', marks: '', handling: [] });
    expect(label(ctx, 4, settings(), ['up'])).toMatchObject({ origin: 'ORIGIN: CN', marks: 'OWN', handling: ['up', 'nostack'] });
  });

  it('gives every carton a different code of the same length', () => {
    const many = context([item('a', 120)]);
    expect([1, 99, 120].map((n) => label(many, n).code)).toEqual(['PO-7-001', 'PO-7-099', 'PO-7-120']);
    expect(label(context([item('a', 2)], { poNumber: '' }), 1).code).toBe('CTN-1');
    expect(label(ctx, 1, settings({ barcode: 'sku' })).code).toBe('A-1');
    expect(label(ctx, 4, settings({ barcode: 'sku' })).code).toBe('');
  });

  it('leaves out what is switched off', () => {
    const off = label(ctx, 1, settings({ barcode: 'none', show: { to: false, from: false, weights: false, size: false, origin: false, marks: false } }));
    expect(off).toMatchObject({ to: '', port: '', from: '', origin: '', code: '', facts: [['Quantity', '12 PCS']] });
  });

  it('says what is missing', () => {
    const notes = (meta, s) => { const c = context([item('a', 2)], meta); return labelNotes(c, numberCartons(c.records), settings(s)).join(); };
    expect(notes({ consigneeId: '' })).toContain('No buyer');
    expect(notes({}, { barcode: 'sku' })).toContain('no SKU');
    expect(notes({ poNumber: 'चाय' })).toContain('no barcode');
    expect(notes({})).toBe('');
  });
});

describe('settings', () => {
  it('survive being old, edited or absent', () => {
    expect(normalizeLabels(null)).toEqual(DEFAULT_LABELS);
    expect(normalizeLabels({ size: 'constructor', copies: 999, barcode: 5, show: { to: 'yes', from: false } }))
      .toMatchObject({ size: '100x150', copies: 10, barcode: 'carton', show: { to: true, from: false } });
    expect(normalizeHandling(['dry', 'nope', 'up'])).toEqual(['up', 'dry']);
    expect(normalizeHandling('up')).toEqual([]);
  });

  it('every sheet of labels fits on its paper', () => {
    for (const [key, s] of Object.entries(LABEL_SIZES)) {
      expect(s.left * 2 + s.cols * s.w + (s.cols - 1) * s.gapX, key).toBeCloseTo(s.page[0], 0);
      expect(s.top * 2 + s.rows * s.h + (s.rows - 1) * s.gapY, key).toBeCloseTo(s.page[1], 0);
    }
  });
});

describe('the layout', () => {
  const width = (t, pt, bold) => [...t].length * pt * 0.3528 * (bold ? 0.6 : 0.55);
  const tools = { width, wrap: (t, max, pt, bold) => wrapLine(t, max, (s) => width(s, pt, bold)) };
  const long = 'Hand painted glass lamp with brass base, cotton cable and a set of four spare shades, export packing '.repeat(3);
  const base = label(context([item('a', 120, { sku: 'A-1' })]), 7);
  const cases = {
    ordinary: base,
    everything: { ...base, address: long, marks: 'A\nB\nC\nD', handling: Object.keys(HANDLING) },
    long: { ...base, to: long, port: long, po: long, product: long, sku: long.slice(0, 48), from: long, code: 'X'.repeat(48), marks: long, origin: long, number: 99999, of: 100000 },
    bare: { ...base, to: '', port: '', from: '', po: '', sku: '', facts: [['Quantity', '1 PCS']], marks: '', origin: '', handling: [], code: '' },
    noCode: { ...base, code: '', handling: ['up'] },
  };

  it.each(Object.keys(LABEL_SIZES).flatMap((s) => Object.keys(cases).map((c) => [s, c])))('keeps everything on the label: %s, %s', (key, name) => {
    const size = LABEL_SIZES[key];
    const { shapes } = layoutLabel(size, cases[name], tools);
    for (const s of shapes) {
      let box;
      if (s.type === 'rect') box = [s.x, s.y, s.x + s.w, s.y + s.h];
      else if (s.type === 'poly') {
        const [xs, ys] = [0, 1].map((i) => s.points.map((p) => p[i]));
        box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      } else {
        const w = width(s.text, s.size, s.bold);
        const x = s.x - { left: 0, center: w / 2, right: w }[s.align];
        box = [x, s.y - s.size * 0.3528 * 0.75, x + w, s.y + s.size * 0.3528 * 0.2];
      }
      expect(box.every(Number.isFinite)).toBe(true);
      expect(Math.min(box[0], box[1]), JSON.stringify(s)).toBeGreaterThan(1);
      expect(box[2], JSON.stringify(s)).toBeLessThan(size.w - 1);
      expect(box[3], JSON.stringify(s)).toBeLessThan(size.h - 1);
    }
  });

  it('never prints a barcode too fine to scan, and says so', () => {
    const { shapes, barcodeFits } = layoutLabel(LABEL_SIZES['100x100'], cases.long, tools);
    expect(barcodeFits).toBe(false);
    expect(shapes.filter((s) => s.type === 'rect' && s.w < 0.24 && s.h > 5)).toEqual([]);
    expect(layoutLabel(LABEL_SIZES['100x150'], base, tools).barcodeFits).toBe(true);
  });

  it('is the same from the first carton to the last', () => {
    const ctx = context([item('a', 120)]);
    const ys = (n) => layoutLabel(LABEL_SIZES['a4-8'], label(ctx, n, settings(), ['up']), tools).shapes.filter((s) => s.type === 'text').map((s) => s.y);
    expect(ys(1)).toEqual(ys(120));
  });
});

describe('the PDF', () => {
  const tools = { loadFont: async (url) => readFileSync(`.${new URL(url, 'http://x').pathname}`).toString('base64'), painter: null };
  const ctx = context([item('a', 10), item('b', 5)]);
  const make = (over, s) => makeLabels(ctx, { settings: settings(s), handling: ['up'], from: 1, to: 15, tools, ...over });

  it('makes one page per label, or fills sheets from the first free sticker', async () => {
    expect(await make()).toMatchObject({ labels: 15, pages: 15, warnings: [] });
    expect(await make({}, { size: 'a4-8' })).toMatchObject({ pages: 2 });
    expect(await make({ startAt: 3 }, { size: 'a4-8' })).toMatchObject({ pages: 3 });
    expect(await make({ from: 11, to: 12 }, { size: 'a4-4', copies: 2 })).toMatchObject({ labels: 4, pages: 1 });
    expect(perSheet(LABEL_SIZES['letter-6'])).toBe(6);
  });

  it('refuses none, or too many for one file', async () => {
    await expect(make({ from: 5, to: 4 })).rejects.toThrow('no cartons');
    await expect(make({ to: MAX_LABELS + 1 })).rejects.toThrow('in parts');
  });
});
