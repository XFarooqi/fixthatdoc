import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PageContent } from '../../engine-office/src/emit-content.js';
import { GlyphRun, PdfFont, tj } from '../../engine-office/src/emit-font.js';
import { addressOf, linksOf } from '../../engine-office/src/emit-links.js';
import { Pictures } from '../../engine-office/src/emit-pictures.js';
import { Opacities, f2, rgb } from '../../engine-office/src/emit-values.js';
import { shapeItems } from '../../engine-office/src/shapes.js';

/** Enough of a PDF for these tests: objects stay what they are, and get a number when they are registered. */
function newContext() {
  const objects = [];
  return {
    objects,
    obj: value => value,
    register: value => ({ objectNumber: objects.push(value) }),
  };
}

const FACE = { id: 'plain-r', upem: 1000, advance: () => 500 };
const unit = (letter, glyph = letter.charCodeAt(0)) => ({
  t: letter,
  g: glyph,
  ax: 500,
  simple: true,
  key: String(glyph),
  parts: [{ g: glyph, x: 0, y: 0 }],
});
const word = (text, style = {}) => ({
  font: FACE,
  fs: 10,
  gl: [...text].map(letter => unit(letter)),
  s: style,
  text,
});

/** The content of a page of 200 x 100 points. */
function contentOf(items, more = {}) {
  const context = newContext();
  const font = new PdfFont(FACE, 'F1');
  const page = { w: 200, h: 100, items, ...more };
  const content = new PageContent(page, {
    fonts: { fontFor: () => font },
    images: new Map(),
    opacities: new Opacities(context),
  });
  return { content, context, lines: content.operators.trimEnd().split('\n') };
}

/* ---------- numbers and colours ---------- */

test('only real numbers get into a page', () => {
  assert.deepEqual([1.005, -0.001, 12.345, 100].map(f2), ['1', '0', '12.35', '100']);
  for (const broken of [NaN, Infinity, undefined, null]) assert.equal(f2(broken), '0');
  assert.doesNotMatch(f2(1e30), /e/);
});

test('only real colours get into a page', () => {
  assert.equal(rgb('FF8000'), '1 0.5 0');
  assert.equal(rgb('#ff8000'), '1 0.5 0');
  for (const broken of ['', undefined, 'red', 'XYZXYZ', 'FFF']) assert.equal(rgb(broken), '0 0 0');
});

/* ---------- text ---------- */

test('words of a line share an operator, another line gets a new place', () => {
  const { lines } = contentOf([
    { k: 't', x: 10, y: 20, t: word('ab') },
    { k: 't', x: 20, y: 20, t: word('c') },
    { k: 't', x: 10, y: 40, t: word('d') },
  ]);
  assert.deepEqual(lines, [
    '0 0 0 rg',
    'BT',
    '/F1 10 Tf',
    '1 0 0 1 10 80 Tm',
    '[<000100020003>] TJ',
    '1 0 0 1 10 60 Tm',
    '[<0004>] TJ',
    'ET',
  ]);
});

test('letter spacing and kerning become numbers between the glyphs', () => {
  const font = new PdfFont(FACE, 'F1');
  assert.equal(tj(font, [unit('a'), unit('b')], 10, 1), '<0001>-100<0002>');
  const kerned = [{ ...unit('a'), ax: 450 }, unit('b')];
  assert.equal(tj(font, kerned, 10), '<0001>50<0002>');
  assert.equal(new GlyphRun().toString(), '');
});

test('text in italics leans when its font has no italic glyphs', () => {
  const { lines } = contentOf([{ k: 't', x: 0, y: 0, t: word('a', { i: true }) }]);
  assert.ok(lines.includes('1 0 0.2126 1 0 100 Tm'));
});

test('the same glyph for another text gets another number', () => {
  const font = new PdfFont(FACE, 'F1');
  const numbers = [unit('a', 7), unit('b', 7), unit('a', 7)].map(each => font.cid(each));
  assert.deepEqual(numbers, [1, 2, 1]);
});

/* ---------- shapes ---------- */

const square = (x, more) => ({ x, y: 10, w: 20, h: 20, geom: 'rect', fill: 'FF0000', ...more });

