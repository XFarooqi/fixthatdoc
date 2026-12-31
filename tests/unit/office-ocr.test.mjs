import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createOcr,
  linesToText,
  markDoubtful,
  mergeNumbers,
  putInReadingOrder,
} from '../../engine-office/src/ocr.js';
import { letterHeight, unreadPrint, withAnotherLook } from '../../engine-office/src/ocr-check.js';
import { lineTurn, pageTurn } from '../../engine-office/src/ocr-layer.js';
import {
  layOf,
  prepared,
  straightened,
  withoutLines,
} from '../../engine-office/src/ocr-picture.js';

const WIDTH = 1240;
const HEIGHT = 1754;
const LETTER = 18;

/** Lines of words as blocks of the size of letters: [{ x, y, w, h, words }]. Each number is the length of a word. */
const LINES = Array.from({ length: 24 }, (_, row) => {
  const y = 200 + row * 50;
  const words = [];
  let x = 120;
  for (const length of [4, 7, 2, 9, 5, 3 + (row % 4)]) {
    const text = 'abcdefghijkl'.slice(0, length);
    words.push({ x, y, w: length * LETTER, h: LETTER, conf: 95, text });
    x += (length + 1) * LETTER;
  }
  return { x: 120, y, w: x - 120, h: LETTER, words };
});

/** A page with these lines as the pixels of a canvas. `place` moves each point of the page to its place in the picture. */
function page(lines, { ink = 0, paper = 255, grain = 0, place = (x, y) => [x, y] } = {}) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(paper);
  const dot = (x, y) => {
    const [column, row] = place(x, y).map(Math.round);
    if (column < 0 || row < 0 || column >= WIDTH || row >= HEIGHT) return;
    data.fill(ink, (row * WIDTH + column) * 4, (row * WIDTH + column) * 4 + 3);
  };
  for (const word of lines.flatMap(line => line.words))
    for (let letter = 0; letter < word.text.length; letter++)
      for (let x = 2; x < LETTER - 3; x += 0.5)
        for (let y = 0; y < LETTER; y += 0.5) dot(word.x + letter * LETTER + x, word.y + y);
  if (grain) addGrain(data, grain);
  return { width: WIDTH, height: HEIGHT, data };
}

/** Makes each spot up to `strength` lighter or darker, mostly only a little, always in the same way. */
function addGrain(data, strength) {
  let seed = 7;
  const chance = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let at = 0; at < data.length; at += 4)
    data.fill(data[at] + (chance() + chance() + chance() - 1.5) * strength, at, at + 3);
}

const rotated = degrees => {
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  return (x, y) => [
    WIDTH / 2 + (x - WIDTH / 2) * cos - (y - HEIGHT / 2) * sin,
    HEIGHT / 2 + (x - WIDTH / 2) * sin + (y - HEIGHT / 2) * cos,
  ];
};

/** Lines that run apart, as in a photo from the side: 4 degrees up at the top, 4 degrees down at the bottom. */
const fromTheSide = (x, y) => [x, y + ((x - WIDTH / 2) * (y - HEIGHT / 2) * 0.14) / HEIGHT];

test('a level page stays as it is', () => {
  const { picture, toSource } = prepared(page(LINES));
  assert.deepEqual([picture.width, picture.height], [WIDTH, HEIGHT]);
  assert.deepEqual(toSource(10, 20), [10, 20]);
});

