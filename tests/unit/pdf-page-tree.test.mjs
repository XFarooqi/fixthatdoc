// The list of pages in damaged files (engine-pdf/src/page-tree.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pdfFile } from './pdf-files.mjs';
import { load } from './pdf-modules.mjs';

const { N, PDFDocument } = await load('doc');
const { mendPageTree } = await load('page-tree');

const CONTENT = 'BT /F1 12 Tf 72 700 Td (text) Tj ET';

test('a sound list stays as it is', async () => {
  const doc = await PDFDocument.load(pdfFile(CONTENT));
  // The page of this file stands in the list itself. A sound file has a reference to it.
  mendPageTree(doc);
  assert.deepEqual(mendPageTree(doc), { found: 1, missing: 0, isMended: false, isGuess: false });
});

test('the root of the list has nothing above it', async () => {
  const doc = await PDFDocument.load(pdfFile(CONTENT));
  mendPageTree(doc);
  const root = doc.catalog.lookup(N('Pages'));
  root.set(N('Parent'), root.lookup(N('Kids')).get(0)); // one of its own pages
  assert.deepEqual(mendPageTree(doc), { found: 1, missing: 0, isMended: true, isGuess: false });
  assert.equal(root.get(N('Parent')), undefined);
  assert.equal(doc.getPageCount(), 1);
});
