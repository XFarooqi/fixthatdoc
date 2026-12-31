// Fonts of a redacted file hold the letters that are left, and nothing about others (engine-pdf/src/font-marks.js,
// font-rebuild.js, font-check.js). The samples are read again with the PDF library alone, not with the engine.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './pdf-modules.mjs';
import { cff, trueType, type1 } from './pdf-small-fonts.mjs';

const { N, PDFArray, PDFDict, PDFDocument, PDFRawStream, PDFString } = await load('doc');
const { strings } = await load('content');
const { Sight, changedFonts } = await load('font-check');
const { markFonts } = await load('font-marks');
const { rebuildFonts } = await load('font-rebuild');

const SECRET = 'Zoe'; // the first word of every sample
const REST = 'one tree';
const NAMES = { Z: 'Z', o: 'o', e: 'e', n: 'n', t: 't', r: 'r', ' ': 'space' };
const WIDTHS = { Z: 611, o: 500, e: 444, n: 505, t: 278, r: 333, ' ': 250 };
const FIRST = 33; // the first code
const ORDER = [...new Set(SECRET + REST)]; // the letters are counted in the order of their first use

/** One letter with a shape of its own. */
const letterOf = char => ({
  name: NAMES[char],
  char,
  width: WIDTHS[char],
  points: char === ' ' ? [] : [[20, 0], [WIDTHS[char] - 30, 10 + char.charCodeAt(0)], [40, 700]], // prettier-ignore
});
const LETTERS = ORDER.map(letterOf);

const latin = text => Uint8Array.from(text, char => char.charCodeAt(0));
const hex = (value, digits) => value.toString(16).padStart(digits, '0');

const openPdf = bytes => PDFDocument.load(bytes, { updateMetadata: false });
const writePdf = doc => doc.save({ useObjectStreams: false, updateFieldAppearances: false });

/* ---------- samples ---------- */

const streamOf = (context, data, entries = {}) =>
  context.register(PDFRawStream.of(context.obj({ ...entries, Length: data.length }), data));

const toUnicode = (context, chars, size, first = FIRST) => {
  const lines = chars.map(
    (char, i) => `<${hex(first + i, size * 2)}> <${hex(char.charCodeAt(0), 4)}>`,
  );
  return streamOf(context, latin(`${lines.length} beginbfchar ${lines.join('\n')} endbfchar`));
};

const descriptor = (context, name, program) =>
  context.register(
    context.obj({
      Type: 'FontDescriptor',
      FontName: name,
      Flags: 4,
      FontBBox: [0, 0, 700, 800],
      ItalicAngle: 0,
      Ascent: 800,
      Descent: -200,
      CapHeight: 700,
      StemV: 80,
      ...program,
    }),
  );

const simple = (context, kind, name, program, more) =>
  context.register(
    context.obj({
      Type: 'Font',
      Subtype: kind,
      BaseFont: name,
      FirstChar: FIRST,
      LastChar: FIRST + ORDER.length - 1,
      Widths: ORDER.map(char => WIDTHS[char]),
      ToUnicode: toUnicode(context, ORDER, 1),
      FontDescriptor: descriptor(context, name, program(context)),
      ...more,
    }),
  );

const NAME = 'QWERTY+Sample';
const trueTypeFile = (context, more) => ({
  FontFile2: streamOf(context, trueType(LETTERS, { isSymbolic: true }), more),
});
const FONTS = {
  TrueType: (context, name = NAME) => simple(context, 'TrueType', name, trueTypeFile),
  CFF: context =>
    simple(context, 'Type1', NAME, () => ({
      FontFile3: streamOf(context, cff(LETTERS), { Subtype: 'Type1C' }),
    })),
  'Type 1': context =>
    simple(context, 'Type1', NAME, () => ({ FontFile: streamOf(context, type1(LETTERS)) })),
  'two bytes': context => {
    const inner = context.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: NAME,
      CIDToGIDMap: 'Identity',
      W: [1, ORDER.map(char => WIDTHS[char])],
      FontDescriptor: descriptor(context, NAME, trueTypeFile(context)),
    });
    return context.register(
      context.obj({
        Type: 'Font',
        Subtype: 'Type0',
        BaseFont: NAME,
        Encoding: 'Identity-H',
        DescendantFonts: [context.register(inner)],
        ToUnicode: toUnicode(context, ORDER, 2, 1),
      }),
    );
  },
  drawings: context => {
    const drawings = ORDER.map((char, i) => [
      'a' + i,
      streamOf(context, latin(`${WIDTHS[char]} 0 0 0 600 700 d1 ${i} 0 ${100 + i} 600 re f`)),
    ]);
    return context.register(
      context.obj({
        Type: 'Font',
        Subtype: 'Type3',
        FontBBox: [0, 0, 700, 800],
        FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
        FirstChar: FIRST,
        LastChar: FIRST + ORDER.length - 1,
        Widths: ORDER.map(char => WIDTHS[char]),
        Encoding: { Differences: [FIRST, ...drawings.map(([name]) => name)] },
        CharProcs: Object.fromEntries(drawings),
        Resources: {},
        ToUnicode: toUnicode(context, ORDER, 1),
      }),
    );
  },
};