for (const degrees of [-10, -2, 5, 17])
  test('a page tilted by ' + degrees + ' degrees gets level lines', () => {
    const source = page(LINES, { place: rotated(degrees) });
    const { picture, toSource, lay } = prepared(source);
    assert.ok(Math.abs(lay.tilt - degrees) < 0.15, 'found ' + lay.tilt);
    assert.equal(layOf(picture).tilt, 0);
    // The start and the end of a line lie at the same height now.
    const [startX, startY] = rotated(degrees)(130, 1000);
    const [endX, endY] = rotated(degrees)(700, 1000);
    const heights = [];
    for (let y = 0; y < picture.height; y++)
      for (const [goalX, goalY] of [
        [startX, startY],
        [endX, endY],
      ])
        for (let x = 0; x < picture.width; x += 5) {
          const [sourceX, sourceY] = toSource(x, y);
          if (Math.hypot(sourceX - goalX, sourceY - goalY) < 3) heights.push(y);
        }
    assert.ok(heights.length > 1 && Math.max(...heights) - Math.min(...heights) < 8);
  });

test('a photo from the side gets level lines', () => {
  const { picture, lay } = prepared(page(LINES, { place: fromTheSide }));
  assert.ok(lay.fan > 0);
  const { tilt, fan } = layOf(picture);
  assert.ok(Math.abs(tilt) < 0.3 && Math.abs(fan * HEIGHT) < 0.02);
});

test('a few uneven lines are not taken for a photo from the side', () => {
  // As in Arabic script: the letters differ in height, so the lines have no sharp upper and lower edge.
  let seed = 42;
  const uneven = y => {
    seed = (seed * 16807) % 2147483647;
    return y + (seed % 23) - 11;
  };
  const lines = LINES.slice(0, 4).map(line => ({
    ...line,
    words: line.words.flatMap(word =>
      [...word.text].map((text, i) => ({
        ...word,
        text,
        x: word.x + i * LETTER,
        y: uneven(word.y),
      })),
    ),
  }));
  const { lay } = prepared(page(lines, { place: rotated(1) }));
  assert.equal(lay.fan, 0);
  assert.ok(Math.abs(lay.tilt - 1) < 0.5, 'found ' + lay.tilt);
});

test('straightened pictures lead back to the place in the old picture', () => {
  const picture = { width: 400, height: 300, data: new Uint8Array(400 * 300).fill(255) };
  picture.data[150 * 400 + 320] = 0;
  const { picture: level, toSource } = straightened(picture, { slope: 0.1, fan: 0.0002 });
  let darkest = 0;
  level.data.forEach((value, at) => {
    if (value < level.data[darkest]) darkest = at;
  });
  const [x, y] = toSource(darkest % level.width, Math.floor(darkest / level.width));
  assert.ok(Math.hypot(x - 320, y - 150) < 1.5);
});

const darkSpots = ({ data }) => data.filter(value => value < 100).length;

test('pale print is made dark', () => {
  for (const grain of [0, 5, 10]) {
    const { picture } = prepared(page(LINES, { ink: 190, paper: 220, grain }));
    const print = darkSpots(prepared(page(LINES)).picture);
    assert.ok(darkSpots(picture) > print * 0.7);
  }
});

test('the grain of an empty page does not become print', () => {
  for (const grain of [0, 5, 10, 20, 40])
    assert.equal(
      darkSpots(prepared(page([], { paper: 235, grain })).picture),
      0,
      'with grain ' + grain,
    );
  const oneWord = [{ words: LINES[0].words.slice(0, 1) }];
  for (const grain of [2, 5, 10, 20]) {
    const { picture } = prepared(page(oneWord, { paper: 253, grain }));
    assert.ok(darkSpots(picture) < 4 * LETTER * LETTER, 'with grain ' + grain);
  }
});

test('print that is in no word is reported with its place', () => {
  const { picture } = prepared(page(LINES));
  assert.equal(unreadPrint(picture, LINES).length, 0);
  const lines = LINES.map((line, row) =>
    row === 9 ? { ...line, words: line.words.filter((_, i) => i !== 3) } : line,
  );
  const unread = unreadPrint(picture, lines);
  assert.equal(unread.length, 9);
  const forgotten = LINES[9].words[3];
  for (const { x, y } of unread) {
    assert.ok(x > forgotten.x && x < forgotten.x + forgotten.w);
    assert.ok(y > forgotten.y && y < forgotten.y + forgotten.h);
  }
});

