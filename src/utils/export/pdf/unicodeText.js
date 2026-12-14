/**
 * Lets a jsPDF document print any language.
 *
 * Replaces the document's own text and measuring functions, so the packing list, invoice and
 * summary — and the table plugin, which calls the same functions — need no changes. Each
 * line goes one of three ways:
 *
 *   plain   Western European. The built-in Helvetica, exactly as before.
 *   font    Turkish, Polish, Czech, Vietnamese, Greek, Cyrillic, ₹… Real text in Arimo, which
 *           has the same letter widths as Helvetica, so nothing moves.
 *   drawn   Everything else. Drawn by the browser — see `textPainter.js`.
 */

export const FONT_NAME = 'Arimo';

/**
 * Characters WinAnsi can represent: ASCII, Latin-1 Supplement, and the handful of
 * punctuation and symbols cp1252 maps into 0x80–0x9F.
 */
const WINANSI_EXTRAS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160,
  0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

/**
 * Whitespace that is not a printable glyph but is handled correctly.
 *
 * `splitTextToSize` breaks on these and jsPDF never tries to draw them, so they
 * must not count as unrenderable. Without this a company address entered across
 * three lines — the normal case — produced "2 characters cannot be rendered" on
 * every single export, which trains users to ignore a warning that matters.
 */
const RENDERABLE_CONTROL = new Set([0x09, 0x0a, 0x0d]); // tab, LF, CR

/** Can the default font render this code point? */
export const isWinAnsi = (cp) =>
  (cp >= 0x20 && cp <= 0x7e) ||
  (cp >= 0xa0 && cp <= 0xff) ||
  WINANSI_EXTRAS.has(cp) ||
  RENDERABLE_CONTROL.has(cp);

/** What the bundled Arimo holds. Trimmed to this with fontTools; see the docs if it changes. */
const FONT_RANGES = [
  [0x20, 0x7e], [0xa0, 0x24f], [0x259, 0x259], [0x2bb, 0x2bc], [0x2c6, 0x2c7], [0x2d8, 0x2dd],
  [0x386, 0x38a], [0x38c, 0x38c], [0x38e, 0x3a1], [0x3a3, 0x3ce], [0x400, 0x45f], [0x490, 0x52f],
  [0x1ea0, 0x1ef9], [0x2010, 0x2015], [0x2018, 0x201e], [0x2020, 0x2022], [0x2026, 0x2026],
  [0x2030, 0x2030], [0x2032, 0x2033], [0x2039, 0x203a], [0x20a6, 0x20a6], [0x20a9, 0x20ac],
  [0x20b1, 0x20b1], [0x20b4, 0x20b4], [0x20b9, 0x20ba], [0x20bd, 0x20bd], [0x2116, 0x2116],
  [0x2122, 0x2122], [0x2190, 0x2193], [0x2212, 0x2212], [0x2264, 0x2265],
];
const inFont = (cp) => cp === 0x09 || FONT_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);

/** @returns {'plain'|'font'|'drawn'} */
export const kindOf = (line) => {
  let kind = 'plain';
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    if (isWinAnsi(cp)) continue;
    if (!inFont(cp)) return 'drawn';
    kind = 'font';
  }
  // Helvetica covers a few signs Arimo was trimmed of, so the whole line must be in one font.
  return kind === 'font' && ![...line].every((ch) => inFont(ch.codePointAt(0))) ? 'drawn' : kind;
};

/** Accents typed as separate marks become single letters, which fonts have. */
const tidy = (text) => String(text ?? '').normalize('NFC');
const linesOf = (text) => (Array.isArray(text) ? text : String(text ?? '').split(/\r?\n/)).map(tidy);

const segments = (text, granularity) =>
  typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity }).segment(text), (s) => s.segment)
    : [...text];

/**
 * Break text into lines no wider than `max`. Between words where there are spaces; otherwise
 * — Chinese, Japanese, Thai, or one very long word — between whatever the language counts as
 * words, and as a last resort between letters.
 */
