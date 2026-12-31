// What stands in the PDF files that the document engine writes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFLib, documentOf, textOf, toPdf } from './office-engine.mjs';

const { PDFArray, PDFDict, PDFName, PDFRawStream, decodePDFRawStream } = PDFLib;
const name = PDFName.of;
const objectsOf = (pdf, key, value) =>
  pdf.context
    .enumerateIndirectObjects()
    .map(([, object]) => (object instanceof PDFRawStream ? object.dict : object))
    .filter(object => object instanceof PDFDict && object.get(name(key)) === name(value));

test('the language of a document cannot smuggle anything into the PDF', async () => {
  const lang = 'en) /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> /Foo (x';
  const { pdf } = await toPdf(documentOf([textOf('Text')], { meta: { lang } }));
  assert.deepEqual(
    [pdf.catalog.get(name('Lang')), pdf.catalog.get(name('OpenAction'))],
    [undefined, undefined],
  );
});

test('language, title and author of a document are in the PDF', async () => {
  const meta = { lang: 'ar-SA', title: 'Offer (draft) \\', author: 'Someone' };
  const { pdf } = await toPdf(documentOf([textOf('Text')], { meta }));
  assert.equal(String(pdf.catalog.get(name('Lang'))), '(ar-SA)');
  assert.deepEqual([pdf.getTitle(), pdf.getAuthor()], [meta.title, meta.author]);
});

test('every font is in the file once, with a few glyphs only', async () => {
  const pages = Array.from({ length: 5 }, () => [
    textOf('The same words'),
    textOf('Bold', { b: true }),
  ]);
  const { pdf, bytes } = await toPdf(documentOf(pages.flat()));
  const files = objectsOf(pdf, 'Type', 'FontDescriptor');
  assert.equal(files.length, 2);
  assert.ok(bytes.length < 12000, String(bytes.length));
});

/** The text of the first page as a PDF reader copies it, from the CIDs and the ToUnicode maps. */
function copiedText(pdf) {
  const page = pdf.getPage(0).node;
  const content = page.Contents();
  const bytes = decodePDFRawStream(
    content instanceof PDFArray ? content.lookup(0) : content,
  ).decode();
  const maps = new Map();
  for (const [font, ref] of page.Resources().lookup(name('Font'), PDFDict).entries()) {
    const stream = pdf.context.lookup(pdf.context.lookup(ref).get(name('ToUnicode')));
    const map = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
    const lines = [...map.matchAll(/^<([0-9A-F]{4})> <([0-9A-F]+)>$/gm)];
    const letters = hex =>
      String.fromCharCode(...hex.match(/.{4}/g).map(unit => parseInt(unit, 16)));
    maps.set(String(font), new Map(lines.map(([, cid, hex]) => [cid, letters(hex)])));
  }
  let text = '';
  let font;
  for (const [, next, array] of new TextDecoder('latin1')
    .decode(bytes)
    .matchAll(/(\/F\d+) [\d.]+ Tf|\[(.*?)\] TJ/g)) {
    if (next) font = maps.get(next);
    else
      for (const [cid] of array.replace(/>[^<]*</g, '').matchAll(/[0-9A-F]{4}/g))
        text += font.get(cid);
  }
  return text;
}

test('text can be copied, also ligatures and signs', async () => {
  const { pdf } = await toPdf(documentOf([textOf('Office fi é – 12 €')]));
  assert.equal(copiedText(pdf), 'Office fi é – 12 €');
});

test('accents that are written as letters of their own are not lost', async () => {
  const { pdf } = await toPdf(documentOf([textOf('U\u0308ber Cafe\u0301, m\u0302')]));
  assert.equal(copiedText(pdf), 'Über Café, m\u0302');
});

test('a very long text without any space is broken into full lines, in a short time', async () => {
  const start = performance.now();
  const letters = 'abcdefghij'.repeat(10000);
  const { pdf, pages } = await toPdf(documentOf([textOf(letters)]));
  assert.ok(performance.now() - start < 5000);
  assert.equal(pages, 20);
  assert.ok(letters.startsWith(copiedText(pdf)));
  const arabic = 'سلامعليكم'.repeat(5000);
  assert.ok((await toPdf(documentOf([textOf(arabic)]))).pages > 5);
  assert.ok(performance.now() - start < 10000);
});

test('Arabic text is copied letter by letter, from right to left', async () => {
  const words = 'لا إله';
  const { pdf } = await toPdf(documentOf([textOf(words)]));
  const visual = copiedText(pdf);
  assert.deepEqual([...visual].sort(), [...words].sort());
  assert.equal(visual[0], 'ه');
});

test('a link inside of the document leads to its place', async () => {
  const target = { ...textOf('The end'), bookmarks: ['end'] };
  const blocks = [textOf('Go', { href: '#end' }), { t: 'pagebreak' }, target];
  const { pdf } = await toPdf(documentOf(blocks));
  const [link] = objectsOf(pdf, 'Subtype', 'Link');
  assert.equal(link.lookup(name('Dest'), PDFArray).get(0), pdf.getPage(1).ref);
});

test('the conversion pauses again and again, and Stop ends it', async () => {
  const blocks = Array.from({ length: 3000 }, (_, at) => textOf(`Paragraph ${at} `.repeat(20)));
  let count = 0;
  const pause = async () => {
    count++;
    if (count === 3) throw new Error('stopped');
  };
  await assert.rejects(toPdf(documentOf(blocks), { pause }), /stopped/);
});
