'use strict';
// Reads the text of one page: finds out how the page lies, reads it, and looks again where print was left out.
const DC = window.DC;
const O = (DC.office ||= {});

/**
 * How a page is read again where print was left out. Tesseract's page mode 6 reads the whole width as rows of text, which
 * finds the digits in the boxes of a form once the lines are gone. Mode 11 looks for single words anywhere. Neither is told
 * the resolution of the picture: here the recogniser does better when it finds it out from the size of the letters.
 */
const MORE_LOOKS = [
  { psm: 6, hasLines: false },
  { psm: 11, hasLines: true },
];

/** Turned copy of a canvas, clockwise in quarter turns, not larger than max. */
function turned(source, quarters, max = Infinity) {
  const scale = Math.min(1, max / Math.max(source.width, source.height));
  const width = Math.round(source.width * scale);
  const height = Math.round(source.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = quarters % 2 ? height : width;
  canvas.height = quarters % 2 ? width : height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate((quarters * Math.PI) / 2);
  g.drawImage(source, -width / 2, -height / 2, width, height);
  return canvas;
}

/** Reads the text of a canvas. toSource: point in the picture that was read -> point of the canvas. */
async function readCanvas({ E, ocr }, canvas, dpi, tell) {
  const pixels = canvas
    .getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, canvas.width, canvas.height);
  const { picture, toSource } = E.prepared(pixels);
  const found = await ocr.recognize(E.toPgm(picture), {
    vars: { user_defined_dpi: String(Math.round(dpi)) },
    progress: tell,
  });
  return { ...found, picture, toSource };
}

/** The same for a turned copy of the canvas. */
async function readTurned(reader, canvas, dpi, tell, quarters, max) {
  const copy = turned(canvas, quarters, max);
  const scale = Math.max(copy.width, copy.height) / Math.max(canvas.width, canvas.height);
  try {
    return await readCanvas(reader, copy, dpi * scale, tell);
  } finally {
    DC.pdf.free(copy);
  }
}

const wordsOf = lines => lines.flatMap(line => line.words);

/** Letters in level lines that were read well. Upright lines are also read, but then the page lies on its side. */
const levelLetters = ({ E }, { lines }) =>
  wordsOf(lines.filter(line => !E.lineTurn(line)))
    .filter(word => word.conf > 60)
    .reduce((sum, word) => sum + word.text.length, 0);

/** By how many quarter turns a page has to be turned until its lines are level. `found`: the page as it lies. */
async function turnsNeeded(reader, canvas, dpi, tell, found) {
  const isPoor = found.conf < 65 || wordsOf(found.lines).length < 3;
  if (!isPoor) return (4 - reader.E.pageTurn(found.lines)) % 4;
  // The page may lie on its side or upside down: try all directions on a smaller copy.
  const letters = [];
  for (const quarters of [0, 1, 3, 2]) {
    const attempt = await readTurned(reader, canvas, dpi, tell, quarters, 1700);
    letters[quarters] = levelLetters(reader, attempt);
  }
  let winner = 0;
  for (const quarters of [1, 3, 2])
    if (letters[quarters] > letters[winner] * 1.5 + 10) winner = quarters;
  return winner;
}

/** Adds what further looks find. The result says where print is still unread, as shares (0 to 1) of the page. */
async function completed({ E, ocr }, found, tell) {
  const { picture } = found;
  let { lines, conf } = found;
  let unread = E.unreadPrint(picture, lines);
  for (const { psm, hasLines } of MORE_LOOKS) {
    if (!E.needsAnotherLook(lines, unread)) break;
    const shown = hasLines ? picture : E.withoutLines(picture, E.letterHeight(picture, lines));
    const next = await ocr.recognize(E.toPgm(shown), { psm, progress: tell });
    lines = E.withAnotherLook(lines, next.lines, unread);
    unread = E.unreadPrint(picture, lines);
    const confidences = wordsOf(lines).map(word => word.conf);
    // The recogniser's own number for a page is this average too.
    conf = Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) || 0;
  }
  return {
    lines,
    conf,
    unread: unread.map(({ x, y }) => ({ x: x / picture.width, y: y / picture.height })),
  };
}

/**
 * Reads one page. In the result, `turned` is the number of quarter turns that make the page upright, and `map` leads from a
 * point of a word to its share (0 to 1) of the width and height of the canvas.
 */
O.readPage = async (reader, canvas, dpi, tell) => {
  let found = await readCanvas(reader, canvas, dpi, tell);
  let quarters = await turnsNeeded(reader, canvas, dpi, tell, found);
  if (quarters) {
    const again = await readTurned(reader, canvas, dpi, tell, quarters);
    if (levelLetters(reader, again) > levelLetters(reader, found)) found = again;
    else quarters = 0;
  }
  const width = quarters % 2 ? canvas.height : canvas.width;
  const height = quarters % 2 ? canvas.width : canvas.height;
  const map = (x, y) => {
    const [sourceX, sourceY] = found.toSource(x, y);
    const across = sourceX / width;
    const down = sourceY / height;
    if (quarters === 1) return [down, 1 - across];
    if (quarters === 2) return [1 - across, 1 - down];
    if (quarters === 3) return [1 - down, across];
    return [across, down];
  };
  const page = await completed(reader, found, tell);
  return {
    ...page,
    words: wordsOf(page.lines),
    text: reader.E.linesToText(page.lines, ' [?]'),
    map,
    turned: quarters,
  };
};
