// What the builds of the three engines have in common. An engine build makes files for vendor/ from its
// own sources and from npm packages:
//   cd engine-pdf && npm ci --ignore-scripts && node build.mjs          everything
//   cd engine-pdf && node build.mjs pdf-engine                          only the parts that are named
// It also keeps vendor/manifest.json and vendor/README.md up to date.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const VENDOR = join(import.meta.dirname, '..', 'vendor');
const MANIFEST = join(VENDOR, 'manifest.json');
const LINE = '='.repeat(72);

export class Engine {
  /** folder: the folder of the engine. NODE_MODULES names another place for the packages. */
  constructor(folder) {
    this.folder = folder;
    this.packages = process.env.NODE_MODULES || join(folder, 'node_modules');
    this.bundled = new Set(); // packages that ended up in a bundle
    this.wanted = process.argv.slice(2);
  }

  /** A file of an npm package. */
  file(path) {
    return readFileSync(join(this.packages, path));
  }

  /** One of the licence texts that the engine folder keeps, for parts that npm does not know about. */
  licence(name) {
    return readFileSync(join(this.folder, 'licences', name), 'utf8');
  }

  version(name) {
    return JSON.parse(this.file(name + '/package.json')).version;
  }

  /** Several packages with their versions, for the list of libraries. */
  versions(...names) {
    return names.map(name => name + ' ' + this.version(name)).join(', ');
  }

  /** Bundles a script with everything it imports. options are those of esbuild. */
  async bundle(options) {
    const { build } = createRequire(this.packages + '/')('esbuild');
    const { metafile, outputFiles } = await build({
      absWorkingDir: this.folder,
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: ['chrome100', 'firefox115', 'safari16'],
      minify: true,
      legalComments: 'none', // the licences are in a file of their own
      logLevel: 'error',
      nodePaths: [this.packages],
      metafile: true,
      write: false,
      ...options,
    });
    for (const { inputs } of Object.values(metafile.outputs))
      for (const [path, { bytesInOutput }] of Object.entries(inputs)) {
        const [, name] = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path) || [];
        if (name && bytesInOutput) this.bundled.add(name);
      }
    return Buffer.from(outputFiles[0].contents);
  }

  /** The licences of the packages in the bundles, as [title, text]. */
  bundledLicences(except = []) {
    return [...this.bundled]
      .filter(name => !except.includes(name))
      .sort()
      .map(name => [this.versions(name), this.packageLicence(name)]);
  }

  packageLicence(name) {
    const file = readdirSync(join(this.packages, name)).find(entry =>
      /^(licen[cs]e|copying)(\.|$)/i.test(entry),
    );
    if (!file) throw new Error('There is no licence text in the package ' + name);
    return this.file(name + '/' + file).toString('utf8');
  }

  /**
   * Makes the parts and saves them.
   * parts: { key: { name, file, version, license, url, make } }. make returns the bytes, now or later.
   * A part with "last: true" depends on the others, so it is only made when all of them are.
   */
  async build(parts) {
    const unknown = this.wanted.filter(key => !parts[key]);
    if (unknown.length) throw new Error('There is no part called ' + unknown.join(', '));
    const entries = {};
    for (const [key, { make, last, ...entry }] of Object.entries(parts)) {
      if (this.wanted.length && (last || !this.wanted.includes(key))) continue;
      const data = await make();
      const path = join(VENDOR, entry.file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      entries[key] = entry;
      console.log(entry.file + ' ' + Math.ceil(data.length / 1024) + ' KB');
    }
    addToManifest(entries);
  }
}

/** Several files in one: the length of the index (32 bits), the index { name: [offset, length] }, the data. */
export function pack(files) {
  const index = {};
  let offset = 0;
  for (const [name, { length }] of files) {
    index[name] = [offset, length];
    offset += length;
  }
  const json = Buffer.from(JSON.stringify(index));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(json.length);
  return Buffer.concat([size, json, ...files.map(([, data]) => data)]);
}

/** One readable text from many licences. A text that belongs to several parts appears once. */
export function licenceFile(title, licences, introduction = '') {
  const texts = new Map();
  for (const [part, text] of licences) {
    const clean = text.replace(/\r\n?/g, '\n').trim();
    if (!clean) throw new Error('The licence text of ' + part + ' is empty');
    const key = clean.replace(/\s+/g, ' ');
    if (!texts.has(key)) texts.set(key, { parts: [], text: clean });
    texts.get(key).parts.push(part);
  }
  const all = [...texts.values()];
  return Buffer.from(
    [
      title,
      all.map(({ parts }) => '- ' + parts.join(', ')).join('\n'),
      introduction,
      ...all.map(({ parts, text }) => [LINE, ...parts, LINE, '', text].join('\n')),
    ]
      .filter(Boolean)
      .join('\n\n') + '\n',
  );
}

function addToManifest(entries) {
  const manifest = { ...JSON.parse(readFileSync(MANIFEST, 'utf8')), ...entries };
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(join(VENDOR, 'README.md'), overview(manifest));
}

/** vendor/README.md */
function overview(manifest) {
  const rows = Object.values(manifest).map(({ file, name, version, license, url }) => {
    const title = url ? '[' + name + '](' + url + ')' : name;
    return '| `' + file + '` | ' + [title, version, license].join(' | ') + ' |';
  });
  return `<!-- Written by scripts/engine.mjs from manifest.json. Do not edit. -->

# Libraries and built engines

Everything in this folder ends up in the page. The files come from npm packages with fixed versions, or
are built from the \`engine-…\` folders. [CONTRIBUTING.md](../CONTRIBUTING.md#changing-an-engine)
tells how to build them again. The full licence texts are in the files that end in \`licences.txt\`.

| File | Part | Version | Licence |
| --- | --- | --- | --- |
${rows.join('\n')}
`;
}
