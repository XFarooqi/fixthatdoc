// Builds vendor/image. scripts/engine.mjs tells how to run it.
import { join } from 'node:path';
import { Engine, licenceFile } from '../scripts/engine.mjs';

const engine = new Engine(import.meta.dirname);

const jsquash = name => ({
  version: engine.version('@jsquash/' + name),
  url: 'https://github.com/jamsinclair/jSquash',
});
const mozjpeg = {
  ...jsquash('jpeg'),
  license: 'IJG, BSD-3-Clause, zlib (MozJPEG); Apache-2.0 (build)',
};
const libheif = {
  version: engine.version('libheif-js'),
  license: 'LGPL-3.0 (libheif, libde265), unmodified and replaceable',
};

/** The page policy forbids eval and new Function. Without this check a user would be the first to notice. */
function checked(code, name) {
  if (/\bnew Function\b|(^|[^.\w$])eval\(/.test(code.toString('utf8')))
    throw new Error(name + ' evaluates text, which the page policy forbids');
  return code;
}

/** Packages are imported by their full path, because some of them do not export the files we need. */
const packageFiles = {
  name: 'package-files',
  setup(build) {
    build.onResolve({ filter: /^(@jsquash|gifenc)\// }, ({ path }) => ({
      path: join(engine.packages, path),
    }));
  },
};

const bundleEngine = async () =>
  checked(
    await engine.bundle({
      entryPoints: ['src/worker.js'],
      plugins: [packageFiles],
      // The loaders ask for their own address, which does not exist inside the page.
      define: {
        'import.meta.url': '"file:///x/"',
        'import.meta': '{"url":"file:///x/"}',
      },
    }),
    'The image engine',
  );

const licences = () =>
  licenceFile(
    'LICENCES OF THE PICTURE PARTS',
    [
      ['fflate', engine.licence('fflate-MIT.txt')],
      ['gifenc', engine.licence('gifenc-MIT.md')],
      ['jSquash', engine.licence('jsquash-Apache-2.0.txt')],
      ['libheif and libde265', engine.licence('libheif-libde265-LGPL-3-and-GPL-3.txt')],
      ['libwebp', engine.licence('libwebp-BSD-3.md')],
      ['MozJPEG', engine.licence('mozjpeg-IJG-BSD-zlib.md')],
      ['OxiPNG', engine.licence('oxipng-MIT.md')],
    ],
    'libheif and libde265 are used under the GNU Lesser General Public License, version 3. They are ' +
      'included unmodified, in the blocks "lib-libheif" and "lib-libheif-js" of the page (Brotli, ' +
      'then base64), and are not merged with other code. You may replace these blocks with your own ' +
      'build of the library, or put your build into vendor/image in the source of the page and run ' +
      'build.mjs.\nSource: https://github.com/strukturag/libheif and ' +
      'https://github.com/strukturag/libde265, packaged by ' +
      'https://github.com/catdad-experiments/libheif-js',
  );

await engine.build({
  'image-engine': {
    name: 'Picture engine, with gifenc, fflate and the jSquash loaders',
    version: engine.versions('gifenc', 'fflate'),
    license: 'MIT, Apache-2.0',
    url: '',
    file: 'image/engine.js',
    make: bundleEngine,
  },
  'mozjpeg-enc': {
    ...mozjpeg,
    name: 'MozJPEG, writing',
    file: 'image/mozjpeg_enc.wasm',
    make: () => engine.file('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm'),
  },
  'mozjpeg-dec': {
    ...mozjpeg,
    name: 'MozJPEG, reading',
    file: 'image/mozjpeg_dec.wasm',
    make: () => engine.file('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm'),
  },
  'webp-enc': {
    ...jsquash('webp'),
    name: 'libwebp',
    license: 'BSD-3-Clause (libwebp); Apache-2.0 (build)',
    file: 'image/webp_enc.wasm',
    make: () => engine.file('@jsquash/webp/codec/enc/webp_enc.wasm'),
  },
  oxipng: {
    ...jsquash('oxipng'),
    name: 'OxiPNG',
    license: 'MIT (OxiPNG); Apache-2.0 (build)',
    file: 'image/oxipng.wasm',
    make: () => engine.file('@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm'),
  },
  // LGPL-3.0: kept as separate, unmodified files, so that anyone can use another build of the library.
  libheif: {
    ...libheif,
    name: 'libheif',
    url: 'https://github.com/strukturag/libheif',
    file: 'image/libheif.wasm',
    make: () => engine.file('libheif-js/libheif-wasm/libheif.wasm'),
  },
  'libheif-js': {
    ...libheif,
    name: 'libheif loader',
    url: 'https://github.com/catdad-experiments/libheif-js',
    file: 'image/libheif.js',
    make: () => checked(engine.file('libheif-js/libheif-wasm/libheif.js'), 'libheif'),
  },
  'image-licences': {
    name: 'Licences of the picture parts',
    version: '',
    license: '',
    url: '',
    file: 'image/licences.txt',
    make: licences,
  },
});