test('a transparent shape does not make the next one transparent', () => {
  const items = [...shapeItems(square(10, { opacity: 0.5 })), ...shapeItems(square(50))];
  const { lines, content, context } = contentOf(items);
  assert.deepEqual(
    lines.map(line => line.replace(/^.* m .* (f|S|B)$/, 'shape $1')),
    ['1 0 0 rg', 'q /G1 gs', 'shape f', 'Q', 'shape f'],
  );
  assert.deepEqual([...content.used.ExtGState.keys()], ['G1']);
  assert.deepEqual(context.objects, [{ Type: 'ExtGState', ca: 0.5, CA: 1 }]);
});

test('shapes with the same opacity share an entry', () => {
  const items = [0.5, 0.25, 0.5].flatMap((opacity, at) => shapeItems(square(at * 30, { opacity })));
  const { context, lines } = contentOf(items);
  assert.equal(context.objects.length, 2);
  assert.deepEqual(
    lines.filter(line => line.endsWith('gs')),
    ['q /G1 gs', 'q /G2 gs', 'q /G1 gs'],
  );
});

test('fill and line can have their own opacity', () => {
  const line = { w: 2, color: '0000FF' };
  const { context } = contentOf(shapeItems(square(10, { line, opacity: 0.5, strokeOpacity: 0.2 })));
  assert.deepEqual(context.objects, [{ Type: 'ExtGState', ca: 0.5, CA: 0.2 }]);
});

test('a shape with the opacity 0 has no fill', () => {
  assert.equal(contentOf(shapeItems(square(10, { opacity: 0 }))).content.operators, '');
  const line = { w: 2, color: '0000FF' };
  const { lines, context } = contentOf(shapeItems(square(10, { line, opacity: 0 })));
  assert.match(lines.join('\n'), /^0 0 1 RG 2 w\n10.00 90 m .* S$/);
  assert.deepEqual(context.objects, []);
});

test('an arrowhead is as transparent as its line', () => {
  const arrow = { x: 0, y: 0, w: 50, h: 0, geom: 'line', tail: true };
  const line = { w: 2, color: '0000FF' };
  const [, head] = shapeItems({ ...arrow, line, opacity: 0.9, strokeOpacity: 0.3 });
  assert.equal(head.opacity, 0.3);
});

test('text on a transparent shape stays opaque, and opaque shapes need no entry', () => {
  const text = { k: 't', x: 12, y: 25, t: word('a') };
  const { lines, context } = contentOf([...shapeItems(square(10, { opacity: 0.5 })), text]);
  assert.ok(lines.indexOf('Q') < lines.indexOf('BT'));
  assert.equal(context.objects.length, 1);
  assert.deepEqual(contentOf(shapeItems(square(10, { opacity: 1 }))).context.objects, []);
});

/* ---------- pictures ---------- */

const JPEG = Uint8Array.of(0xff, 0xd8, 1);
const PNG = Uint8Array.of(0x89, 0x50, 1);
function pictures(toPng) {
  const log = [];
  const embed = kind => async data => {
    log.push(kind + ' ' + data.at(-1));
    return { ref: { objectNumber: log.length }, embed: async () => {} };
  };
  const pdf = { embedJpg: embed('jpg'), embedPng: embed('png') };
  return { log, set: new Pictures(pdf, toPng) };
}

test('a picture that is shown several times is embedded once', async () => {
  const { log, set } = pictures();
  const picture = { data: JPEG, mime: 'image/jpeg', w: 10, h: 10 };
  const [one, ...others] = [
    await set.load(picture),
    await set.load({ ...picture, w: 5, h: 5 }),
    await set.load({ ...picture, data: JPEG.slice() }),
  ];
  assert.ok(others.every(image => image === one));
  assert.deepEqual(log, ['jpg 1']);
});

test('what is cut off a picture does not get into the file', async () => {
  const { log, set } = pictures(async () => Uint8Array.of(0xff, 0xd8, 2));
  await set.load({ data: JPEG, mime: 'image/jpeg', crop: [0.5, 0, 0, 0] });
  assert.deepEqual(log, ['jpg 2']);
});

test('the kind of a picture is what it is, not what the document says', async () => {
  const { log, set } = pictures();
  await set.load({ data: PNG, mime: 'image/jpeg' });
  assert.deepEqual([log, set.unreadable], [['png 1'], 0]);
});

