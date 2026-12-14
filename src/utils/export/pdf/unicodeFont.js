/**
 * Unicode support for the PDF documents.
 *
 * jsPDF's built-in Helvetica only knows Western European letters. Anything else — Hindi,
 * Turkish, Chinese, even ₹ — comes out as a wrong letter or nothing, silently. For an app
 * whose users import names in whatever script their supplier uses, that meant a packing list
 * that looked fine to the sender and was unreadable to the buyer.
 *
 * This module finds out what a document needs and gets it ready; `unicodeText.js` does the
 * printing. Nothing is downloaded for a shipment in plain Western letters.
 */
import regularUrl from './fonts/Arimo-Regular.ttf?url';
import boldUrl from './fonts/Arimo-Bold.ttf?url';
import { createPainter } from './textPainter';
import { FONT_NAME, enableUnicode, isWinAnsi, kindOf } from './unicodeText';

/**
 * Symbols the font lacks that have a plain equivalent.
 *
 * One character outside WinAnsi makes jsPDF encode its whole line differently, which
 * stretches every letter and prints the symbol as something else. The app's own workings
 * did this on every Shipment Summary: Σ came out as £, the minus of a road limit likewise.
 */
const PLAIN = [
  [/Σ\s?/g, 'sum of '],
  [/−/g, '-'],
  [/[‐‑]/g, '-'],
  [/→/g, '->'],
  [/≤/g, '<='],
  [/≥/g, '>='],
  [/≈/g, '~'],
  [/′/g, "'"],
  [/″/g, '"'],
  [/[\u2000-\u200a\u202f]/g, ' '],
  [/[\u200b\ufeff]/g, ''],
];

/* Invisible marks that decide how letters join in Hindi, Persian and emoji. Anywhere else
   they are stray, usually pasted from a web page. */
const JOINERS = /[\u200c\u200d]/g;
const USES_JOINERS = /[\u0600-\u0dff\u{1f000}-\u{1faff}]/u;

export const pdfSafe = (text) => {
  const plain = PLAIN.reduce((s, [from, to]) => s.replace(from, to), text);
  return USES_JOINERS.test(plain) ? plain : plain.replace(JOINERS, '');
};

/** A copy of an export context with every printable string made safe. */
export const pdfSafeContext = (value, key = '') => {
  if (typeof value === 'string') return key === 'logo' ? value : pdfSafe(value);
  if (Array.isArray(value)) return value.map((v) => pdfSafeContext(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, pdfSafeContext(v, k)]));
  }
  return value;
};

/**
 * Unicode ranges we can name, so a warning can say "Devanagari" rather than
 * "U+0915". Ordered; first match wins.
 */
const SCRIPT_RANGES = [
  [0x0370, 0x03ff, 'Greek'],
  [0x0400, 0x04ff, 'Cyrillic'],
  [0x0590, 0x05ff, 'Hebrew'],
  [0x0600, 0x06ff, 'Arabic'],
  [0x0900, 0x097f, 'Devanagari'],
  [0x0980, 0x09ff, 'Bengali'],
  [0x0a00, 0x0a7f, 'Gurmukhi'],
  [0x0a80, 0x0aff, 'Gujarati'],
  [0x0b80, 0x0bff, 'Tamil'],
  [0x0c00, 0x0c7f, 'Telugu'],
  [0x0c80, 0x0cff, 'Kannada'],
  [0x0d00, 0x0d7f, 'Malayalam'],
  [0x0e00, 0x0e7f, 'Thai'],
  [0x1100, 0x11ff, 'Hangul'],
  [0x3040, 0x30ff, 'Japanese kana'],
  [0x3400, 0x4dbf, 'CJK'],
  [0x4e00, 0x9fff, 'CJK'],
  [0xac00, 0xd7af, 'Hangul'],
  [0x0100, 0x024f, 'Latin Extended'],
  [0x2000, 0x206f, 'punctuation'],
  [0x20a0, 0x20bf, 'currency symbols'],
];

const scriptOf = (cp) => {
  for (const [lo, hi, name] of SCRIPT_RANGES) {
    if (cp >= lo && cp <= hi) return name;
  }
  return 'other';
};

/**
 * Scan text for characters the default font cannot render.
 *
 * @param {Array<string>} strings
 * @returns {{ok: boolean, scripts: string[], samples: string[], count: number}}
 */
export const analyseText = (strings) => {
  const scripts = new Set();
  const samples = [];
  let count = 0;

  for (const s of strings || []) {
    if (s == null) continue;
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      if (isWinAnsi(cp)) continue;
      count++;
      scripts.add(scriptOf(cp));
      if (samples.length < 12 && !samples.includes(ch)) samples.push(ch);
    }
  }

  return { ok: count === 0, scripts: [...scripts], samples, count };
};

/**
 * Every string in an export context.
 *
 * All of them rather than a list of the printed ones: a list has to be kept in step with
 * three documents, and a field missed from it would lose its letters without a word. Reading
 * a few that are not printed costs nothing but, at worst, an unneeded font.
 *
 * @param {*} value
 * @returns {Array<string>}
 */
export const collectStrings = (value, key = '') => {
  if (typeof value === 'string') return value && key !== 'logo' ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((v) => collectStrings(v));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => collectStrings(v, k));
  }
  return [];
};

const toBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};

const fetchFont = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Font not loaded: ${response.status}`);
  return toBase64(await response.arrayBuffer());
};

/**
 * Make a document able to print what is in `ctx`.
 *
 * Never throws. Without the font those lines are drawn instead, and without either they
 * print wrongly and `notes` says so: a user still needs their packing list.
 *
 * @param {object} doc - A jsPDF instance.
 * @param {object} ctx - A `buildExportContext` result.
 * @param {object} [tools] - Replaced in tests, where there is no browser.
 * @returns {Promise<{notes: () => string[]}>} Ask for the notes after drawing the document.
 */
export const prepareFont = async (
  doc, ctx, { loadFont = fetchFont, painter = createPainter() } = {}
) => {
  const kinds = new Set(
    collectStrings(ctx).flatMap((s) => s.normalize('NFC').split(/\r?\n/).map(kindOf))
  );
  if (!kinds.has('font') && !kinds.has('drawn')) return { notes: () => [] };

  let hasFont = false;
  if (kinds.has('font')) {
    try {
      const [regular, bold] = await Promise.all([loadFont(regularUrl), loadFont(boldUrl)]);
      for (const [style, data] of [['normal', regular], ['bold', bold]]) {
        doc.addFileToVFS(`${FONT_NAME}-${style}.ttf`, data);
        doc.addFont(`${FONT_NAME}-${style}.ttf`, FONT_NAME, style);
      }
      hasFont = true;
    } catch {
      /* drawn instead */
    }
  }

  /* Marks above and below the letters need more room between lines than Latin does. The
     table plugin reads this too, so its rows grow to match. */
  if (painter && kinds.has('drawn')) doc.setLineHeightFactor(1.36);

  const { failed } = enableUnicode(doc, { hasFont, painter });
  return {
    notes: () => {
      const { count, scripts, samples } = analyseText([...failed]);
      if (count === 0) return [];
      const named = scripts.filter((s) => s !== 'other');
      return [
        `This device has no letters for ${named.length > 0 ? named.join(', ') : 'some characters'} ` +
          `(${samples.join(' ')}), so they will print incorrectly. Export from another device, ` +
          'or use the Excel or CSV export for these names.',
      ];
    },
  };
};
