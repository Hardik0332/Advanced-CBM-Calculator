/**
 * Arranges one carton label.
 *
 * The result is a list of shapes in millimetres, which the screen draws as SVG and
 * `export/pdf/labels.js` as PDF, so the preview cannot differ from the print. Text is
 * measured with whatever `tools` the caller brings.
 *
 * Each part takes a share of the height and its text is made as large as fits, so the same
 * design fills a 150 mm label from a label printer and a 68 mm sticker on an A4 sheet.
 *
 * Shapes: `text` (y is the baseline, size in points), `rect` (filled), and `poly` (filled, or
 * an outline when it has a `width`).
 */
import { HANDLING } from './labels';
import { encode128 } from './code128';

const PT = 0.3528; // mm in a point
const LEADING = 1.28;
/** Height of a capital letter, as a share of the type size. */
const CAP = 0.72;

/** Narrowest bar a common scanner reads from an office print. */
const MIN_BAR = 0.25;
const MAX_BAR = 0.5;
const QUIET = 10;

const rect = (x, y, w, h) => ({ type: 'rect', x, y, w, h });
const poly = (points, width) => ({ type: 'poly', points, ...(width && { width }) });
const outline = (x, y, w, h, width) =>
  poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], width);
const arc = (cx, cy, rx, ry, from, to, steps = 18) =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });

/** Handling marks drawn after ISO 780, each in a unit square. */
const ICONS = {
  up: () => [
    ...[0.3, 0.7].flatMap((x) => [
      poly([[x, 0.14], [x + 0.15, 0.4], [x - 0.15, 0.4]]),
      rect(x - 0.05, 0.38, 0.1, 0.36),
    ]),
    rect(0.14, 0.8, 0.72, 0.07),
  ],
  fragile: () => [
    poly([[0.28, 0.12], [0.72, 0.12], ...arc(0.5, 0.3, 0.22, 0.28, 0, 180)]),
    rect(0.465, 0.55, 0.07, 0.26),
    poly([[0.32, 0.88], [0.68, 0.88], ...arc(0.5, 0.88, 0.18, 0.09, 0, -180)]),
  ],
  dry: () => [
    poly(arc(0.5, 0.56, 0.36, 0.3, -180, 0)),
    poly([[0.5, 0.54], [0.5, 0.8], ...arc(0.43, 0.8, 0.07, 0.07, 0, 180, 8)], 0.05),
    ...[0.26, 0.5, 0.74].map((x) => poly([[x + 0.03, 0.08], [x - 0.03, 0.2]], 0.04)),
  ],
  nostack: () => [
    outline(0.28, 0.54, 0.44, 0.32, 0.045),
    outline(0.28, 0.16, 0.44, 0.32, 0.045),
    poly([[0.16, 0.12], [0.84, 0.88]], 0.06),
    poly([[0.84, 0.12], [0.16, 0.88]], 0.06),
  ],
};
const place = (shapes, x, y, s) =>
  shapes.map((p) =>
    p.type === 'rect'
      ? rect(x + p.x * s, y + p.y * s, p.w * s, p.h * s)
      : poly(p.points.map(([px, py]) => [x + px * s, y + py * s]), p.width && p.width * s)
  );

/**
 * @param {{w: number, h: number, cut?: boolean}} size
 * @param {object} data - From `labelFor`.
 * @param {{width: Function, wrap: Function}} tools - `width(text, size, bold)` in mm and
 *   `wrap(text, max, size, bold)` into lines no wider than `max` mm.
 * @returns {{shapes: object[], barcodeFits: boolean}}
 */