test('a missing word is also noticed when its letters are joined', () => {
  const joined = page(LINES);
  const { x, y, w, h } = LINES[9].words[3];
  for (let row = y + 6; row < y + h; row++)
    joined.data.fill(0, (row * WIDTH + x) * 4, (row * WIDTH + x + w) * 4);
  const lines = LINES.map(line => ({
    ...line,
    words: line.words.filter(word => word.y !== y || word.x !== x),
  }));
  assert.equal(unreadPrint(prepared(joined).picture, lines).length, 1);
});

test('grain becomes white, but light grey print on clean paper stays', () => {
  const grainy = prepared(page([{ words: LINES[0].words.slice(0, 2) }], { grain: 5 })).picture;
  const isGrey = value => value > 100 && value < 250;
  assert.ok(grainy.data.filter(isGrey).length < grainy.data.length * 0.001);
  const { picture } = prepared(page(LINES, { ink: 205 }));
  const print = prepared(page(LINES)).picture.data.filter(value => value < 100).length;
  assert.ok(picture.data.filter(value => value <= 205).length > print * 0.9);
});

test('print is also missed on a page where nothing was read', () => {
  const { picture } = prepared(page(LINES.slice(0, 5)));
  const letters = LINES.slice(0, 5)
    .flatMap(line => line.words.map(word => word.text))
    .join('');
  assert.equal(unreadPrint(picture, []).length, letters.length);
  assert.equal(unreadPrint(prepared(page([], { grain: 8 })).picture, []).length, 0);
});

test('the lines of boxes are taken away, the letters stay', () => {
  const { picture } = prepared(page(LINES));
  const print = darkSpots(picture);
  const boxed = { ...picture, data: new Uint8Array(picture.data) };
  for (const { x, y, w } of LINES[3].words) {
    for (let i = -8; i < w + 8; i++)
      for (const edge of [y - 12, y + LETTER + 12])
        boxed.data.fill(0, edge * WIDTH + x + i, edge * WIDTH + x + i + 1);
    for (let i = -12; i < LETTER + 12; i++)
      for (const edge of [x - 8, x + w + 8])
        boxed.data.fill(0, (y + i) * WIDTH + edge, (y + i) * WIDTH + edge + 2);
  }
  assert.ok(darkSpots(boxed) > print + 2000);
  assert.ok(Math.abs(darkSpots(withoutLines(boxed, LETTER)) - print) < print * 0.01);
  assert.ok(Math.abs(letterHeight(picture, []) - LETTER) < 3);
});

const word = (text, x, conf = 95, y = 100) => ({ text, x, y, w: text.length * 10, h: 20, conf });
const line = (...words) => ({ x: words[0].x, y: words[0].y, w: 500, h: 20, words });
const read = lines => linesToText(lines, '?');

test('another look fills gaps and replaces what was hardly readable', () => {
  const first = [line(word('Amount', 0), word('ee', 200, 20)), line(word('Total', 0, 95, 200))];
  const next = [
    line(word('Amounts', 0), word('12', 200), word('Rate', 300), word('zz', 400, 50)),
    line(word('350', 100, 95, 200)),
  ];
  const unread = [
    { x: 320, y: 110 },
    { x: 410, y: 110 },
    { x: 110, y: 210 },
  ];
  // A number that only the other look found may be cut, so it stays doubtful. What was read well is not touched.
  assert.equal(read(withAnotherLook(first, next, unread)), 'Amount 12? Rate\nTotal 350?');
});

test('a wrong word gives way to all single digits below it', () => {
  const first = [line(word('Mobile', 0), word('eeeeerle', 200, 15))];
  const digits = [90, 95, 45, 92].map((conf, i) => word(String(i + 1), 200 + i * 20, conf));
  const second = withAnotherLook(first, [line(...digits)], []);
  assert.equal(read(second), 'Mobile 1? 2? 3? 4?');
  const worse = digits.map(digit => ({ ...digit, conf: 30 }));
  assert.equal(read(withAnotherLook(first, [line(...worse)], [])), 'Mobile eeeeerle');
});

