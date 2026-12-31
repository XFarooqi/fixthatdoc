import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutDocumentType } from '../../engine-office/src/document-type.js';

const DECLARATION = '<?xml version="1.0"?>\n';
const COMMENT = `<!--${'x'.repeat(3000)}-->`;
const TYPE = '<!DOCTYPE x [<!ENTITY a "ha"><!ENTITY b "&a;&a;">]>';

test('a document type is taken away, also behind a long comment', () => {
  assert.equal(withoutDocumentType(`${TYPE}<x/>`), '<x/>');
  assert.equal(
    withoutDocumentType(`${DECLARATION}${COMMENT}${TYPE}<x>&b;</x>`),
    `${DECLARATION}${COMMENT}<x>&b;</x>`,
  );
  assert.equal(
    withoutDocumentType(`${DECLARATION}<!DOCTYPE x SYSTEM "x.dtd"><x/>`),
    `${DECLARATION}<x/>`,
  );
});

test('a text about document types keeps its words', () => {
  const page = `${DECLARATION}<x><![CDATA[<!DOCTYPE html>]]></x>`;
  assert.equal(withoutDocumentType(page), page);
});
