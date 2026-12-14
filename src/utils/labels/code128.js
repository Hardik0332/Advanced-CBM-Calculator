/**
 * Code 128, the barcode most warehouse scanners read without setting up.
 *
 * Plain Code 128, not GS1-128 or SSCC: those need a company number that GS1 sells, and a
 * made-up one would scan as somebody else's.
 */

/* Bar and space widths for each symbol value, 0 to 105, then the stop pattern. */
const PATTERNS =
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
  '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 ' +
  '322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 ' +
  '112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 ' +
  '331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 ' +
  '411311 113141 114131 311141 411131 211412 211214 211232 2331112';
const SYMBOLS = PATTERNS.split(' ');
const START_B = 104;
const START_C = 105;
const TO_C = 99;
const TO_B = 100;
const STOP = 106;

/** Only these can go in. Anything else would have to be changed, and then it is not the code. */
export const canEncode = (text) => /^[\x20-\x7e]{1,48}$/.test(text);

/**
 * @param {string} text
 * @returns {{bars: Array<{at: number, width: number}>, modules: number}|null} Bars in units of
 *   the narrowest bar, without the blank margin scanners need (10 units each side).
 */
export const encode128 = (text) => {
  if (!canEncode(text)) return null;

  /* Set C packs two digits into one symbol. Worth switching to for four digits at either
     end, or six in the middle, where switching back costs another symbol. */
  const values = [];
  let set = null;
  let i = 0;
  while (i < text.length) {
    const digits = /^\d*/.exec(text.slice(i))[0].length;
    const atEdge = i === 0 || i + digits === text.length;
    if (set === 'C' ? digits >= 2 : digits >= (atEdge ? 4 : 6)) {
      if (set !== 'C' && set !== null && digits % 2 === 1) {
        values.push(text.charCodeAt(i++) - 32); // leaves an even run for set C
      }
      if (set !== 'C') values.push(set === null ? START_C : TO_C);
      set = 'C';
      values.push(Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      if (set !== 'B') values.push(set === null ? START_B : TO_B);
      set = 'B';
      values.push(text.charCodeAt(i++) - 32);
    }
  }
  const check = values.reduce((sum, v, n) => sum + v * Math.max(1, n), 0) % 103;

  const bars = [];
  let at = 0;
  for (const value of [...values, check, STOP]) {
    [...SYMBOLS[value]].forEach((w, n) => {
      if (n % 2 === 0) bars.push({ at, width: Number(w) });
      at += Number(w);
    });
  }
  return { bars, modules: at };
};