/** A string of the drawing instructions. size: how many bytes a letter has. */
const written = (text, size = 1) =>
  '<' + [...text].map(char => hex(ORDER.indexOf(char) + (size > 1 ? 1 : FIRST), size * 2)).join('') + '>'; // prettier-ignore
const show = (text, size) => `BT /F1 20 Tf 50 700 Td ${written(text, size)} Tj ET`;

/** pages: [{ fonts: { F1: font }, content }], made by a function of the context. */
async function makeFile(makePages) {
  const doc = await PDFDocument.create();
  for (const { fonts, content } of makePages(doc.context, doc)) {
    const { node } = doc.addPage([400, 800]);
    node.set(N('Resources'), doc.context.obj({ Font: fonts }));
    node.set(N('Contents'), streamOf(doc.context, latin(content)));
  }
  return doc;
}

/** Does what a redaction does: the text of the first page is replaced by another one, then the fonts are rebuilt. */
async function redact(doc, content) {
  markFonts(doc, [0], []);
  doc.getPages()[0].node.set(N('Contents'), streamOf(doc.context, latin(content)));
  const bytes = await writePdf(doc);
  for (let except = []; ;) {
    const now = await openPdf(bytes);
    const { failed, kept } = rebuildFonts(now, { except });
    if (!failed.length) return { doc: await openPdf(await writePdf(now)), kept };
    except = [...except, ...failed];
  }
}

/* ---------- reading the result without the engine ---------- */

const latinOf = bytes => String.fromCharCode(...bytes);
const contentOf = (doc, page) => {
  const content = doc.getPages()[page].node.lookup(N('Contents'));
  return content instanceof PDFArray ? content.lookup(0).getContents() : content.getContents();
};
const fontOn = (doc, page, name = 'F1') =>
  doc.getPages()[page].node.lookup(N('Resources')).lookup(N('Font'))?.lookup(N(name));

async function textTable(stream) {
  const packed = stream.dict.get(N('Filter'));
  const data = stream.getContents();
  const bytes = packed
    ? new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()) // prettier-ignore
    : data;
  const [, list] = latinOf(bytes).split('beginbf');
  const pairs = list.matchAll(/<([\da-f]+)>\s*<([\da-f]+)>/gi);
  return new Map([...pairs].map(([, code, text]) => [parseInt(code, 16), String.fromCharCode(parseInt(text, 16))])); // prettier-ignore
}

async function textOn(doc, page, { size = 1, name } = {}) {
  const table = await textTable(fontOn(doc, page, name).lookup(N('ToUnicode')));
  const [{ bytes }] = strings(contentOf(doc, page));
  let text = '';
  for (let at = 0; at < bytes.length; at += size)
    text += table.get(size > 1 ? bytes[at] * 256 + bytes[at + 1] : bytes[at]);
  return { text, table };
}

/* ---------- what is left ---------- */

