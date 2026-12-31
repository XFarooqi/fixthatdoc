// The styles of a document must not be able to load anything.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanCss } from '../../engine-office/src/clean-css.js';

const ADDRESS = 'https://example.com/a';

test('no address is left, however it is written', () => {
  for (const css of [
    `p{background:url(${ADDRESS})}`,
    `p{background:URL( "${ADDRESS}" )}`,
    `background:url('${ADDRESS}`, // the browser adds what is missing at the end
    `p{background:u\\72l(${ADDRESS})}`,
    `p{background:\\000075\\52 L(${ADDRESS})}`,
    `p{background:\\ur\\l(${ADDRESS})}`,
    `@import "${ADDRESS}";p{color:red}`,
    `@im\\70ort '${ADDRESS}';p{color:red}`,
    `@font-face{font-family:a;src:url(${ADDRESS}) format("woff2")}`,
  ])
    assert.doesNotMatch(cleanCss(css), /example\.com/, css);
});

test('functions that take an address without "url" are made unknown', () => {
  for (const name of [
    'image-set',
    '-webkit-image-set',
    'image\\2d set',
    'cross-fade',
    'image',
    'src',
  ])
    assert.equal(
      cleanCss(`p{background:${name}("${ADDRESS}" 1x)}`),
      `p{background:removed("${ADDRESS}" 1x)}`,
    );
});

test('everything else stays as it is', () => {
  for (const css of [
    'p{background:url(data:image/png;base64,AAAA) no-repeat}',
    'p{background:url( "data:image/png;base64,AAAA" )}',
    'q::before{content:"\\201C"}li::before{content:"\\a \\22 \\\\72"}',
    '.w-1\\/2,.sm\\:left{width:50%;background-image:none}',
    '@media print{p{color:rgb(1 2 3)}}',
  ])
    assert.equal(cleanCss(css), css);
});
