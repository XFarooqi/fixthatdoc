import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCore } from './core.mjs';

const DC = loadCore();
const latin = text => Uint8Array.from(text, character => character.charCodeAt(0));
const kind = (name, content, type = '') => DC.sniff(new File([content], name, { type }));

/**
 * Text in an old Windows character set, made by turning the decoder around. Node reads the bytes
 * 0x80 to 0x9f of windows-1252 wrongly (browsers do not), so the samples do without them.
 */
function encode(text, label) {
  const table = new Map();
  for (let byte = 0; byte < 256; byte++)
    table.set(new TextDecoder(label).decode(Uint8Array.of(byte)), byte);
  return Uint8Array.from(text, character => {
    assert.ok(table.has(character), character + ' is not in ' + label);
    return table.get(character);
  });
}

test('the content decides, not the name', async () => {
  assert.equal(await kind('photo.png', latin('\xff\xd8\xff\xe0')), 'jpeg');
  assert.equal(await kind('photo.jpg', latin('\x89PNG\r\n\x1a\n')), 'png');
  assert.equal(await kind('x', latin('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(await kind('x', latin('\0\0\0\x18ftypheic\0\0\0\0mif1heic')), 'heic');
  assert.equal(await kind('x', latin('\0\0\0\x18ftypavif\0\0\0\0mif1miaf')), 'avif');
  assert.equal(await kind('x', latin('II*\0')), 'tiff');
  assert.equal(await kind('scan.txt', latin('%PDF-1.7\n')), 'pdf');
  assert.equal(await kind('scan.pdf', latin('junk\n%PDF-1.4\n')), 'pdf');
});

/** A ZIP file with empty entries. Only the names matter here. */
function zip(names, { claimedSize } = {}) {
  const parts = names.map(name => {
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(name.length, 28);
    return Buffer.concat([entry, Buffer.from(name)]);
  });
  const directory = Buffer.concat(parts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt32LE(claimedSize ?? directory.length, 12);
  end.writeUInt32LE(4, 16);
  return Buffer.concat([Buffer.from('PK\x03\x04'), directory, end]);
}

test('a ZIP file is told from Office files by what is in it', async () => {
  const types = '[Content_Types].xml';
  assert.equal(await kind('a.docx', zip([types, 'word/document.xml'])), 'docx');
  assert.equal(await kind('a.xlsx', zip([types, 'xl/workbook.xml'])), 'xlsx');
  assert.equal(await kind('a.xlsb', zip([types, 'xl/workbook.bin'])), 'xlsb');
  assert.equal(await kind('a.pptx', zip([types, 'ppt/presentation.xml'])), 'pptx');
  assert.equal(await kind('a.zip', zip(['word/holiday.jpg', 'xl/notes.txt'])), 'zip');
  assert.equal(await kind('a.docx', zip([types, 'word/a.xml'], { claimedSize: 4e9 })), 'docx');
});

test('a ZIP file with a PDF in it is not a PDF', async () => {
  const packed = Buffer.concat([Buffer.from('PK\x03\x04 one.pdf %PDF-1.7'), zip(['one.pdf'])]);
  assert.equal(await kind('results.zip', packed), 'zip');
});

/** A TIFF file whose first directory has these tags, each with a small number. */
function tiff(tags) {
  const file = Buffer.alloc(8 + 2 + tags.length * 12 + 4);
  file.write('II*\0', 'latin1');
  file.writeUInt32LE(8, 4);
  file.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, value], i) => {
    file.writeUInt16LE(tag, 10 + i * 12);
    file.writeUInt16LE(4, 12 + i * 12);
    file.writeUInt32LE(1, 14 + i * 12);
    file.writeUInt32LE(value, 18 + i * 12);
  });
  return file;
}

test('raw photos are not mistaken for the small preview in them', async () => {
  const width = [256, 160];
  assert.equal(await kind('scan.tif', tiff([[254, 0], width])), 'tiff');
  assert.equal(await kind('layers.tif', tiff([[254, 0], width, [330, 8]])), 'tiff');
  assert.equal(await kind('photo.nef', tiff([[254, 1], width, [330, 8]])), 'raw');
  assert.equal(await kind('photo.dng', tiff([width, [50706, 1]])), 'raw');
  assert.equal(await kind('photo.cr2', latin('II*\0\x10\0\0\0CR\x02\0')), 'raw');
  assert.equal(await kind('photo.cr3', latin('\0\0\0\x18ftypcrx \0\0\0\x01crx isom')), 'raw');
  assert.equal(await kind('photo.raf', latin('FUJIFILMCCD-RAW 0201')), 'raw');
});

test('pictures that are easily missed', async () => {
  const bmp = Buffer.alloc(60);
  bmp.write('BM', 'latin1');
  bmp.writeUInt32LE(40, 14);
  assert.equal(await kind('photo.jpg', bmp), 'bmp');
  assert.equal(await kind('many.ico', latin('\0\0\x01\0\0\x01')), 'ico');
  assert.equal(await kind('new.jxl', latin('\xff\x0a\xfa\x1f\x41')), 'jxl');
  const comment = '<!-- ' + 'drawn by a program that talks a lot '.repeat(100) + '-->';
  assert.equal(await kind('late.svg', '<?xml version="1.0"?>' + comment + '<svg/>'), 'svg');
  assert.equal(await kind('entities.svg', '<!DOCTYPE svg [ <!ENTITY a "b"> ]>\n<svg/>'), 'svg');
  assert.equal(await kind('wide.svg', Buffer.from('\ufeff<svg></svg>', 'utf16le')), 'svg');
});

test('hostile files do not take long', async () => {
  const start = performance.now();
  await kind('a', '<!---->'.repeat(9000) + 'x');
  await kind('b', '<!doctype ' + '[ ] '.repeat(16000));
  assert.ok(performance.now() - start < 1000);
});

test('text that talks about PDF, BM or svg is still text', async () => {
  assert.equal(await kind('notes.md', '# How %PDF-1.7 files start'), 'md');
  assert.equal(await kind('notes.txt', 'BMW is a car'), 'txt');
  assert.equal(await kind('page.html', '<p><svg></svg></p>'), 'html');
  assert.equal(await kind('logo', '<svg xmlns="http://www.w3.org/2000/svg">'), 'svg');
  assert.equal(await kind('page', '<!doctype html><p><svg></svg></p>'), 'html');
  assert.equal(await kind('reader.py', 'if data.startswith(b"%PDF-1"):'), 'txt');
});

test('a PDF after other data is found by its end', async () => {
  const pdf = 'From: a@b.example\n\n%PDF-1.4\n1 0 obj\nendobj\nstartxref\n9\n%%EOF';
  assert.equal(await kind('download', pdf), 'pdf');
  assert.equal(await kind('scan.pdf', 'junk %PDF-1.4'), 'pdf');
});

test('plain text is recognised by its name or by being readable', async () => {
  assert.equal(await kind('a.tsv', 'a\tb'), 'csv');
  assert.equal(await kind('a.json', '{}'), 'json');
  assert.equal(await kind('film.srt', '1\n00:00:01 --> 00:00:02\nHello'), 'txt');
  assert.equal(await kind('data.bin', Uint8Array.of(1, 2, 3, 200)), 'unknown');
  assert.equal(await kind('wide.csv', latin('a\0,\0b\0')), 'csv');
  assert.equal(await kind('wide.bin', latin('a\0,\0b\0')), 'unknown');
  assert.equal(await kind('broken.csv', latin('a\0\0\0\x01\x02')), 'unknown');
  assert.equal(await kind('letter.rtf', '{\\rtf1\\ansi Hello}', 'text/rtf'), 'rtf');
});

test('text is read in the character set it was written in', () => {
  const read = bytes => DC.readText(bytes);
  assert.deepEqual(read(new TextEncoder().encode('Zürich شناختی')), { text: 'Zürich شناختی' });
  assert.deepEqual(read(latin('\xff\xfeA\0b\0')), { text: 'Ab' });
  assert.deepEqual(read(latin('\xfe\xff\0A\0b')), { text: 'Ab' });
  assert.deepEqual(read(latin('A\0b\0')), { text: 'Ab' });
  assert.deepEqual(read(latin('\0A\0b')), { text: 'Ab' });
  const urdu = 'نام، شہر\nعلی، لاہور 5';
  assert.deepEqual(read(new Uint8Array(Uint16Array.from(urdu, c => c.charCodeAt(0)).buffer)), {
    text: urdu,
  });
  for (const [label, guess, text] of [
    ['windows-1252', /Western/, 'Übergrößen für Größe 42, café à la crème, 5 £, señor «quoted»'],
    ['windows-1252', /Western/, 'only a «quote» and 5 £'],
    [
      'windows-1256',
      /Arabic/,
      'رقم الهوية,الاسم الكامل,تاريخ الميلاد\n1234567890,محمد أحمد,1990-01-01',
    ],
    ['windows-1251', /Cyrillic/, 'Фамилия;Имя;Дата рождения\nИванов;Иван;01.01.1990'],
    ['windows-1253', /Greek/, 'Επώνυμο;Όνομα;Ημερομηνία γέννησης'],
    ['windows-1255', /Hebrew/, 'שם משפחה;שם פרטי;תאריך לידה'],
  ]) {
    const result = read(encode(text, label));
    assert.equal(result.text, text);
    assert.match(result.guess, guess);
  }
});

test('a refused file gets advice that fits it', () => {
  const tool = { accept: ['pdf', 'image'] };
  const reason = file => DC.rejectReason(file, tool);
  assert.match(reason({ name: 'a.doc', kind: 'doc' }), /save it as DOCX/);
  assert.match(reason({ name: 'a.pages', kind: 'iwork' }), /export it as PDF/);
  assert.match(reason({ name: 'a.zip', kind: 'zip' }), /It accepts PDF, JPG, PNG/);
  assert.match(reason({ name: 'a.nef', kind: 'raw' }), /export it as JPG or TIFF/);
  // Other tools read these, so "cannot be read here" would be wrong.
  for (const known of ['xls', 'ods', 'docx'])
    assert.match(reason({ name: 'a.' + known, kind: known }), /not a file this tool can read/);
  assert.match(DC.rejectReason({ name: 'a.zip', kind: 'zip' }), /No tool here can open "a.zip"/);
});
