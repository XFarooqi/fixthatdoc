import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { zipEntries } from '../lib/zip.mjs';
import { loadCore } from './core.mjs';

const DC = loadCore();

const big = Buffer.alloc(9 * 1048576, 'large result, read in several pieces ');
const results = [
  { name: 'scan.pdf', blob: new Blob(['first']) },
  { name: 'Scan.pdf', blob: new Blob(['second']) },
  { name: 'شناختی کارڈ.txt', blob: new Blob([big]) },
];

test('a ZIP file holds every result unchanged', async () => {
  const zip = Buffer.from(await (await DC.zip(results)).arrayBuffer());
  const found = zipEntries(zip);
  assert.deepEqual(
    found.map(entry => entry.name),
    ['scan.pdf', 'Scan (2).pdf', 'شناختی کارڈ.txt'],
  );
  assert.equal(found[0].data.toString(), 'first');
  assert.equal(found[1].data.toString(), 'second');
  assert.ok(found[2].data.equals(big));
  for (const { data, crc } of found) assert.equal(crc, zlib.crc32(data));
});

test('unzip accepts it', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'fixthatdoc-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'results.zip');
  writeFileSync(file, Buffer.from(await (await DC.zip(results)).arrayBuffer()));
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
  } catch {
    t.skip('unzip is not installed');
    return;
  }
  execFileSync('unzip', ['-tqq', file]); // throws when anything is wrong
});

test('results that are too much for one ZIP file are spread over several', () => {
  const result = { name: 'scan.pdf', blob: { size: 1.5e9 } };
  assert.deepEqual(
    DC.zipGroups(Array(5).fill(result)).map(group => group.length),
    [2, 2, 1],
  );
  assert.deepEqual(
    DC.zipGroups(Array(70000).fill({ blob: { size: 1 } })).map(group => group.length),
    [65000, 5000],
  );
  assert.deepEqual(DC.zipGroups([{ blob: { size: 5e9 } }]).length, 1);
});
