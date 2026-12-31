// Builds vendor/office. scripts/engine.mjs tells how to run it. The fonts and the language data come
// from scripts/make_data.py, which has to run once before. DATA names another place for them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, licenceFile, pack } from '../scripts/engine.mjs';

const engine = new Engine(import.meta.dirname);
const data = path => readFileSync(join(process.env.DATA || join(engine.folder, 'data'), path));

/** A library as a script that puts its exports into one global object. */
const library = (contents, globalName) => () =>
  engine.bundle({
    stdin: { contents, resolveDir: engine.folder },
    globalName,
    define: { global: 'globalThis' },
  });

const packageFile = path => () => engine.file(path);

const fonts = (file, name, ...members) => ({
  name,
  version: '',
  license: 'OFL-1.1',
  url: 'https://github.com/google/fonts',
  file: 'office/' + file,
  make: () => pack(members.map(member => [member, data('fonts/' + member + '.ttf')])),
});

const harfbuzz = {
  version: engine.versions('harfbuzzjs'),
  license: 'MIT',
  url: 'https://github.com/harfbuzz/harfbuzzjs',
};
const tesseract = { version: engine.versions('tesseract.js-core') };

const language = (code, name) => ({
  name: 'Text recognition for ' + name,
  version: 'tessdata_fast 4.1.0',
  license: 'Apache-2.0',
  url: 'https://github.com/tesseract-ocr/tessdata_fast',
  file: 'office/ocr-' + code + '.bin',
  make: () => data('tess/' + code + '.traineddata'),
});

const licences = () =>
  licenceFile('LICENCES OF THE DOCUMENT PARTS', [
    ...engine.bundledLicences(),
    ...['harfbuzzjs', 'tesseract.js-core'].map(name => [
      engine.versions(name),
      engine.packageLicence(name),
    ]),
    ...readdirSync(join(engine.folder, 'licences'))
      .sort()
      .map(file => [file.replace(/\.txt$/, ''), engine.licence(file)]),
  ]);

await engine.build({
  'office-engine': {
    name: 'Document engine, with bidi-js, marked, DOMPurify and fflate',
    version: engine.versions('bidi-js', 'marked', 'dompurify', 'fflate'),
    license: 'MIT; DOMPurify MPL-2.0 or Apache-2.0',
    url: '',
    file: 'office/engine.js',
    make: () => engine.bundle({ entryPoints: ['src/main.js'], globalName: 'OfficeEngine' }),
  },
  harfbuzz: {
    ...harfbuzz,
    name: 'HarfBuzz, shaping text',
    file: 'office/harfbuzz.wasm',
    make: packageFile('harfbuzzjs/dist/harfbuzz.wasm'),
  },
  'harfbuzz-subset': {
    ...harfbuzz,
    name: 'HarfBuzz, reducing fonts',
    file: 'office/harfbuzz-subset.wasm',
    make: packageFile('harfbuzzjs/dist/harfbuzz-subset.wasm'),
  },
  'fonts-arial': fonts(
    'fonts-arial.bin',
    'Arimo, stands in for Arial',
    'Arimo-VF',
    'Arimo-Italic-VF',
  ),
  'fonts-calibri': fonts(
    'fonts-calibri.bin',
    'Carlito, stands in for Calibri',
    'Carlito-Regular',
    'Carlito-Bold',
    'Carlito-Italic',
    'Carlito-BoldItalic',
  ),
  'fonts-times': fonts(
    'fonts-times.bin',
    'Tinos, stands in for Times New Roman',
    'Tinos-Regular',
    'Tinos-Bold',
    'Tinos-Italic',
    'Tinos-BoldItalic',
  ),
  'fonts-courier': fonts(
    'fonts-courier.bin',
    'Cousine, stands in for Courier New',
    'Cousine-Regular',
    'Cousine-Bold',
  ),
  'fonts-arabic': fonts('fonts-arabic.bin', 'Noto Naskh Arabic', 'NotoNaskhArabic'),
  'fonts-nastaliq': fonts('fonts-nastaliq.bin', 'Noto Nastaliq Urdu', 'NotoNastaliqUrdu'),
  'fonts-symbols': fonts('fonts-symbols.bin', 'Noto Sans Symbols 2', 'Symbols'),
  sheetjs: {
    name: 'SheetJS',
    version: engine.version('xlsx'),
    license: 'Apache-2.0',
    url: 'https://sheetjs.com',
    file: 'office/sheetjs.js',
    // Old spreadsheets need the tables of their character sets.
    make: library(
      "import * as X from 'xlsx'; import * as cpt from 'xlsx/dist/cpexcel.full.mjs'; X.set_cptable(cpt); export * from 'xlsx'",
      'XLSX',
    ),
  },
  docx: {
    name: 'docx',
    version: engine.versions('docx', 'jszip'),
    license: 'MIT',
    url: 'https://github.com/dolanmiu/docx',
    file: 'office/docx.js',
    make: library("export * from 'docx'", 'Docx'),
  },
  pptxgenjs: {
    name: 'PptxGenJS',
    version: engine.versions('pptxgenjs', 'jszip'),
    license: 'MIT',
    url: 'https://github.com/gitbrent/PptxGenJS',
    file: 'office/pptxgenjs.js',
    make: library("import P from 'pptxgenjs'; export { P }", 'PptxLib'),
  },
  tesseract: {
    ...tesseract,
    name: 'Tesseract loader',
    license: 'Apache-2.0',
    url: 'https://github.com/naptha/tesseract.js-core',
    file: 'office/tesseract.js',
    make: packageFile('tesseract.js-core/tesseract-core-simd-lstm.js'),
  },
  'tesseract-wasm': {
    ...tesseract,
    name: 'Tesseract, with Leptonica',
    license: 'Apache-2.0, BSD-2-Clause',
    url: 'https://github.com/tesseract-ocr/tesseract',
    file: 'office/tesseract.wasm',
    make: packageFile('tesseract.js-core/tesseract-core-simd-lstm.wasm'),
  },
  'ocr-eng': language('eng', 'English'),
  'ocr-ara': language('ara', 'Arabic'),
  'ocr-urd': language('urd', 'Urdu'),
  'office-licences': {
    name: 'Licences of the document parts',
    version: '',
    license: '',
    url: '',
    file: 'office/licences.txt',
    last: true,
    make: licences,
  },
});
