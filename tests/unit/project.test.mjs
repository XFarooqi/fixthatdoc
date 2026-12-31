// Facts that are written down in two places have to agree.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

test('the README counts the tools right', () => {
  const tools = readdirSync(join(ROOT, 'src/tools'), { recursive: true }).filter(path =>
    /^[^\\/]+[\\/][^\\/]+\.js$/.test(path),
  );
  const counts = [...read('README.md').matchAll(/(\d+) tools/g)].map(match => Number(match[1]));
  assert.ok(counts.length);
  for (const count of counts) assert.equal(count, tools.length);
});

test('the README names every folder', () => {
  const ignored = read('.gitignore').split('\n');
  const folders = readdirSync(ROOT, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(({ name }) => name)
    .filter(name => !ignored.includes(name + '/') && !ignored.includes('/' + name + '/'));
  const named = [...read('README.md').matchAll(/^\| `([\w-]+)`/gm)].map(match => match[1]);
  assert.deepEqual(named.sort(), folders.sort());
});

test('the links between the documents lead somewhere', () => {
  for (const path of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/ARCHITECTURE.md']) {
    const text = read(path);
    const links = [
      ...text.matchAll(/\]\(([^)\s]+)\)/g),
      ...text.matchAll(/(?:src|srcset|href)="([^"]+)"/g),
    ].map(match => match[1]);
    // "../../releases" is a page of GitHub.
    for (const link of links.filter(link => !/^https:|^\.\.\/\.\.\/releases/.test(link))) {
      const [file, heading] = link.split('#');
      const target = file ? join(dirname(path), file) : path;
      assert.ok(existsSync(join(ROOT, target)), `${path}: ${link}`);
      if (!heading) continue;
      const anchors = [...read(target).matchAll(/^#+ (.*)$/gm)].map(match =>
        match[1]
          .toLowerCase()
          .replace(/[^\w\- ]/g, '')
          .replaceAll(' ', '-'),
      );
      assert.ok(anchors.includes(heading), `${path}: ${link}`);
    }
  }
});

test('vendor/ and its list belong together', () => {
  const listed = Object.values(JSON.parse(read('vendor/manifest.json'))).map(({ file }) => file);
  const present = readdirSync(join(ROOT, 'vendor'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && !['manifest.json', 'README.md'].includes(entry.name))
    .map(entry => join(entry.parentPath, entry.name).slice(join(ROOT, 'vendor').length + 1));
  assert.deepEqual(present.sort(), listed.sort());
});

test('the version is the same everywhere', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.equal(JSON.parse(read('package-lock.json')).version, version);
  assert.match(
    read('CHANGELOG.md'),
    new RegExp('^## ' + version.replaceAll('.', '\\.') + '$', 'm'),
  );
});

test('every variable of the styles exists and is used', () => {
  const texts = readdirSync(join(ROOT, 'src'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
  const found = pattern => [...new Set([...texts.matchAll(pattern)].map(match => match[1]))].sort();
  const used = found(/var\((--[\w-]+)/g);
  const defined = found(/(?:^\s*|setProperty\(')(--[\w-]+)(?=:|')/gm); // in a style sheet or by a script
  assert.deepEqual(used, defined);
});
