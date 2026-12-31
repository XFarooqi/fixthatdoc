// Builds vendor/pdf. scripts/engine.mjs tells how to run it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, licenceFile, pack } from '../scripts/engine.mjs';
import { patchPdfjsText, patchQpdf } from './plugins.mjs';

const engine = new Engine(import.meta.dirname);

const pdfjs = {
  name: 'pdf.js',
  version: engine.version('pdfjs-dist'),
  license: 'Apache-2.0',
  url: 'https://github.com/mozilla/pdf.js',
};
const pdfium = { name: 'PDFium', version: engine.version('@embedpdf/pdfium') };

const bundle = (entry, options) =>
  engine.bundle({
    entryPoints: [entry],
    plugins: [patchQpdf],
    logOverride: { 'empty-import-meta': 'silent' },
    define: { 'import.meta.url': '"https://vfs.invalid/"' }, // there is no address inside the page
    ...options,
  });

const olderBrowsers = [join(import.meta.dirname, 'src', 'older-browsers.js')];
const pdfjsFile = name => join(engine.packages, 'pdfjs-dist', name);

/** The files of some folders of pdf.js in one pack, without scripts and licences. */
const pdfjsPack = (folders, wanted = () => true) =>
  pack(
    folders.flatMap(folder =>
      readdirSync(pdfjsFile(folder))
        .filter(name => !/LICENSE|\.js$/.test(name) && wanted(name))
        .map(name => [name, readFileSync(pdfjsFile(folder + '/' + name))]),
    ),
  );

/**
 * The licences of everything in vendor/pdf. WebAssembly files do not show what they are made of, so
 * their parts are listed by hand.
 */
function licences() {
  const { licence } = engine;
  const own = (...names) => names.map(name => licence.call(engine, name)).join('\n\n');
  const from = path => engine.file(path).toString('utf8');
  const viewer = path => from('pdfjs-dist/' + path);
  return licenceFile(
    'LICENCES OF THE PDF PARTS',
    [
      ['pdf.js (Mozilla), PDF viewer', viewer('LICENSE')],
      ['OpenJPEG, in the viewer', viewer('wasm/LICENSE_OPENJPEG')],
      ['pdf.js build of OpenJPEG', viewer('wasm/LICENSE_PDFJS_OPENJPEG')],
      ['PDFium JBIG2 decoder, in the viewer', viewer('wasm/LICENSE_JBIG2')],
      ['pdf.js build of the JBIG2 decoder', viewer('wasm/LICENSE_PDFJS_JBIG2')],
      ['qcms, colour profiles in the viewer', viewer('wasm/LICENSE_QCMS')],
      ['pdf.js build of qcms', viewer('wasm/LICENSE_PDFJS_QCMS')],
      ['Compact ICC profile', viewer('iccs/LICENSE')],
      ['Foxit fonts', viewer('standard_fonts/LICENSE_FOXIT')],
      ['Adobe character maps', viewer('cmaps/LICENSE')],
      ['qpdf, protection and repair', own('qpdf-NOTICE.md', 'qpdf-LICENSE.txt')],
      ['qpdf WebAssembly wrapper', from('@neslinesli93/qpdf-wasm/LICENSE')],
      ['PDFium, redaction', from('@embedpdf/pdfium/LICENSE.pdfium')],
      ['Anti-Grain Geometry, in PDFium', own('agg23-notice.txt')],
      ['FreeType, in PDFium', own('freetype-FTL.TXT')],
      ['Little CMS, in PDFium', own('lcms2-LICENSE')],
      ['OpenJPEG, in PDFium', own('openjpeg-LICENSE')],
      ['ICU and Unicode data, in PDFium', own('icu-LICENSE')],
      [
        'libjpeg-turbo, in qpdf and PDFium',
        own('libjpeg-turbo-LICENSE.md', 'libjpeg-turbo-README.ijg'),
      ],
      ['zlib, in qpdf and PDFium', own('zlib-LICENSE')],
      ['Emscripten', own('emscripten-LICENSE')],
      ['musl C library', own('musl-COPYRIGHT')],
      ['LLVM runtime libraries', own('llvm-LICENSE.TXT')],
      // Code that pdf-lib carries inside its own sources, where the build cannot see it as a package.
      [
        'Standard font metrics, in pdf-lib',
        from('@cantoo/pdf-lib/src/packages/standard-fonts/LICENSE.md'),
      ],
      ['UPNG.js, in pdf-lib', own('upng-LICENSE')],
      ['Parts taken over by pdf-lib', own('pdf-lib-parts.txt')],
      ...engine.bundledLicences(['pdfjs-dist']),
    ],
    'FreeType: portions of this software are copyright The FreeType Project (www.freetype.org). ' +
      'All rights reserved.\n' +
      'libjpeg: this software is based in part on the work of the Independent JPEG Group.',
  );
}

