// How the text of a page stands. Some programs turn the text and not the page, and the text layer of a crooked scan is as
// crooked as its picture. The rows of a table can only be told apart when they run level: on a page that is tilted by one
// degree, the amount at the end of a row stands as high as the date of the next one.
import { median } from '../pdf-lines.js';
import { place, rotation } from './matrix.js';

/** Text that is steeper than this stands there on purpose, such as a watermark. In degrees. */
const MOST_TILT = 10;
/** Less than this moves the end of a line by less than half a point. */
const LEAST_TILT = 0.03;

/** The quarter turn next to an angle: 0, 90, 180 or 270, and how much the angle differs from it. */
function quarterOf(angle) {
  const nearest = Math.round(angle / 90) * 90;
  return { quarter: (nearest + 360) % 360, tilt: angle - nearest };
}

/**
 * By how much the page has to be turned so that most of its text runs level: { quarter, tilt }, in degrees. The page has to be
 * turned clockwise by `quarter`, and then the text still falls by `tilt`. Both are 0 when no direction has most of the text.
 */
export function turnOf(glyphs) {
  const printed = glyphs.filter(glyph => !glyph.sp);
  const tilts = new Map();
  for (const glyph of printed) {
    const { quarter, tilt } = quarterOf(glyph.angle);
    if (Math.abs(tilt) > MOST_TILT) continue;
    if (!tilts.has(quarter)) tilts.set(quarter, []);
    tilts.get(quarter).push(tilt);
  }
  const [[quarter, list] = [0, []]] = [...tilts].sort((a, b) => b[1].length - a[1].length);
  if (list.length <= printed.length / 2) return { quarter: 0, tilt: 0 };
  const tilt = median(list);
  return { quarter: (360 - quarter) % 360, tilt: Math.abs(tilt) < LEAST_TILT ? 0 : tilt };
}

/** Glyphs in the groups in which they are drawn, mostly words: { glyphs, x: the middle, y, size }. */
function wordsOf(glyphs) {
  const words = [];
  for (const glyph of glyphs) {
    if (glyph.rot) continue;
    const last = words.at(-1);
    const belongs = last && (last.n === glyph.n || glyph.sp); // a space moves with the word before it
    if (belongs) last.glyphs.push(glyph);
    else words.push({ n: glyph.n, glyphs: [glyph], y: glyph.y, size: glyph.size });
  }
  for (const word of words) {
    const printed = word.glyphs.filter(glyph => !glyph.sp || word.glyphs.length === 1);
    const right = Math.max(...printed.map(glyph => glyph.x + glyph.w));
    word.x = (Math.min(...printed.map(glyph => glyph.x)) + right) / 2;
  }
  return words;
}

const STEEPEST = Math.tan((MOST_TILT * Math.PI) / 180);

/** How steeply it goes from each word to the one drawn after it on the same line. */
function slopesOf(words) {
  const slopes = [];
  for (let i = 1; i < words.length; i++) {
    const [word, next] = [words[i - 1], words[i]];
    const step = next.x - word.x;
    if (Math.abs(step) < word.size || Math.abs(step) > 15 * word.size) continue;
    const slope = (next.y - word.y) / step;
    if (Math.abs(slope) < STEEPEST) slopes.push(slope);
  }
  return slopes;
}

/** The tilt that most steps between words agree on, in degrees. 0 where words stand exactly level, as in every PDF that was not scanned. */
function tiltOfPlaces(words) {
  const slopes = slopesOf(words);
  const usual = median(slopes);
  const share = isMeant => slopes.filter(isMeant).length / slopes.length;
  const isTilted =
    slopes.length >= 8 &&
    share(slope => Math.abs(slope) < 0.0005) < 0.2 &&
    share(slope => Math.abs(slope - usual) < 0.012) > 0.6;
  const tilt = isTilted ? (Math.atan(usual) * 180) / Math.PI : 0;
  return Math.abs(tilt) < 0.1 ? 0 : tilt;
}

/**
 * OCR programs often write each word of a crooked scan level, but at its place, so that the words of a line climb or fall like
 * stairs. Moves such words to where they would stand if the page were straight. `width` and `height`: the size of the page.
 */
export function levelStairs(glyphs, width, height) {
  const words = wordsOf(glyphs);
  const tilt = tiltOfPlaces(words);
  if (!tilt) return;
  const straighten = rotation(-tilt, width / 2, height / 2);
  for (const word of words) {
    const [x, y] = place(straighten, word.x, word.y);
    for (const glyph of word.glyphs) {
      glyph.x += x - word.x;
      glyph.y += y - word.y;
    }
  }
}
