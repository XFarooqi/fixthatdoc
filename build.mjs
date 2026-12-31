// Puts everything into one HTML file that works offline.
//   node build.mjs                  writes dist/fixthatdoc.html
//   node build.mjs path/to/out.html writes somewhere else
// Needs Node 22 or newer and no packages. The first run compresses the libraries, which takes about
// half a minute. Later runs reuse the result from .cache and take a second.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CACHE = join(ROOT, '.cache');
const brotli = promisify(zlib.brotliCompress);

const read = path => readFileSync(join(ROOT, path));
const readText = path => read(path).toString('utf8');
const sha256 = (data, encoding) => createHash('sha256').update(data).digest(encoding);
/** The files with this ending in a folder and the folders below it, in the order of their names. */
const list = (folder, ending) =>
  readdirSync(join(ROOT, folder), { recursive: true })
    .filter(name => name.endsWith(ending))
    .map(name => folder + '/' + name.replaceAll('\\', '/')) // Windows writes paths with backslashes
    .sort();

/* The order in which the parts start. Everything may use what comes before it. */
const CORE = [
  'dom',
  'errors',
  'names',
  'detect',
  'source',
  'libraries',
  'canvas',
  'page-range',
  'tools',
  'save',
];
const PARTS = ['dialogs', 'stage', 'form', 'file-list', 'results', 'search-words', 'search'];
const TOOLS = list('src/tools', '.js');
const isShared = path => path.includes('/lib/'); // what the tools of an area have in common
const PAGES = ['categories', 'tool-page', 'home', 'theme', 'about', 'router', 'drop'];
const sources = [
  ...CORE.map(name => 'src/core/' + name + '.js'),
  ...PARTS.map(name => 'src/ui/' + name + '.js'),
  ...TOOLS.filter(isShared),
  ...TOOLS.filter(path => !isShared(path)),
  ...PAGES.map(name => 'src/ui/' + name + '.js'),
];

/** Brotli data of a library, from the cache when the library has not changed. */
async function compress(bytes) {
  const cached = join(CACHE, sha256(bytes, 'hex') + '.br');
  if (existsSync(cached)) return readFileSync(cached);
  const packed = await brotli(bytes, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });
  mkdirSync(CACHE, { recursive: true });
  // Renamed when it is complete, so that a build that was interrupted leaves no half file behind.
  const unfinished = cached + '.' + process.pid;
  writeFileSync(unfinished, packed);
  renameSync(unfinished, cached);
  return packed;
}

/** Fails early when a source file was forgotten in the lists above. */
function checkSourceList() {
  const missing = ['src/core', 'src/ui']
    .flatMap(folder => list(folder, '.js'))
    .filter(path => !sources.includes(path));
  if (missing.length) throw new Error('Not in the build: ' + missing.join(', '));
}

/** Text for a script block. Some words would end the block early, or keep it from ending. */
function script(text, name) {
  const [found] = /<\/script|<!--/i.exec(text) || [];
  if (found) throw new Error(name + ' contains "' + found + '". Write it in another way.');
  return '\n' + text.replaceAll('\r\n', '\n') + '\n';
}

/** The code of a source file in a scope of its own. Shared things are attached to window.DC. */
const scoped = path =>
  '\n/* ' + path + ' */\n(function () {' + script(readText(path), path) + '})();';

/** The official decoder is a module. Turned into an ordinary script, it works in a page opened from a file. */
function brotliDecoder() {
  const code = readText('vendor/page/brotli-decode.js');
  const start = 'export let BrotliDecode=';
  if (!code.startsWith(start))
    throw new Error('vendor/page/brotli-decode.js is not the expected file');
  return code.replace(start, 'window.BrotliDecode=');
}

checkSourceList();
const { version } = JSON.parse(readText('package.json'));
const libraries = JSON.parse(readText('vendor/manifest.json'));
const packed = await Promise.all(
  Object.entries(libraries)
    .filter(([, { inline }]) => !inline) // those are written into the page as they are
    .map(async ([name, { file }]) => ({ name, data: await compress(read('vendor/' + file)) })),
);

const facts = {
  version,
  icons: JSON.parse(readText('vendor/page/icons.json')),
  libraries: Object.fromEntries(
    Object.entries(libraries).map(([key, { name, version, license, url }]) => [
      key,
      { name, version, license, url },
    ]),
  ),
};
const scripts = {
  head: script(readText('src/head.js'), 'src/head.js'),
  decoder: script(brotliDecoder(), 'vendor/page/brotli-decode.js'),
  app: script(
    'window.DC = { tools: new Map(), ...' +
      JSON.stringify(facts) +
      ' };' +
      sources.map(scoped).join('\n'),
    'vendor/manifest.json',
  ),
};
/** The logo for the header. The style sheet gives it the colours of the theme. */
const mark = readText('brand/mark.svg')
  .replace(/\s*<title>.*<\/title>/, '')
  .replace('<svg ', '<svg class="mark" aria-hidden="true" ');
const github = readText('vendor/page/github.svg')
  .trim()
  .replace('<svg ', '<svg aria-hidden="true" ');
/** Style sheets with the fonts they name written into them. */
const withFonts = css =>
  css.replace(/url\('(vendor\/[^']+\.woff2)'\)/g, (_, path) => {
    return 'url(data:font/woff2;base64,' + read(path).toString('base64') + ')';
  });

const hashes = Object.values(scripts).map(text => "'sha256-" + sha256(text, 'base64') + "'");
// What the page may do. Everything that is not listed is forbidden, above all network requests.
const policy = [
  "default-src 'none'",
  "script-src 'wasm-unsafe-eval' blob: " + hashes.join(' '), // our own scripts and WebAssembly
  'worker-src blob:', // the engines run in workers, which are started from the libraries in the page
  'img-src blob: data:', // previews, and pictures inside HTML documents
  'font-src data:', // the two fonts of the page, and fonts inside HTML documents
  "style-src 'unsafe-inline'", // sizes and positions, and the styles of HTML documents
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const page = {
  policy,
  favicon: 'data:image/svg+xml,' + encodeURIComponent(readText('brand/favicon.svg').trim()),
  mark,
  github,
  styles: '\n' + withFonts(list('src/styles', '.css').map(readText).join('\n')) + '\n',
  libraries: packed
    .map(
      ({ name, data }) =>
        '<script type="application/octet-stream" id="lib-' +
        name +
        '">' +
        data.toString('base64') +
        '</script>',
    )
    .join('\n'),
  ...scripts,
};
// The browser only runs a script whose text has the hash in the policy, so nothing may be added around it.
const html = readText('src/index.html')
  .replace('@policy', page.policy)
  .replace('@favicon', page.favicon)
  .replace(/\s*(?:\/\*|<!--) @(\w+) (?:\*\/|-->)\s*/g, (_, name) => page[name]);

const out = resolve(process.argv[2] || join(ROOT, 'dist', 'fixthatdoc.html'));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);

const kilobytes = bytes => Math.round(bytes / 1024) + ' KB';
packed.sort((a, b) => b.data.length - a.data.length);
console.log(
  'Largest parts: ' +
    packed
      .slice(0, 6)
      .map(({ name, data }) => name + ' ' + kilobytes((data.length * 4) / 3))
      .join(', '),
);
console.log('App code: ' + kilobytes(scripts.app.length));
console.log(out + ' ' + (Buffer.byteLength(html) / 1048576).toFixed(2) + ' MB');
