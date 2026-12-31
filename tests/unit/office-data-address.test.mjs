import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesOf } from '../../engine-office/src/data-address.js';

const textIn = (content, isBase64) => new TextDecoder().decode(bytesOf(content, isBase64));

test('codes and letters outside of ASCII are read', () => {
  assert.equal(textIn('%3Csvg%3E%C3%A9 é%3c/svg%3e'), '<svg>é é</svg>');
});

test('a % without a code stays as it is', () => {
  assert.equal(textIn('width=100%&x=%zz%4'), 'width=100%&x=%zz%4');
});

test('base64 may have spaces and codes in it', () => {
  assert.equal(textIn('SGVs\n bG8%3D', true), 'Hello');
});

test('broken base64 gives nothing instead of an error', () => {
  assert.equal(bytesOf('SGVsb', true), null);
  assert.equal(bytesOf('****', true), null);
});