for (const [kind, make] of Object.entries(FONTS)) {
  const size = kind === 'two bytes' ? 2 : 1;

  test(`${kind}: only the letters that are left are known, in the order of the alphabet`, async () => {
    const file = await makeFile(context => [
      { fonts: { F1: make(context) }, content: show(SECRET + REST, size) },
    ]);
    const { doc, kept } = await redact(file, show(REST, size));
    assert.deepEqual(kept, []);
    const { text, table } = await textOn(doc, 0, { size });
    assert.equal(text, REST);
    const wanted = [...new Set(REST)].sort();
    assert.deepEqual([...table.values()].sort(), wanted, 'letters in the table for searching');
    const inOrder = [...table].sort((a, b) => a[0] - b[0]).map(([, char]) => char);
    assert.deepEqual(inOrder, wanted, 'order of the codes');
    if (size > 1) return;
    const font = fontOn(doc, 0);
    const widths = font.lookup(N('Widths')).asArray().map(Number);
    const first = Number(font.get(N('FirstChar')));
    const codes = [...table.keys()];
    assert.equal(first, Math.min(...codes));
    assert.equal(widths.length, Math.max(...codes) - first + 1);
    for (const [code, char] of table) assert.equal(Math.round(widths[code - first]), WIDTHS[char]);
  });
}

test('a font has the same content whatever the removed word was', async () => {
  const results = [];
  for (const secret of [SECRET, 'not', 'Zero']) {
    const file = await makeFile(context => [
      { fonts: { F1: FONTS.TrueType(context) }, content: show(secret + REST) },
    ]);
    const { doc } = await redact(file, show(REST));
    results.push(Buffer.from(await writePdf(doc)).toString('latin1'));
  }
  assert.equal(results[1], results[0]);
  assert.equal(results[2], results[0]);
});

test('the box of drawn letters stays only when no removed letter can have shaped it', async () => {
  const boxAfter = async ({ box, coloured, before }) => {
    const file = await makeFile(context => {
      const font = FONTS.drawings(context);
      const dict = context.lookup(font);
      dict.set(N('FontBBox'), context.obj(box));
      const drawing = streamOf(context, latin(`${WIDTHS[coloured]} 0 d0 1 0 0 rg 0 0 90 90 re f`));
      dict.lookup(N('CharProcs')).set(N('a' + ORDER.indexOf(coloured)), drawing);
      return [{ fonts: { F1: font }, content: show(before) }];
    });
    const { doc } = await redact(file, show(REST));
    return fontOn(doc, 0).lookup(N('FontBBox')).asArray().map(Number);
  };
  const unknown = [0, 0, 0, 0];
  const [stays, goes] = [REST[0], ORDER.find(char => !REST.includes(char))];
  const wide = [-50, -60, 900, 950];
  const tight = [0, 0, 600, 700]; // as large as the letters
  assert.deepEqual(await boxAfter({ box: wide, coloured: stays, before: SECRET + REST }), wide);
  assert.deepEqual(await boxAfter({ box: tight, coloured: stays, before: SECRET + REST }), unknown);
  assert.deepEqual(await boxAfter({ box: wide, coloured: goes, before: SECRET + REST }), unknown);
});

test('a font that nothing shows any more is gone', async () => {
  const file = await makeFile(context => [
    { fonts: { F1: FONTS.TrueType(context) }, content: show(SECRET) },
  ]);
  const { doc, kept } = await redact(file, '');
  assert.deepEqual(kept, []);
  assert.equal(fontOn(doc, 0), undefined);
  assert.equal(doc.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFDict && object.get(N('FontFile2'))).length, 0); // prettier-ignore
});

test('letters that another page shows stay, and that page is written with the new codes', async () => {
  const file = await makeFile(context => {
    const fonts = { F1: FONTS.TrueType(context) };
    return [
      { fonts, content: show(SECRET + REST) },
      { fonts, content: show('Zeno') },
    ];
  });
  const { doc } = await redact(file, show(REST));
  assert.equal((await textOn(doc, 0)).text, REST);
  const { text, table } = await textOn(doc, 1);
  assert.equal(text, 'Zeno');
  assert.deepEqual([...table.values()].sort(), [...new Set(REST + 'Zeno')].sort());
});

/* ---------- which fonts ---------- */

/** The names of the fonts that a redaction of the first page would rebuild. */
async function markedNames(makePages) {
  const doc = await makeFile(makePages);
  markFonts(doc, [0], []);
  return doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter(object => object instanceof PDFDict && object.get(N('DcLetters')))
    .map(font => font.lookup(N('BaseFont')).decodeText());
}
/** One page for every font. */
const eachOnAPage = fonts => fonts.map(font => ({ fonts: { F1: font }, content: show(REST) }));