export const layoutLabel = (size, data, tools) => {
  const { w, h } = size;
  // Office printers cannot reach the last few millimetres of the paper.
  const pad = size.cut ? 7 : Math.max(3, Math.min(w, h) * 0.04);
  const inner = w - pad * 2;
  const shapes = [];

  /** The largest type at which `text` fits the box. Shortened with "…" if even the smallest is too big. */
  const fit = (text, width, height, { bold = true, lines = 1, max = 200, min = 5 } = {}) => {
    for (let pt = Math.min(max, height / PT); pt >= min; pt = pt > 24 ? pt - 2 : pt - 0.5) {
      const room = Math.min(lines, Math.max(1, Math.floor((height / PT / pt - 1) / LEADING + 1)));
      if (room === 1) {
        if (tools.width(text, pt, bold) <= width) return { pt, lines: [text] };
        continue;
      }
      const wrapped = tools.wrap(text, width, pt, bold);
      const widest = Math.max(...wrapped.map((l) => tools.width(l, pt, bold)));
      if (wrapped.length <= room && widest <= width) return { pt, lines: wrapped };
    }
    const room = Math.min(lines, Math.max(1, Math.floor((height / PT / min - 1) / LEADING + 1)));
    const all = tools.wrap(text, width, min, bold);
    const kept = all.slice(0, room);
    // Only the height was short, and by a hair: the text itself is whole.
    if (all.length <= room && kept.every((l) => tools.width(l, min, bold) <= width)) return { pt: min, lines: kept };
    let end = [...kept[kept.length - 1]];
    while (end.length > 1 && tools.width(`${end.join('')}…`, min, bold) > width) end = end.slice(0, -1);
    kept[kept.length - 1] = `${end.join('').trimEnd()}…`;
    return { pt: min, lines: kept };
  };
  const write = (text, x, top, width, height, opts = {}) => {
    if (!text || height <= 0) return top;
    const f = fit(text, width, height, opts);
    f.lines.forEach((line, i) =>
      shapes.push({
        type: 'text', text: line, size: f.pt, bold: opts.bold !== false, align: opts.align || 'left',
        x: opts.align === 'right' ? x + width : x,
        y: top + f.pt * PT * (0.86 + i * LEADING),
      })
    );
    return top + f.pt * PT * (1 + (f.lines.length - 1) * LEADING);
  };
  const caption = (text, x, top, width, unit) => {
    const pt = Math.min(8, Math.max(5, unit * 6.5));
    write(text.toUpperCase(), x, top, width, pt * PT * 1.05, { bold: false, max: pt });
    return top + pt * PT * 1.25;
  };

  /* ── The parts, each with its share of the height ── */
  const twoRows = data.facts.length > 2 && w <= h * 1.1;
  const bars = data.code ? encode128(data.code) : null;
  const iconCount = data.handling.length;
  // The barcode gets the width it needs; the marks share the rest.
  const wide = bars ? bars.modules + QUIET * 2 : 0;
  const widest = bars ? Math.min(MAX_BAR, inner / wide) : 0;
  const showBar = widest >= MIN_BAR;
  /* Side by side on a low sticker, if the marks keep a readable size. On a tall label there
     is height to spare, so the barcode takes a row of its own and prints larger. */
  const beside = Math.min(inner - wide * 0.27, iconCount * Math.min(20, inner * 0.2));
  const ownRow = showBar && iconCount > 0 && (h >= 120 || beside < iconCount * 8);
  const iconRoom = iconCount > 0 ? (showBar ? beside : inner) : 0;
  const barRoom = inner - iconRoom;
  const bar = showBar ? Math.min(MAX_BAR, barRoom / wide) : 0;

  const drawBars = (x, top, width, height, unit) => {
    const full = bars.modules * unit;
    const textH = Math.min(height * 0.26, 4);
    const left = x + (width - full) / 2;
    for (const b of bars.bars) shapes.push(rect(left + b.at * unit, top, b.width * unit, height - textH - 0.6));
    const f = fit(data.code, width, textH, { bold: false, max: 10 });
    shapes.push({
      type: 'text', text: f.lines[0], size: f.pt, bold: false, align: 'center',
      x: x + width / 2, y: top + height - textH * 0.18,
    });
  };
  const drawIcons = (x, top, width, height) => {
    const each = width / iconCount;
    const s = Math.min(each - 1.5, height - 2.6);
    data.handling.forEach((key, i) => {
      const ix = x + i * each + (showBar && !ownRow ? 0 : (each - s) / 2);
      shapes.push(outline(ix, top, s, s, 0.35), ...place(ICONS[key](), ix, top, s));
      const f = fit(HANDLING[key].toUpperCase(), s + 1.2, 2, { max: 6, min: 3 });
      shapes.push({
        type: 'text', text: f.lines[0], size: f.pt, bold: true, align: 'center', x: ix + s / 2, y: top + s + 2.1,
      });
    });
  };

  const parts = [
    (data.to || data.port) && [data.address ? 24 : 18, (y, ht, unit) => {
      const top = caption('To', pad, y, inner, unit);
      const space = y + ht - top;
      const lines = [data.address, data.port].filter(Boolean);
      const nameH = data.to ? space * (lines.length === 0 ? 1 : lines.length === 1 ? 0.6 : 0.42) : 0;
      let at = data.to ? write(data.to, pad, top, inner, nameH, { lines: 2, max: 30 }) + 0.6 : top;
      lines.forEach((line, i) => {
        const left = (y + ht - at) / (lines.length - i);
        at = write(line, pad, at, inner, left, { bold: line === data.port, lines: line === data.port ? 1 : 2, max: 18 }) + 0.4;
      });
    }],
    [20, (y, ht, unit) => {
      const split = data.po ? inner * 0.6 : inner;
      let top = caption('Carton', pad, y, split, unit);
      // Digits have nothing below the line, so they may fill the space from top to bottom.
      const count = `${data.number} / ${data.of}`;
      const { pt } = fit(count, split - 2, (y + ht - top - 0.6) / CAP, { max: 64 });
      shapes.push({ type: 'text', text: count, size: pt, bold: true, align: 'left', x: pad, y: top + 0.4 + pt * PT * CAP });
      if (data.po) {
        top = caption('PO / Ref', pad + split, y, inner - split, unit);
        const oneLine = fit(data.po, inner - split, y + ht - top, { max: 26 }).pt >= 11;
        write(data.po, pad + split, top, inner - split, y + ht - top, { lines: oneLine ? 1 : 2, max: 26 });
      }
    }],
    [data.sku ? 22 : 18, (y, ht, unit) => {
      const top = caption('Product', pad, y, inner, unit);
      const space = y + ht - top;
      const at = write(data.product, pad, top, inner, data.sku ? space * 0.68 : space, { lines: 3, max: 30 });
      if (data.sku) write(`SKU ${data.sku}`, pad, at + 0.8, inner, Math.min(y + ht - at - 0.8, space * 0.3), { bold: false, max: 16 });
    }],
    [twoRows ? 24 : 13, (y, ht, unit) => {
      const cols = twoRows ? 2 : data.facts.length;
      const rowH = twoRows ? ht / 2 : ht;
      data.facts.forEach(([name, value], i) => {
        const cw = inner / cols;
        const x = pad + (i % cols) * cw;
        const ry = y + Math.floor(i / cols) * rowH;
        const top = caption(name, x, ry, cw - 2, unit);
        write(value, x, top, cw - 2, ry + rowH - top - 0.8, { max: 22 });
      });
    }],
    (data.marks || data.origin) && [data.marks ? 14 : 8, (y, ht, unit) => {
      const half = data.marks && data.origin ? inner * 0.55 : inner;
      if (data.marks) {
        const top = caption('Marks', pad, y, half, unit);
        const own = data.marks.split(/\r?\n/).filter((l) => l.trim()).slice(0, 3);
        const each = (y + ht - top) / own.length;
        own.forEach((line, i) => write(line.trim(), pad, top + i * each, half - 2, each, { max: 14 }));
      }
      if (data.origin) {
        const x = data.marks ? pad + half : pad;
        write(data.origin, x, y + (data.marks ? ht * 0.3 : ht * 0.1), data.marks ? inner - half : inner, ht * (data.marks ? 0.5 : 0.8), { max: 16 });
      }
    }],
    (showBar || iconCount > 0) && [ownRow ? 36 : 20, (y, ht) => {
      if (ownRow) {
        drawIcons(pad, y, inner, ht * 0.48);
        drawBars(pad, y + ht * 0.52, inner, ht * 0.48, widest);
        return;
      }
      if (iconCount > 0) drawIcons(pad, y, showBar ? iconRoom : inner, ht);
      if (showBar) drawBars(pad + iconRoom, y, barRoom, ht, bar);
    }],
    data.from && [6, (y, ht) => write(`FROM: ${data.from}`, pad, y, inner, ht, { bold: false, max: 10 })],
  ].filter(Boolean);

  const gap = Math.max(1, h * 0.011);
  const total = parts.reduce((n, [share]) => n + share, 0);
  const unit = (h - pad * 2 - gap * 2 * (parts.length - 1)) / total;
  let y = pad;
  parts.forEach(([share, draw], i) => {
    if (i > 0) {
      shapes.push(rect(pad, y + gap - 0.1, inner, 0.2));
      y += gap * 2;
    }
    draw(y, share * unit, unit);
    y += share * unit;
  });
  return { shapes, barcodeFits: showBar || !bars };
};
