// The sentences about a converted document: what they say, and which of them are warnings.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load, loadCore } from './core.mjs';

const DC = loadCore();
load('tools/office/lib/notes.js', DC);
DC.pdf = { pageText: pages => 'Page ' + pages.map(index => index + 1).join(', ') };
load('tools/office/lib/ocr-notes.js', DC);

const FILE = { name: 'letter.docx' };

/** The notes that a tool leaves, as { warnings, facts }. */
function said(tell) {
  const all = { warnings: [], facts: [] };
  tell({ note: (text, kind) => all[kind === 'fact' ? 'facts' : 'warnings'].push(text) });
  return all;
}

const notesOn = warnings => said(ctx => DC.office.notes(ctx, FILE, warnings, { to: 'pdf' }));

test('replaced fonts are named with what stands in for them', () => {
  const names = ['Cambria (Tinos)', 'Aptos (Carlito)'];
  const { warnings, facts } = notesOn([{ c: 'fonts', n: 2, names }]);
  assert.deepEqual(warnings, []);
  assert.match(facts[0], /^Fonts .* replaced: Cambria by Tinos, Aptos by Carlito\. Letters/);
  const many = Array.from({ length: 8 }, (_, i) => `Font ${i} (Arimo)`);
  const [long] = notesOn([{ c: 'fonts', n: 8, names: many }]).facts;
  assert.match(long, /Font 0 by Arimo, .*Font 5 by Arimo and 2 more\./);
  const [one] = notesOn([{ c: 'fonts', n: 1, names: ['Sans (Body) (Carlito)'] }]).facts;
  assert.match(one, /^A font .* was replaced: Sans \(Body\) by Carlito\./);
});

test('what is missing in the result is a warning', () => {
  const { warnings, facts } = notesOn([{ c: 'images', n: 2, names: [] }]);
  assert.deepEqual(warnings, ['2 pictures could not be read and are missing.']);
  assert.deepEqual(facts, []);
});

test('doubtful numbers are listed with their pages', () => {
  const word = (text, was) => ({ text, doubt: { was } });
  const page = (no, words) => ({ no, words, conf: 95, unread: [] });
  const pages = [page(1, [word('5th', 'Sth')]), page(2, [word('12.50')])];
  const { warnings } = said(ctx => DC.office.ocrNotes(ctx, FILE, { lang: 'eng' }, pages));
  assert.equal(
    warnings[0],
    'These numbers may have been read wrongly. Compare with the scan: 5th (page 1, first read as Sth); 12.50 (page 2).',
  );
});