test('fonts that share something with a font on a redacted page are rebuilt too, also in a chain', async () => {
  const names = await markedNames(context => {
    const shared = trueTypeFile(context);
    const table = toUnicode(context, ORDER, 1);
    const make = (name, program, more) => simple(context, 'TrueType', name, program, more);
    const other = letters => () => ({ FontFile2: streamOf(context, trueType(letters)) });
    return eachOnAPage([
      make('AAAAAB+First', () => shared),
      make('AAAAAC+SameFile', () => shared, { ToUnicode: table }),
      make('AAAAAD+SameTable', other(LETTERS.slice(1)), { ToUnicode: table }),
      make('AAAAAD+SameTable', other(LETTERS.slice(2))),
      make('AAAAAE+Copy', trueTypeFile),
      make('AAAAAF+Stranger', other(LETTERS.slice(3))),
    ]);
  });
  assert.deepEqual(names.sort(), [
    'AAAAAB+First',
    'AAAAAC+SameFile',
    'AAAAAD+SameTable',
    'AAAAAD+SameTable',
    'AAAAAE+Copy',
  ]);
});

test('a font that only other pages use stays as it is', async () => {
  const stranger = trueType(LETTERS.slice(3));
  const file = await makeFile(context => [
    { fonts: { F1: FONTS.TrueType(context) }, content: show(SECRET + REST) },
    { fonts: { F1: simple(context, 'TrueType', 'AAAAAF+Stranger', () => ({ FontFile2: streamOf(context, stranger) })) }, content: show(REST) }, // prettier-ignore
  ]);
  const { doc } = await redact(file, show(REST));
  const font = fontOn(doc, 1);
  assert.equal(font.lookup(N('BaseFont')).decodeText(), 'AAAAAF+Stranger');
  const program = font.lookup(N('FontDescriptor')).lookup(N('FontFile2'));
  assert.deepEqual(Buffer.from(program.getContents()), Buffer.from(stranger));
});

test('a new name comes from no old name, and no two fonts share its first part', async () => {
  const names = ['UZIYMC+One', 'AAAAAA+Two', 'ZZZZZZ+One'];
  const file = await makeFile(context => [
    {
      fonts: Object.fromEntries(
        names.map((name, i) => ['F' + (i + 1), FONTS.TrueType(context, name)]),
      ),
      content: names.map((_, i) => show(SECRET + REST).replace('F1', 'F' + (i + 1))).join('\n'),
    },
  ]);
  const { doc } = await redact(
    file,
    names.map((_, i) => show(REST).replace('F1', 'F' + (i + 1))).join('\n'),
  );
  const now = names.map((_, i) => fontOn(doc, 0, 'F' + (i + 1)));
  const [tags, faces] = [0, 1].map(part => now.map(font => font.lookup(N('BaseFont')).decodeText().split('+')[part])); // prettier-ignore
  assert.equal(new Set(tags).size, names.length);
  for (const name of names) assert.ok(!tags.includes(name.split('+')[0]), name);
  assert.deepEqual(faces, ['One', 'Two', 'One']);
  for (const [i, font] of now.entries())
    assert.equal(
      font.lookup(N('FontDescriptor')).lookup(N('FontName')).decodeText(),
      `${tags[i]}+${faces[i]}`,
    );
});

/* ---------- fonts that stay ---------- */

test('a damaged font stays as it is with a reason, and the other font of the page is rebuilt', async () => {
  const broken = trueType(LETTERS, { isSymbolic: true }).slice(0, 300);
  const content = text => `${show(text)}\n${show(text).replace('F1', 'F2')}`;
  const file = await makeFile(context => [
    {
      fonts: {
        F1: simple(context, 'TrueType', 'AAAAAB+Broken', () => ({ FontFile2: streamOf(context, broken) })), // prettier-ignore
        F2: FONTS.TrueType(context),
      },
      content: content(SECRET + REST),
    },
  ]);
  const { doc, kept } = await redact(file, content(REST));
  assert.deepEqual(kept, [{ font: 'Broken', why: 'the data is damaged or of a rare kind' }]);
  assert.equal(fontOn(doc, 0).lookup(N('BaseFont')).decodeText(), 'AAAAAB+Broken');
  assert.equal((await textOn(doc, 0)).text, REST);
  const table = await textTable(fontOn(doc, 0, 'F2').lookup(N('ToUnicode')));
  assert.ok(![...table.values()].includes('Z'));
});