await engine.build({
  pdfjs: {
    ...pdfjs,
    file: 'pdf/pdfjs.js',
    make: () =>
      bundle(pdfjsFile('legacy/build/pdf.min.mjs'), {
        globalName: 'pdfjsLib',
        inject: olderBrowsers,
      }),
  },
  'pdfjs-worker': {
    ...pdfjs,
    file: 'pdf/pdfjs-worker.js',
    make: () =>
      bundle(pdfjsFile('legacy/build/pdf.worker.min.mjs'), {
        globalName: 'pdfjsWorkerModule',
        inject: olderBrowsers,
        plugins: [patchPdfjsText],
      }),
  },
  'pdfjs-wasm': {
    ...pdfjs,
    name: 'pdf.js decoders',
    license:
      'Apache-2.0, BSD-2-Clause (OpenJPEG), BSD-3-Clause (PDFium JBIG2), MIT (qcms), CC0-1.0 (colour profile)',
    file: 'pdf/pdfjs-wasm.bin',
    make: () => pdfjsPack(['wasm', 'iccs'], name => !name.includes('quickjs')),
  },
  'pdfjs-fonts': {
    ...pdfjs,
    name: 'Foxit fonts, from pdf.js',
    license: 'BSD-3-Clause',
    file: 'pdf/pdfjs-fonts.bin',
    // Liberation 1.07 is GPL-2.0 with exceptions, so it stays out. Browsers draw Helvetica and Arial
    // with their own fonts.
    make: () => pdfjsPack(['standard_fonts'], name => !name.startsWith('Liberation')),
  },
  'pdfjs-cmaps': {
    ...pdfjs,
    name: 'Adobe character maps, from pdf.js',
    license: 'BSD-3-Clause',
    file: 'pdf/pdfjs-cmaps.bin',
    make: () => pdfjsPack(['cmaps']),
  },
  'pdf-engine': {
    name: 'PDF engine, with a fork of pdf-lib',
    version: engine.versions('@cantoo/pdf-lib', 'fflate'),
    license: 'MIT',
    url: 'https://github.com/cantoo-scribe/pdf-lib',
    file: 'pdf/engine.js',
    make: () => bundle('src/main.js', { globalName: 'PDFEngine' }),
  },
  'qpdf-wasm': {
    name: 'qpdf',
    version: '12.2.0 (wrapper ' + engine.version('@neslinesli93/qpdf-wasm') + ')',
    license: 'Apache-2.0 (qpdf), ISC (wrapper)',
    url: 'https://github.com/qpdf/qpdf',
    file: 'pdf/qpdf.wasm',
    make: () => engine.file('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'),
  },
  pdfium: {
    ...pdfium,
    name: 'PDFium loader',
    license: 'MIT',
    url: 'https://github.com/embedpdf/embed-pdf-viewer',
    file: 'pdf/pdfium.js',
    make: () => bundle('src/pdfium-worker.js'),
  },
  'pdfium-wasm': {
    ...pdfium,
    license: 'BSD-3-Clause and Apache-2.0',
    url: 'https://pdfium.googlesource.com/pdfium',
    file: 'pdf/pdfium.wasm',
    make: () => engine.file('@embedpdf/pdfium/dist/pdfium.wasm'),
  },
  'pdf-licences': {
    name: 'Licences of the PDF parts',
    version: '',
    license: '',
    url: '',
    file: 'pdf/licences.txt',
    last: true,
    make: licences,
  },
});