export const wrapLine = (text, max, widthOf) => {
  const lines = [];
  let line = '';
  const add = (piece, smaller) => {
    if (widthOf(line + piece.trimEnd()) <= max) {
      line += piece;
      return;
    }
    if (smaller && widthOf(piece.trim()) > max) {
      for (const part of segments(piece, smaller)) add(part, smaller === 'word' ? 'grapheme' : null);
      return;
    }
    if (line.trim()) lines.push(line.trimEnd());
    line = piece.trimStart();
  };
  for (const word of text.match(/\S+\s*|\s+/g) || []) add(word, 'word');
  if (line.trim() || lines.length === 0) lines.push(line.trimEnd());
  return lines;
};

/**
 * @param {object} doc - A jsPDF instance. Changed in place.
 * @param {object} tools
 * @param {boolean} tools.hasFont - Arimo is registered on the document.
 * @param {object|null} tools.painter - From `createPainter`.
 * @returns {{failed: Set<string>}} Characters that could not be printed, filled in as the
 *   document is drawn.
 */
export const enableUnicode = (doc, { hasFont, painter }) => {
  const own = {
    text: doc.text,
    split: doc.splitTextToSize,
    unitWidth: doc.getStringUnitWidth,
  };
  const failed = new Set();

  const route = (line) => {
    const kind = kindOf(line);
    if (kind === 'plain') return kind;
    if (kind === 'font' && hasFont) return kind;
    if (painter) return 'drawn';
    return 'lost';
  };

  const isBold = () => /bold/i.test(doc.getFont().fontStyle || '');

  /** Run `fn` with Arimo selected, then put the document's font back. */
  const withFont = (fn) => {
    const { fontName, fontStyle } = doc.getFont();
    doc.setFont(FONT_NAME, isBold() ? 'bold' : 'normal');
    try {
      return fn();
    } finally {
      doc.setFont(fontName, fontStyle);
    }
  };

  const note = (line, kind) => {
    for (const ch of line) {
      const cp = ch.codePointAt(0);
      if (isWinAnsi(cp) || failed.has(ch)) continue;
      // Joining marks and spaces show nothing by themselves, which is not a failure.
      if (kind === 'lost' ? true : /[\p{L}\p{N}\p{S}]/u.test(ch) && !painter.knows(ch)) failed.add(ch);
    }
  };

  const drawLine = (line, x, y, options) => {
    const kind = route(line);
    if (kind === 'plain') return own.text.call(doc, line, x, y, options);
    if (kind === 'font') return withFont(() => own.text.call(doc, line, x, y, options));
    note(line, kind);
    if (kind === 'lost') return own.text.call(doc, line, x, y, options);

    const size = doc.getFontSize();
    const bold = isBold();
    const mm = 1 / doc.internal.scaleFactor; // points → the document's unit
    const full = painter.width(line, size, bold);
    const shift = { center: 0.5, right: 1 }[options?.align] || 0;
    const p = painter.paint(line, size, bold, doc.getTextColor());
    doc.addImage(
      p.data, 'PNG',
      x + (p.left - full * shift) * mm, y + p.top * mm, p.width * mm, p.height * mm,
      p.key, 'SLOW'
    );
    return doc;
  };

  doc.text = (text, x, y, options, ...rest) => {
    const simple = typeof x === 'number' && (typeof text === 'string' || Array.isArray(text));
    const lines = simple ? linesOf(text) : [];
    if (lines.every((l) => kindOf(l) === 'plain')) return own.text.call(doc, text, x, y, options, ...rest);
    const lead = (doc.getFontSize() * doc.getLineHeightFactor()) / doc.internal.scaleFactor;
    lines.forEach((line, i) => drawLine(line, x, y + i * lead, options));
    return doc;
  };

  /** In font-size units, like the original. */
  doc.getStringUnitWidth = (text, options) => {
    const line = tidy(text);
    const kind = route(line);
    if (kind === 'font') return withFont(() => own.unitWidth.call(doc, line));
    if (kind === 'drawn') {
      const size = doc.getFontSize();
      return painter.width(line, size, isBold()) / size;
    }
    return own.unitWidth.call(doc, text, options);
  };

  doc.splitTextToSize = (text, max, options) =>
    linesOf(text).flatMap((line) => {
      const kind = route(line);
      if (kind === 'font') return withFont(() => own.split.call(doc, line, max, options));
      if (kind !== 'drawn') return own.split.call(doc, line, max, options);
      const size = options?.fontSize || doc.getFontSize();
      const bold = isBold();
      return wrapLine(line, max * doc.internal.scaleFactor, (s) => painter.width(s, size, bold));
    });

  return { failed };
};
