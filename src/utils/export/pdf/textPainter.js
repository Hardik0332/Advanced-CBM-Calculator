/**
 * Draws text the PDF library cannot: Hindi, Arabic, Chinese, Thai, emoji and so on.
 *
 * Writing these takes more than a font. Hindi reorders and joins its letters, Arabic joins
 * them and runs right to left, Chinese needs a font of several megabytes. jsPDF does none of
 * it, but every browser does, with fonts the device already has. So the browser draws the
 * line and the PDF gets a sharp picture of it.
 *
 * The price: that line cannot be selected or searched in the PDF. Alphabets that need only a
 * font get real text instead — see `unicodeText.js`.
 */

import { encode } from 'fast-png'; // already part of jsPDF

/** Pixels per point: 5 is 360 dots per inch, with soft edges on top. */
const SCALE = 5;
/** Shades of edge kept. The eye cannot tell 16 from 256 here, and the file is half the size. */
const SHADES = 15;
/* Matches the rest of the document first; the device supplies whatever that lacks. */
const FAMILY = 'Arial, Helvetica, "Noto Sans", sans-serif';

/* Japanese and Korean share characters with Chinese. Left to choose, a device set to another
   language takes those from a Chinese font and the rest from its own, in two weights. */
const JAPANESE = 'Arial, "Hiragino Sans", Meiryo, "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';
const KOREAN = 'Arial, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
export const familyFor = (text) => {
  if (/[\u3040-\u30ff]/.test(text)) return JAPANESE;
  return /[\u1100-\u11ff\uac00-\ud7af]/.test(text) ? KOREAN : FAMILY;
};

/** Strong right-to-left characters: Hebrew, Arabic and their relatives. */
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const STRONG = /[\p{L}]/u;

/** A line reads in the direction of its first letter. */
export const directionOf = (text) => (RTL.test(STRONG.exec(text)?.[0] ?? '') ? 'rtl' : 'ltr');

/**
 * A canvas as a PNG in exactly one colour. `toDataURL` would do, except that canvases store
 * colour multiplied by transparency: undoing that leaves every edge pixel a slightly
 * different colour, which the PDF then has to keep.
 */
const toPng = (canvas, color) => {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = Math.round(Math.round((data[i + 3] / 255) * SHADES) * (255 / SHADES));
  }
  return encode({ width, height, data: new Uint8Array(data.buffer), channels: 4, depth: 8 });
};

/** Emoji bring their own colours, so those lines are kept as they come. */
const HAS_EMOJI = /\p{Extended_Pictographic}/u;

const newCanvas = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/**
 * @returns {object|null} Null where there is no canvas to draw on.
 */
export const createPainter = () => {
  if (typeof document === 'undefined') return null;
  const ctx = newCanvas(1, 1).getContext('2d');
  if (!ctx) return null;

  const fontOf = (text, size, bold) => `${bold ? 'bold ' : ''}${size * SCALE}px ${familyFor(text)}`;
  const measured = new Map();
  const pictures = new Map();

  const metrics = (text, size, bold) => {
    const key = `${size}|${bold}|${text}`;
    let m = measured.get(key);
    if (!m) {
      ctx.font = fontOf(text, size, bold);
      ctx.direction = directionOf(text);
      ctx.textAlign = 'left';
      m = ctx.measureText(text);
      measured.set(key, m);
    }
    return m;
  };

  /* What the device shows for a character it has no font for. Compared pixel by pixel,
     because the browser does not say that it failed. */
  const PROBE = 24;
  const look = (ch) => {
    const canvas = newCanvas(PROBE * 2, PROBE * 2);
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.font = `${PROBE}px ${FAMILY}`;
    c.fillText(ch, 4, PROBE * 1.4);
    return c.getImageData(0, 0, canvas.width, canvas.height).data.join();
  };
  let unknown = null;
  const drawable = new Map();

  return {
    /** Width in points. */
    width: (text, size, bold) => metrics(text, size, bold).width / SCALE,

    /** Has this device a letter for the character? */
    knows: (ch) => {
      if (!drawable.has(ch)) {
        // Two code points that will never be assigned, so nothing has a letter for them.
        unknown ??= [look('\u{10fffe}'), look('￿')];
        drawable.set(ch, !unknown.includes(look(ch)));
      }
      return drawable.get(ch);
    },

    /**
     * A picture of one line.
     * @returns {{data: Uint8Array|string, key: string, left: number, top: number, width: number, height: number}}
     *   In points. `left` and `top` run from the start of the baseline to the picture's corner.
     */
    paint: (text, size, bold, color) => {
      const key = `${size}|${bold}|${color}|${text}`;
      let picture = pictures.get(key);
      if (!picture) {
        const m = metrics(text, size, bold);
        const pad = 2;
        const left = Math.ceil(m.actualBoundingBoxLeft) + pad;
        const ascent = Math.ceil(m.actualBoundingBoxAscent) + pad;
        const width = Math.max(1, left + Math.ceil(m.actualBoundingBoxRight) + pad);
        const height = Math.max(1, ascent + Math.ceil(m.actualBoundingBoxDescent) + pad);
        const canvas = newCanvas(width, height);
        const c = canvas.getContext('2d', { willReadFrequently: true });
        c.font = fontOf(text, size, bold);
        c.direction = directionOf(text);
        c.textAlign = 'left';
        c.fillStyle = color;
        c.fillText(text, left, ascent);
        picture = {
          data: HAS_EMOJI.test(text) ? canvas.toDataURL('image/png') : toPng(canvas, color),
          // Lets the PDF store a repeated name once.
          key: `text-${pictures.size}`,
          left: -left / SCALE, top: -ascent / SCALE, width: width / SCALE, height: height / SCALE,
        };
        pictures.set(key, picture);
      }
      return picture;
    },
  };
};
