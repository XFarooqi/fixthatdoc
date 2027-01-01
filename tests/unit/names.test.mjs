import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCore } from './core.mjs';

const DC = loadCore();
const bytes = text => Buffer.byteLength(text);

test('a stem is the name without its ending', () => {
  assert.equal(DC.stem('report.final.pdf'), 'report.final');
  assert.equal(DC.stem('no ending'), 'no ending');
  assert.equal(DC.stem('Invoice No. 12'), 'Invoice No. 12');
  assert.equal(DC.stem('.htaccess'), '.htaccess');
});

test('forbidden characters are replaced', () => {
  assert.equal(DC.safeName('a/b\\c:d*e?"<>|f.pdf'), 'a_b_c_d_e_f.pdf');
  assert.equal(DC.safeName('line\nbreak\u0000.txt'), 'line_break_.txt');
  assert.equal(DC.safeName('../../etc/passwd'), '_.._etc_passwd');
});

test('a name is never empty and never starts or ends with a dot or a space', () => {
  assert.equal(DC.safeName(''), 'file');
  assert.equal(DC.safeName(' ... '), 'file');
  assert.equal(DC.safeName('  .hidden.pdf. '), 'hidden.pdf');
  const cut = DC.safeName('a'.repeat(199) + ' and more words');
  assert.equal(cut, 'a'.repeat(199));
});

test('dates are written out', () => {
  assert.equal(DC.dateText(2026, 8, 14, '17:22'), '14 August 2026, 17:22');
  assert.equal(DC.dateText(2026, 8, 14), '14 August 2026');
  assert.equal(DC.dateText(2026, 8), 'August 2026');
  assert.equal(DC.dateText(2026), '2026');
  assert.equal(DC.dateText(2026, 13, 1), '');
  assert.equal(DC.dateText(2026, 2, 30), '');
});

test('a hostile name does not take long', () => {
  const start = performance.now();
  DC.safeName('a' + ' '.repeat(300000) + 'b');
  DC.uniqueNames(Array.from({ length: 20000 }, () => ({ name: 'same.pdf' })));
  assert.ok(performance.now() - start < 1000);
});

test('names that Windows reserves get a prefix', () => {
  assert.equal(DC.safeName('con.pdf'), '_con.pdf');
  assert.equal(DC.safeName('LPT1'), '_LPT1');
  assert.equal(DC.safeName('com¹.txt'), '_com¹.txt');
  assert.equal(DC.safeName('CONIN$'), '_CONIN$');
  assert.equal(DC.safeName('con .pdf'), '_con .pdf');
  assert.equal(DC.safeName('console.pdf'), 'console.pdf');
});

test('a long name keeps its ending and stays within the limit of every system', () => {
  for (const letter of ['a', 'é', 'ش', '😀']) {
    const name = DC.safeName(letter.repeat(400) + '.jpeg');
    assert.ok(name.endsWith('.jpeg'), name);
    assert.ok(bytes(name) <= 200, bytes(name) + ' bytes');
    assert.ok(!name.includes('\ufffd'), 'a character was cut in half');
  }
});

test('Urdu names stay, invisible direction marks go', () => {
  assert.equal(DC.safeName('شناختی کارڈ.pdf'), 'شناختی کارڈ.pdf');
  assert.equal(DC.safeName('invoice\u202efdp.exe.pdf'), 'invoicefdp.exe.pdf');
});

test('equal names get numbers, also when only capitals differ', () => {
  const names = ['a.pdf', 'A.pdf', 'a (2).pdf', 'b'].map(name => ({ name }));
  assert.deepEqual(
    DC.uniqueNames(names).map(result => result.name),
    ['a.pdf', 'A (2).pdf', 'a (2) (2).pdf', 'b'],
  );
  const many = DC.uniqueNames(Array.from({ length: 50 }, () => ({ name: 'x.png' })));
  assert.equal(new Set(many.map(({ name }) => name)).size, 50);
  assert.equal(many[49].name, 'x (50).png');
});

test('sizes are written the way people read them', () => {
  assert.equal(DC.size(0), '0 B');
  assert.equal(DC.size(1023), '1023 B');
  assert.equal(DC.size(1536), '1.5 KB');
  assert.equal(DC.size(1048575), '1.00 MB');
  assert.equal(DC.size(5 * 1048576), '5.00 MB');
  assert.equal(DC.size(5 * 1024 ** 3), '5.00 GB');
});

test('page 2 comes before page 10', () => {
  const files = ['p10.png', 'p2.png', 'P1.png'].map(name => ({ name }));
  assert.deepEqual(
    files.sort(DC.byName).map(file => file.name),
    ['P1.png', 'p2.png', 'p10.png'],
  );
});
