/** Printing in any language. The browser's part is stood in for; the font and jsPDF are real. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { jsPDF } from 'jspdf';
import { FONT_NAME, enableUnicode, kindOf, wrapLine } from './export/pdf/unicodeText';
import { pdfSafe, prepareFont } from './export/pdf/unicodeFont';
import { directionOf, familyFor } from './export/pdf/textPainter';
import { exportPDF } from './export/pdf';
import { prepareExport } from './exporting';

const fontFile = (url) => readFileSync(`.${new URL(url, 'http://x').pathname}`).toString('base64');
const loadFont = async (url) => fontFile(url);

/** Every letter half as wide as the type size; knows all but the snowman. */
const fakePainter = () => ({
  width: (text, size) => [...text].length * size * 0.5,
  knows: (ch) => ch !== '☃',
  paint: vi.fn((text, size) => ({
    data: 'x', key: text, left: 0, top: -size, width: [...text].length * size * 0.5, height: size,
  })),
});
const newDoc = async (text, painter = fakePainter(), font = loadFont) => {
  const doc = new jsPDF({ unit: 'mm' });
  const printed = vi.spyOn(doc, 'text');
  doc.addImage = vi.fn();
  const { notes } = await prepareFont(doc, { text }, { loadFont: font, painter });
  return { doc, notes, printed, painter };
};

describe('kindOf', () => {
  it.each([
    ['Crème brûlée €5', 'plain'],
    ['İstanbul ığşç', 'font'], ['Żółć', 'font'], ['đặc biệt', 'font'], ['Ελλάδα', 'font'], ['Товар ґ', 'font'], ['₹499', 'font'],
    ['मसाला चाय', 'drawn'], ['زيت', 'drawn'], ['绿茶', 'drawn'], ['ชา', 'drawn'], ['Gift 🎁', 'drawn'],
    ['İzmir 绿茶', 'drawn'],
  ])('%s → %s', (text, kind) => expect(kindOf(text)).toBe(kind));
});

describe('the bundled font', () => {
  it('has every letter it is said to have', async () => {
    const { doc } = await newDoc('İ');
    for (const style of ['normal', 'bold']) {
      doc.setFont(FONT_NAME, style);
      const { metadata } = doc.internal.getFont();
      const missing = [];
      for (let cp = 0x21; cp < 0x2300; cp++) {
        const ch = String.fromCodePoint(cp);
        if (kindOf(ch) !== 'drawn' && /[\p{L}\p{N}\p{Sc}]/u.test(ch) && !metadata.characterToGlyph(cp)) missing.push(ch);
      }
      expect(missing).toEqual([]);
    }
  });

  it('is as wide as Helvetica, so a Turkish name does not move the layout', async () => {
    const { doc } = await newDoc('İ');
    const widthIn = (font) => doc.setFont(font, 'normal').getTextWidth('Cotton Bath Towel 100% 50x40');
    expect(widthIn(FONT_NAME) / widthIn('helvetica')).toBeCloseTo(1, 1);
  });
});

