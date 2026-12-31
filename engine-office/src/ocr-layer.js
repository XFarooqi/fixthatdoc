// The invisible text behind the picture of a scanned page, so that the page can be searched and copied from.
import { PdfFont } from './emit.js';
import { hasRTL } from './writing.js';

const middle = box => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/**
 * How a line lies on the picture, in quarter turns clockwise: 0 is level, 1 reads downwards, 3 upwards. The recogniser also
 * reads upright lines, and says so only by where it finds the words. `usual`: the answer for a single upright word.
 */
export function lineTurn({ words }, usual = 3) {
  const longest = words.reduce((a, b) => (b.text.length > a.text.length ? b : a));
  const isUprightWord = longest.text.length > 2 && longest.h > longest.w * 1.5;
  if (words.length < 2) return isUprightWord ? usual : 0;
  const first = middle(words[0]);
  const last = middle(words[words.length - 1]);
  const down = last.y - first.y;
  if (Math.abs(down) <= Math.abs(last.x - first.x)) return 0;
  return down > 0 === hasRTL(longest.text) ? 3 : 1;
}

/** How most of a page lies: the direction with the most letters in words that were read well. */
export function pageTurn(lines) {
  const letters = [0, 0, 0, 0];
  for (const line of lines)
    for (const word of line.words) if (word.conf > 60) letters[lineTurn(line)] += word.text.length;
  return letters.indexOf(Math.max(...letters));
}

/** A line as if it were level: its boxes in the direction of reading, and the way back from there to the picture. */
function levelled(line, usual) {
  const turn = lineTurn(line, usual);
  if (!turn) return { ...line, toPicture: (x, y) => [x, y] };
  const level =
    turn === 1
      ? box => ({ ...box, x: box.y, y: -box.x - box.w, w: box.h, h: box.w })
      : box => ({ ...box, x: -box.y - box.h, y: box.x, w: box.h, h: box.w });
  return {
    ...level(line),
    words: line.words.map(level),
    toPicture: turn === 1 ? (x, y) => [-y, x] : (x, y) => [y, -x],
  };
}

const LATIN_OR_DIGIT = /[0-9A-Za-z\u0660-\u0669\u06F0-\u06F9]/;
const NUMBER_SIGN = /[.,:/]/;

/** The letters of a word in the order in which they stand on the page. In Arabic script numbers still run from left to right. */
function visibleOrder(text) {
  const letters = [...text.normalize('NFC')];
  if (!hasRTL(text)) return letters;
  letters.reverse();
  for (let at = 0; at < letters.length; at++) {
    if (!LATIN_OR_DIGIT.test(letters[at])) continue;
    let end = at;
    while (
      end < letters.length &&
      (LATIN_OR_DIGIT.test(letters[end]) || NUMBER_SIGN.test(letters[end]))
    )
      end++;
    while (NUMBER_SIGN.test(letters[end - 1])) end--;
    letters.splice(at, end - at, ...letters.slice(at, end).reverse());
    at = end - 1;
  }
  return letters;
}

const number = value => value.toFixed(3).replace(/\.?0+$/, '');
const hex = code => code.toString(16).toUpperCase().padStart(4, '0');

/** A font for text that is never painted. Every letter is half as wide as the font is high. */
function hiddenFont(face) {
  const font = new PdfFont(face, 'OcrF');
  const width = face.upem / 2;
  // A real outline although nothing is painted: with an empty one PDFium gives sideways text a box without width and drops it.
  const bar = face.shape('I', false)[0].g;
  const glyph = letter =>
    letter === ' '
      ? { key: 'sp', simple: false, parts: [], ax: width, t: letter }
      : { key: 'bar', simple: false, parts: [{ g: bar, x: 0, y: 0 }], ax: width, t: letter };
  return { font, codes: letters => letters.map(letter => hex(font.cid(glyph(letter)))).join('') };
}

/**
 * The operators that put one line of words onto the page. Each word is stretched to its width in the picture. On a tilted
 * page every word stays at its place, but is written along the edge of the page: many programs take text apart that runs at
 * an angle, and then nobody can find it.
 */
function lineOperators(line, toPdf, codes, minConf) {
  const words = line.words.filter(word => word.conf >= minConf).sort((a, b) => a.x - b.x);
  if (!words.length) return '';
  const baseline = line.y + line.h * 0.8;
  const [startX, startY] = toPdf(line.x, baseline);
  const [endX, endY] = toPdf(line.x + 100, baseline);
  const scale = Math.hypot(endX - startX, endY - startY) / 100;
  const quarter = Math.round(Math.atan2(endY - startY, endX - startX) / (Math.PI / 2));
  const cos = [1, 0, -1, 0].at(quarter % 4);
  const sin = [0, 1, 0, -1].at(quarter % 4);
  const size = Math.max(1, line.h * scale * 0.8);
  const stretch = (width, letters) => number((100 * width * scale) / (letters * size * 0.5));

  let operators = '';
  for (const [i, word] of words.entries()) {
    const letters = visibleOrder(word.text);
    const [middleX, middleY] = toPdf(word.x + word.w / 2, baseline);
    const half = (word.w * scale) / 2;
    const matrix = [cos, sin, -sin, cos, middleX - cos * half, middleY - sin * half];
    operators += `/OcrF ${number(size)} Tf ${stretch(word.w, letters.length)} Tz ${matrix.map(number).join(' ')} Tm <${codes(letters)}> Tj\n`;
    const next = words[i + 1];
    if (next)
      operators += `${stretch(Math.max(1, next.x - word.x - word.w), 1)} Tz <${codes([' '])}> Tj\n`;
  }
  return operators;
}

/** Puts the operators after what the page already draws. Its own content is wrapped in q and Q, but not changed. */
function append({ PDFName }, context, { node }, operators, font) {
  node.normalize();
  const resources = node.Resources();
  let fonts = resources.lookup(PDFName.of('Font'));
  if (!fonts) {
    fonts = context.obj({});
    resources.set(PDFName.of('Font'), fonts);
  }
  fonts.set(PDFName.of('OcrF'), font);
  const before = context.register(context.stream('q\n'));
  const after = context.register(context.flateStream('\nQ\nq\n' + operators + '\nQ\n'));
  const contents = node.Contents();
  const parts = context.obj([]);
  parts.push(before);
  for (let i = 0; i < (contents?.size() || 0); i++) parts.push(contents.get(i));
  parts.push(after);
  node.set(PDFName.of('Contents'), parts);
}

/** layers: [{ page, lines, toPdf }], where toPdf turns a point of the picture into one of the page. */
export async function addTextLayer(PDFLib, pdf, layers, env, { minConf = 20 } = {}) {
  const { font, codes } = hiddenFont(env.font);
  const texts = layers.map(({ lines, toPdf }) => {
    const usual = pageTurn(lines) || 3;
    const operators = lines.map(line => {
      const level = levelled(line, usual);
      return lineOperators(level, (x, y) => toPdf(...level.toPicture(x, y)), codes, minConf);
    });
    return 'BT\n3 Tr\n' + operators.join('') + 'ET';
  });
  const reference = font.embed(PDFLib, pdf, env.subset, 0);
  layers.forEach(({ page }, i) => append(PDFLib, pdf.context, page, texts[i], reference));
}
