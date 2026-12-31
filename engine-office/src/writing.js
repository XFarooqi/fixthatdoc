// Which writing system does a text use, and which way does it run?
export const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;
export const HEBREW = /[\u0590-\u05FF\uFB1D-\uFB4F]/;
export const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
export const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
export const URDU = /[\u0679\u0688\u0691\u06BA\u06D2\u06D3\u06C1\u06BE\u06CC\u06A9\u06D4]/;

export const hasRTL = text => RTL.test(text);
export const isUrdu = text => URDU.test(text);

/** Does a text start from the right? A direction mark at its start wins, so that wrapped lines keep the direction of their paragraph. */
export function baseDirection(text) {
  for (const character of text) {
    if (character === '\u200f') return true;
    if (character === '\u200e') return false;
    if (RTL.test(character)) return true;
    if (/\p{L}/u.test(character)) return false;
  }
  return false;
}