describe('drawing', () => {
  it('leaves a Western document exactly as it was, and loads nothing', async () => {
    const load = vi.fn();
    const doc = new jsPDF();
    const before = doc.text;
    const { notes } = await prepareFont(doc, { a: 'Müller GmbH', n: 5 }, { loadFont: load, painter: null });
    expect(load).not.toHaveBeenCalled();
    expect(doc.text).toBe(before);
    expect(notes()).toEqual([]);
  });

  it('prints each line its own way and puts the font back', async () => {
    const { doc, printed, painter, notes } = await newDoc('İzmir\nमसाला');
    doc.setFont('helvetica', 'bold');
    doc.text(['Plain', 'İzmir', 'मसाला'], 10, 20);
    expect(printed.mock.calls.map((c) => c[0])).toEqual(['Plain', 'İzmir']);
    expect(painter.paint).toHaveBeenCalledWith('मसाला', doc.getFontSize(), true, expect.stringMatching(/^#/));
    const ys = [...printed.mock.calls.map((c) => c[2]), doc.addImage.mock.calls[0][3]];
    expect(ys[1]).toBeGreaterThan(ys[0]);
    expect(doc.getFont()).toMatchObject({ fontName: 'helvetica', fontStyle: 'bold' });
    expect(notes()).toEqual([]);
  });

  it('lines drawn text up right and centre by its full width', async () => {
    const { doc } = await newDoc('मसाला');
    doc.setFontSize(10);
    const width = doc.getTextWidth('मसाला');
    const at = (align) => {
      doc.text('मसाला', 100, 20, align && { align });
      return doc.addImage.mock.calls.at(-1)[2];
    };
    expect(at()).toBeCloseTo(100);
    expect(at('right')).toBeCloseTo(100 - width);
    expect(at('center')).toBeCloseTo(100 - width / 2);
  });

  it('draws instead when the font cannot be fetched', async () => {
    const { doc, painter, notes } = await newDoc('İzmir', undefined, async () => { throw new Error('offline'); });
    doc.text('İzmir', 10, 10);
    expect(painter.paint).toHaveBeenCalled();
    expect(notes()).toEqual([]);
  });

  it('names the letters this device does not have', async () => {
    const { doc, notes } = await newDoc('चाय ☃');
    doc.text('चाय ☃', 10, 10);
    expect(notes().join()).toContain('☃');
    expect(notes().join()).not.toContain('च');
  });
});

describe('wrapping', () => {
  const widthOf = (s) => [...s].length;
  it('breaks between words, inside a script without spaces, and never loses a letter', () => {
    expect(wrapLine('एक दो तीन चार', 6, widthOf).every((l) => widthOf(l) <= 6)).toBe(true);
    for (const text of ['高级绿茶礼盒装来自杭州', 'ชาเขียวพรีเมียมอย่างดี', 'a verylongunbrokenword here']) {
      const lines = wrapLine(text, 5, widthOf);
      expect(Math.max(...lines.map(widthOf))).toBeLessThanOrEqual(5);
      expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
    expect(wrapLine('', 5, widthOf)).toEqual(['']);
  });
  it('splits a mixed paragraph line by line', async () => {
    const { doc } = await newDoc('İ मसाला');
    expect(doc.splitTextToSize('Plain\nİzmir\nमसाला', 100)).toEqual(['Plain', 'İzmir', 'मसाला']);
  });
});

describe('small print', () => {
  it('knows which way a line reads', () => {
    expect(['زيت 500 ml', '500 שמן', 'Oil زيت', '123'].map(directionOf)).toEqual(['rtl', 'rtl', 'ltr', 'ltr']);
  });
  it('keeps Japanese and Korean in one font', () => {
    expect(familyFor('抹茶パウダー')).toContain('Meiryo');
    expect(familyFor('녹차')).toContain('Malgun');
    expect(familyFor('绿茶')).not.toContain('Meiryo');
  });
  it('keeps the invisible marks Hindi and Persian need, and drops stray ones', () => {
    expect(pdfSafe('می‌خواهم')).toContain('‌');
    expect(pdfSafe('क्‍ष')).toContain('‍');
    expect(pdfSafe('Tea‌​cup')).toBe('Teacup');
  });
  it('works without a browser at all', () => {
    const doc = new jsPDF();
    const { failed } = enableUnicode(doc, { hasFont: false, painter: null });
    doc.text('चाय', 10, 10);
    expect([...failed].join('')).toContain('च');
  });
});

describe('a whole export', () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = (name) => {
    const item = {
      id: 'a', name, unit: 'cm', length: 50, width: 40, height: 30, packSize: 1, quantity: 2, totalPcs: 2,
      cbmPerShipper: 0.06, grossWeightPerShipper: 10, netWeightPerUnit: 9, unitPrice: 2,
    };
    const ctx = prepareExport({
      shipment: [item], totals: { cbm: 0.12, grossWeight: 20, netWeight: 18, shippers: 2, totalPcs: 2 },
      meta: { containerType: '40hc', paymentTerms: 'peşin' }, company: { name: 'Yıldız Gıda Şti.' },
    });
    return exportPDF(ctx, { documents: { packingList: true, shipmentSummary: true, commercialInvoice: true }, output: 'blob' });
  };

  it('embeds the font once for Turkish, with nothing to warn about', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(readFileSync(`.${url}`))));
    const { artifacts, warnings } = await run('Türk Lokumu İstanbul');
    expect(warnings).toEqual([]);
    expect(await artifacts[0].blob.text()).toContain('Arimo');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('still makes the document, with a warning, where nothing can draw Hindi', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(readFileSync(`.${url}`))));
    const { artifacts, warnings } = await run('मसाला चाय');
    expect(artifacts).toHaveLength(1);
    expect(warnings.join()).toContain('Devanagari');
  });
});