test('another look adds nothing where no print was left out', () => {
  const first = [line(word('Amount', 0))];
  assert.equal(read(withAnotherLook(first, [line(word('ghost', 300))], [])), 'Amount');
});

test('in Arabic text the English reading of a number counts, and the change is marked', () => {
  const arabic = [line(word('المبلغ', 300), word('0', 100, 96), word('٤١٥', 200))];
  arabic[0].words[1].w = 50;
  mergeNumbers(arabic, [line({ ...word('12750', 100), conf: 93 })]);
  const [text, number, digits] = arabic[0].words;
  assert.equal(text.doubt, undefined);
  assert.equal(number.text, '12750');
  assert.deepEqual(number.doubt, { why: 'corrected', was: '0' });
  assert.equal(digits.doubt.why, 'arabic-digits');
});

test('on a page with Arabic digits every number is doubtful', () => {
  const page = [
    line(word('٤١٥', 200, 95), word('10', 100, 95), word('٣٠', 0, 95), word('خلال', 300, 95)),
  ];
  markDoubtful(page);
  assert.deepEqual(
    page[0].words.map(({ doubt }) => doubt?.why),
    ['arabic-digits', 'arabic-digits', 'arabic-digits', undefined],
  );
  const western = [line(word('10', 100, 95), word('٠', 300, 95), word('Total', 0, 95))];
  markDoubtful(western);
  assert.equal(western[0].words[0].doubt, undefined);
});

test('level lines get into reading order, upright lines stay as they are', () => {
  const arabic = line(word('التسليم', 0), word('من', 100), word('خلال', 200), word('30', 160));
  const upright = { x: 0, y: 0, w: 20, h: 300, words: [] };
  upright.words.push({ ...word('terms', 5, 95, 200), w: 20, h: 50 });
  upright.words.push({ ...word('Payment', 0, 95, 100), w: 20, h: 70 });
  const page = [arabic, upright];
  putInReadingOrder(page);
  assert.equal(read(page), 'خلال 30 من التسليم\nterms Payment');
});

test('the direction of upright lines is found', () => {
  const upright = (text, x, y) => ({ text, x, y, w: 20, h: text.length * 10, conf: 95 });
  const down = { words: [upright('Payment', 50, 100), upright('terms', 50, 200)] };
  const up = { words: [upright('Payment', 50, 200), upright('terms', 50, 100)] };
  assert.equal(lineTurn(down), 1);
  assert.equal(lineTurn(up), 3);
  assert.equal(lineTurn(line(word('Payment', 0), word('terms', 100))), 0);
  assert.equal(pageTurn([down, down, line(word('A', 0))]), 1);
});

test('a recogniser that was stopped between two pages refuses the next one', async t => {
  /** Answers every job, until it is ended. */
  class FakeWorker {
    postMessage({ id }) {
      setTimeout(
        () => this.isEnded || this.onmessage({ data: { id, result: { table: '', conf: 0 } } }),
      );
    }
    terminate() {
      this.isEnded = true;
    }
  }
  globalThis.Worker = FakeWorker;
  t.after(() => delete globalThis.Worker);
  const ocr = await createOcr({ js: '', wasm: null, langs: [] });
  assert.deepEqual((await ocr.recognize(null)).lines, []);
  ocr.close(new Error('stopped'));
  let timer;
  const noAnswer = new Promise((_, reject) => {
    timer = setTimeout(reject, 1000, new Error('it never answers'));
  });
  t.after(() => clearTimeout(timer));
  await assert.rejects(Promise.race([ocr.recognize(null), noAnswer]), /^Error: stopped$/);
});