test('a font with codes from a table that is not in the file stays as it is with a reason', async () => {
  const file = await makeFile(context => {
    const font = FONTS['two bytes'](context);
    context.lookup(font).set(N('Encoding'), N('UniJIS-UTF16-H'));
    return [{ fonts: { F1: font }, content: show(SECRET + REST, 2) }];
  });
  const { kept } = await redact(file, show(REST, 2));
  assert.deepEqual(kept, [{ font: 'Sample', why: 'a table of characters is not in the file' }]);
});

/** A page and a form with a field that people type in, in a font with public codes. */
async function fileWithField(name, letters) {
  const codes = letters.map(({ char }) => char.charCodeAt(0));
  const show = text => `BT /F1 20 Tf 50 700 Td (${text}) Tj ET`;
  const file = await makeFile((context, doc) => {
    const program = () => ({ FontFile2: streamOf(context, trueType(letters)) });
    const font = simple(context, 'TrueType', name, program, {
      Encoding: 'WinAnsiEncoding',
      FirstChar: 32,
      LastChar: 126,
      Widths: Array.from({ length: 95 }, (_, i) => (codes.includes(32 + i) ? 500 : 0)),
    });
    context.lookup(font).delete(N('ToUnicode'));
    const field = context.register(context.obj({ FT: 'Tx', DA: PDFString.of('/F1 12 Tf 0 g') }));
    doc.catalog.set(N('AcroForm'), context.obj({ Fields: [field], DR: { Font: { F1: font } } }));
    return [{ fonts: { F1: font }, content: show(SECRET + REST) }];
  });
  return redact(file, show(REST));
}
test('a font for typing keeps all its letters, and an incomplete one is reported', async () => {
  const usual = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i));
  const all = usual.map((char, i) => ({ ...LETTERS[0], name: 'g' + i, char, width: 500 }));
  const complete = await fileWithField('Sample', all);
  assert.deepEqual(complete.kept, []);
  assert.equal(fontOn(complete.doc, 0).lookup(N('BaseFont')).decodeText(), 'Sample');
  const part = await fileWithField('AAAAAB+Sample', LETTERS);
  assert.deepEqual(part.kept, [{ font: 'Sample', why: 'form fields need all letters for typing' }]);
});

/* ---------- the check of every rebuilt font ---------- */

/** A file as the check sees it: one page that shows some codes in one font. change: of the letter with code 34. */
function sight({ numbers, codes = [33, 34], change = {}, isSpaced = false, font }) {
  const holder = {};
  const reader = {
    codesIn: bytes => [...bytes],
    letter: code => ({ code, meaning: 'ab'[code - 33], width: 500, shape: 'shape ' + code, ...(code === 34 && change) }), // prettier-ignore
    isSpace: code => code === 34,
  };
  const shows = new Map([[0, { font, texts: [{ bytes: codes }], isSpaced }]]);
  const use = {
    units: new Map(codes.length ? [[holder, { shows }]] : [[holder, { shows: new Map() }]]),
  };
  return { holder, sight: new Sight(use, { of: () => reader }, numbers) };
}

function isNoticed(change) {
  const [font, numbers] = [{}, new Map()];
  const before = sight({ numbers, font });
  const after = sight({ numbers, font: change.isOtherFont ? {} : font, ...change });
  const fonts = new Set([font, [...(after.sight.use.units.get(after.holder).shows.values())][0]?.font]); // prettier-ignore
  return changedFonts(before.sight, after.sight, fonts, () => after.holder).has(font);
}

test('the check finds every difference between old and new letters', () => {
  assert.ok(!isNoticed({}), 'no difference');
  const differences = {
    'another meaning': { change: { meaning: 'c' } },
    'no meaning': { change: { meaning: null } },
    'another width': { change: { width: 501 } },
    'another shape': { change: { shape: 'shape 33' } },
    'another place in vertical text': { change: { upright: [1, 2] } },
    'a letter less': { codes: [33] },
    'another order': { codes: [34, 33] },
    'no text': { codes: [] },
    'a wider space': { isSpaced: true },
    'another font': { isOtherFont: true },
  };
  for (const [name, change] of Object.entries(differences)) assert.ok(isNoticed(change), name);
});