test('a huge PNG goes through the browser, because the page would stand still', async () => {
  const sized = (width, height) => {
    const data = new Uint8Array(30);
    data.set(PNG);
    new DataView(data.buffer).setUint32(16, width);
    new DataView(data.buffer).setUint32(20, height);
    return { data, mime: 'image/png' };
  };
  const { log, set } = pictures(async () => Uint8Array.of(0xff, 0xd8, 2));
  await set.load(sized(5000, 8000));
  await set.load(sized(60000, 60000));
  assert.deepEqual(log, ['png 0', 'jpg 2']);
  const { log: nothing, set: without } = pictures(async picture => picture.data);
  assert.equal(await without.load(sized(60000, 60000)), null);
  assert.deepEqual([nothing, without.unreadable], [[], 1]);
});

test('a picture that nobody can read is counted, a message for the user is passed on', async () => {
  const damaged = { data: Uint8Array.of(1, 2, 3), mime: 'image/webp' };
  const { set } = pictures(async () => {
    throw new Error('no picture');
  });
  assert.equal(await set.load(damaged), null);
  assert.equal(set.unreadable, 1);
  const { set: strict } = pictures(async () => {
    throw Object.assign(new Error('This browser blocks canvases.'), { name: 'UserError' });
  });
  await assert.rejects(strict.load(damaged), /blocks canvases/);
});

/* ---------- brackets ---------- */

test('what a bracket changes ends with it', () => {
  const clip = { k: 'clip', x: 0, y: 0, w: 10, h: 10 };
  const red = { k: 'rect', x: 0, y: 0, w: 5, h: 5, fill: 'FF0000' };
  const { lines } = contentOf([red, clip, red, { k: 'end' }, red]);
  const colours = lines.filter(line => line.endsWith('rg')).length;
  assert.deepEqual([colours, lines.indexOf('Q') < lines.lastIndexOf('1 0 0 rg')], [2, true]);
});

test('a page stays whole when brackets do not match', () => {
  const clip = { k: 'clip', x: 0, y: 0, w: 10, h: 10 };
  const text = { k: 't', x: 1, y: 5, t: word('a') };
  for (const items of [
    [clip, clip, text],
    [{ k: 'end' }, text, { k: 'end' }, clip, { k: 'end' }],
  ]) {
    const { lines } = contentOf(items);
    const count = sign => lines.filter(line => line.split(' ')[0] === sign).length;
    assert.equal(count('q'), count('Q'));
    assert.equal(count('BT'), count('ET'));
  }
});

test('a turned shape turns clockwise around its middle', () => {
  const { lines } = contentOf([{ k: 'turn', angle: 90, x: 50, y: 20 }]);
  assert.deepEqual(lines, ['q 0.00000 -1.00000 1.00000 0.00000 -30 130 cm', 'Q']);
});

test('broken numbers in an outline do not break the page', () => {
  const steps = [['M', NaN, 5], ['L', Infinity, 1e30], ['Z']];
  const { content } = contentOf([{ k: 'path', steps, fill: 'FF0000' }]);
  assert.doesNotMatch(content.operators, /NaN|Infinity|e\+/);
});

/* ---------- links ---------- */

test('an address that is already encoded stays as it is', () => {
  const same = [
    'https://example.com/a%2Fb?u=https%3A%2F%2Fexample.org%2F%3Fq%3D1#c',
    'mailto:someone@example.com?subject=a%20b',
  ];
  for (const address of same) assert.equal(addressOf(address), address);
});

test('letters, spaces and signs in an address are encoded', () => {
  assert.equal(addressOf('https://example.com/é (1)\\'), 'https://example.com/%C3%A9%20%281%29%5C');
  assert.equal(addressOf('https://example.com/100%'), 'https://example.com/100%25');
  assert.equal(addressOf('https://example.com/\ud800'), 'https://example.com/%EF%BF%BD');
});

test('links lead to addresses and to places in the document, but do not start anything else', () => {
  const PDFLib = { PDFName: { of: name => '/' + name }, PDFString: { of: text => text } };
  const context = newContext();
  const place = { x: 0, y: 10, w: 20, h: 10 };
  const targets = [
    'https://example.com/',
    '#here',
    '#gone',
    'javascript:alert(1)',
    'file:///etc/hosts',
  ];
  const links = targets.map(href => ({ ...place, href }));
  const places = new Map([['here', { page: 'page 3', y: 70 }]]);
  assert.equal(linksOf(PDFLib, context, { links, height: 100 }, places).length, 2);
  const [toAddress, , toPlace] = [context.objects[0], null, context.objects[1]];
  assert.deepEqual([toAddress.A.URI, toAddress.Rect], ['https://example.com/', [0, 80, 20, 90]]);
  assert.deepEqual(toPlace.Dest, ['page 3', '/XYZ', null, 70, null]);
});
