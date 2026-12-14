/**
 * Carton labels as a PDF at their true size. Loaded only when labels are made, like the
 * other documents. `utils/labels/` decides what is on them.
 */
import { jsPDF } from 'jspdf';
import { prepareFont } from './unicodeFont';
import { exportFileName } from '../files';
import { LABEL_SIZES, MAX_LABELS, labelFor, numberCartons, perSheet } from '../../labels/labels';
import { layoutLabel } from '../../labels/labelLayout';

const PT = 0.3528;

const drawShape = (doc, s, dx, dy) => {
  if (s.type === 'rect') {
    doc.rect(dx + s.x, dy + s.y, s.w, s.h, 'F');
  } else if (s.type === 'text') {
    doc.setFont('helvetica', s.bold ? 'bold' : 'normal');
    doc.setFontSize(s.size);
    doc.text(s.text, dx + s.x, dy + s.y, s.align === 'left' ? undefined : { align: s.align });
  } else {
    const [[x, y], ...rest] = s.points;
    if (s.width) doc.setLineWidth(s.width);
    let [px, py] = [x, y];
    const steps = rest.map(([nx, ny]) => {
      const step = [nx - px, ny - py];
      [px, py] = [nx, ny];
      return step;
    });
    doc.lines(steps, dx + x, dy + y, [1, 1], s.width ? 'S' : 'F', !s.width);
  }
};

/** Where to cut: thin marks from the middle of the sheet to its edges. */
const cutLines = (doc, size) => {
  doc.setLineWidth(0.1);
  doc.setDrawColor(170);
  doc.setLineDashPattern([1.5, 1.5], 0);
  for (let c = 1; c < size.cols; c++) doc.line(c * size.w, 0, c * size.w, size.page[1]);
  for (let r = 1; r < size.rows; r++) doc.line(0, r * size.h, size.page[0], r * size.h);
  doc.setLineDashPattern([], 0);
  doc.setDrawColor(0);
};

/**
 * @param {object} ctx - From `buildExportContext`.
 * @param {object} args
 * @param {object} args.settings - See `DEFAULT_LABELS`.
 * @param {string[]} args.handling
 * @param {number} args.from - First carton, counted through the shipment.
 * @param {number} args.to - Last carton.
 * @param {number} [args.startAt=1] - First free sticker on a part-used sheet.
 * @param {object} [args.tools] - Passed to `prepareFont`, for tests.
 * @returns {Promise<{filename: string, blob: Blob, labels: number, pages: number, warnings: string[]}>}
 */
export const makeLabels = async (ctx, { settings, handling, from, to, startAt = 1, tools }) => {
  const size = LABEL_SIZES[settings.size];
  const numbered = numberCartons(ctx.records);
  const count = (to - from + 1) * settings.copies;
  if (!(count > 0)) throw new Error('There are no cartons to label.');
  if (count > MAX_LABELS) throw new Error(`That is more than ${MAX_LABELS} labels. Print them in parts.`);

  const [w, h] = size.page;
  const doc = new jsPDF({ unit: 'mm', format: [w, h], orientation: w > h ? 'landscape' : 'portrait', compress: true });
  const labels = [];
  for (let n = from; n <= to; n++) labels.push(labelFor(ctx, numbered, n, settings, handling));
  const font = await prepareFont(doc, labels, tools);
  doc.setFillColor(0);
  doc.setDrawColor(0);
  doc.setTextColor(0);

  /* The same names are measured for every carton of a product. */
  const widths = new Map();
  const measure = {
    width: (text, pt, bold) => {
      const key = `${bold}|${text}`;
      if (!widths.has(key)) {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        widths.set(key, doc.getStringUnitWidth(text));
      }
      return widths.get(key) * pt * PT;
    },
    wrap: (text, max, pt, bold) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(pt);
      return doc.splitTextToSize(text, max);
    },
  };

  const places = perSheet(size);
  let place = places > 1 ? Math.min(Math.max(1, startAt), places) - 1 : 0;
  if (size.cut) cutLines(doc, size);
  for (const data of labels) {
    const { shapes } = layoutLabel(size, data, measure);
    for (let copy = 0; copy < settings.copies; copy++) {
      if (place === places) {
        doc.addPage([w, h], w > h ? 'landscape' : 'portrait');
        if (size.cut) cutLines(doc, size);
        place = 0;
      }
      const dx = size.left + (place % size.cols) * (size.w + size.gapX);
      const dy = size.top + Math.floor(place / size.cols) * (size.h + size.gapY);
      for (const s of shapes) drawShape(doc, s, dx, dy);
      place++;
    }
  }

  return {
    filename: exportFileName('carton-labels', ctx.meta?.poNumber, 'pdf'),
    blob: doc.output('blob'),
    labels: count,
    pages: doc.internal.getNumberOfPages(),
    warnings: font.notes(),
  };
};
