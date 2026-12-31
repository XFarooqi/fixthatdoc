// Drawing instructions that are written anew, so that all programs read them alike (engine-pdf/src/rewrite.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rewrite } from '../../engine-pdf/src/rewrite.js';

const bytesOf = text => Uint8Array.from(text, char => char.charCodeAt(0));
const textOf = bytes => String.fromCharCode(...bytes);
/** The new instructions in one line. */
const rewritten = (text, pictures) =>
  textOf(rewrite(bytesOf(text), pictures).bytes).replace(/\n/g, ' ');
const isPlain = text => rewrite(bytesOf(text)).isPlain;

/** What stands before each instruction, and after it when it needs an end. */
const EXAMPLES = {
  q: ['', 'q', 'Q'],
  cm: ['', '1 0 0 1 20 30.5 cm', ''],
  w: ['', '0.5 w', ''],
  J: ['', '1 J', ''],
  j: ['', '1 j', ''],
  M: ['', '4 M', ''],
  d: ['', '[3 1] 0 d', ''],
  ri: ['', '/Perceptual ri', ''],
  i: ['', '1 i', ''],
  gs: ['', '/G1 gs', ''],
  m: ['', '10 20 m', 'S'],
  l: ['1 2 m', '10 20 l', 'S'],
  c: ['1 2 m', '1 2 3 4 5 6 c', 'S'],
  v: ['1 2 m', '1 2 3 4 v', 'S'],
  y: ['1 2 m', '1 2 3 4 y', 'S'],
  h: ['1 2 m', 'h', 'S'],
  re: ['', '1 2 3 4 re', 'f'],
  W: ['1 2 3 4 re', 'W', 'n'],
  'W*': ['1 2 3 4 re', 'W*', 'n'],
  ...Object.fromEntries(
    ['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n'].map(name => [
      name,
      ['1 2 3 4 re', name, ''],
    ]),
  ),
  BT: ['', 'BT', 'ET'],
  Tc: ['', '0.1 Tc', ''],
  Tw: ['', '0.1 Tw', ''],
  Tz: ['', '90 Tz', ''],
  TL: ['', '12 TL', ''],
  Tf: ['', '/F1 12 Tf', ''],
  Tr: ['', '3 Tr', ''],
  Ts: ['', '2 Ts', ''],
  Td: ['BT', '10 20 Td', 'ET'],
  TD: ['BT', '10 -20 TD', 'ET'],
  Tm: ['BT', '1 0 0 1 10 20 Tm', 'ET'],
  'T*': ['BT', 'T*', 'ET'],
  Tj: ['BT', '(text) Tj', 'ET'],
  TJ: ['BT', '[(te) -20 (xt)] TJ', 'ET'],
  "'": ['BT', "(text) '", 'ET'],
  '"': ['BT', '1 2 (text) "', 'ET'],
  d0: ['', '500 0 d0', ''],
  d1: ['', '500 0 1 2 3 4 d1', ''],
  CS: ['', '/C1 CS', ''],
  cs: ['', '/C1 cs', ''],
  SC: ['', '0.1 0.2 SC', ''],
  sc: ['', '0.1 0.2 sc', ''],
  SCN: ['', '0.1 /P1 SCN', ''],
  scn: ['', '/P1 scn', ''],
  G: ['', '0.5 G', ''],
  g: ['', '0.5 g', ''],
  RG: ['', '1 0 0.5 RG', ''],
  rg: ['', '1 0 0.5 rg', ''],
  K: ['', '1 0 0 0.5 K', ''],
  k: ['', '1 0 0 0.5 k', ''],
  sh: ['', '/S1 sh', ''],
  Do: ['', '/X1 Do', ''],
  MP: ['', '/Mark MP', ''],
  DP: ['', '/Mark <</MCID 3>> DP', ''],
  BMC: ['', '/Mark BMC', 'EMC'],
  BDC: ['', '/Mark <</MCID 3 /Lang (en)>> BDC', 'EMC'],
  EMC: ['/Mark BMC', 'EMC', ''],
};
const HAS_ANY_COUNT = /^sc|^SC/;
const around = (before, instruction, after) =>
  [before, instruction, after].filter(Boolean).join(' ');

for (const [name, [before, instruction, after]] of Object.entries(EXAMPLES)) {
  const right = around(before, instruction, after);

  test(`${name} stays as it is when it is right`, () => {
    assert.equal(rewritten(right), right);
    assert.equal(isPlain(right), true, 'nothing was wrong');
  });

  if (instruction !== name && !HAS_ANY_COUNT.test(name))
    test(`${name} is left out when it gets too little`, () => {
      const tooLittle = around(before, name, after);
      const rest = around(before, '', after);
      assert.equal(rewritten(tooLittle), rewritten(rest));
      assert.equal(isPlain(tooLittle), false);
    });

  if (!HAS_ANY_COUNT.test(name))
    test(`${name} uses the last operands when it gets too many`, () => {
      const tooMany = around(before, `7 /Seven (seven) ${instruction}`, after);
      assert.equal(rewritten(tooMany), right);
      assert.equal(isPlain(tooMany), false);
    });

  if (instruction !== name)
    test(`${name} is left out when it gets something else`, () => {
      const operands = instruction
        .slice(0, -name.length)
        .trim()
        .replace(/<<.*>>|\[.*]|\S+/g, 'true');
      const wrong = around(before, `${operands} ${name}`, after);
      assert.equal(rewritten(wrong), rewritten(around(before, '', after)));
      assert.equal(isPlain(wrong), false);
    });
}

test('a colour has any count of numbers', () => {
  for (const colour of ['0.1 sc', '0.1 0.2 0.3 0.4 0.5 0.6 scn', '1 2 3 SC', '1 /P1 SCN'])
    assert.equal(rewritten(colour), colour);
  assert.equal(rewritten('sc'), '');
  assert.equal(rewritten('/P1 sc'), '', 'only scn knows patterns');
});

test('what was too much for one instruction is used by the next that lacks it', () => {
  assert.equal(rewritten('/F2 /G1 gs 5.7 Tf'), '/G1 gs /F2 5.7 Tf');
});

test('words that nobody knows are left out, the numbers before them are not', () => {
  assert.equal(rewritten('72 hello 700 m 9 9 l S'), '72 700 m 9 9 l S');
  assert.equal(rewritten('BX (secret) shout EX 1 w'), '1 w');
  assert.equal(isPlain('BX EX 1 w'), false);
});

test('a stray byte does not swallow the number after it', () => {
  assert.equal(rewritten('1 0 0 1 72 \x80700 cm'), '1 0 0 1 72 700 cm');
});

test('parts of a picture that stand alone are left out', () => {
  assert.equal(rewritten('1 w ID 2 w EI 3 w'), '1 w 2 w 3 w');
});

test('remarks are left out', () => {
  assert.equal(rewritten('1 w % a secret (\n2 w'), '1 w 2 w');
  assert.equal(isPlain('1 w % x\n2 w'), false);
});

test('words without a space between them are taken apart', () => {
  assert.equal(
    rewritten('qBT/F1 5 Tf(a)Tj[(b)]TJETQ1 0 0 RG'),
    'q BT /F1 5 Tf (a) Tj [(b)] TJ ET Q 1 0 0 RG',
  );
  assert.equal(isPlain('BT/F1 5 Tf(a)Tj ET'), true, 'brackets and slashes need no space');
  assert.equal(isPlain('BT ETq Q'), false);
});

test('numbers are written in one way', () => {
  const written = {
    5: '5',
    '+5': '5',
    '-5': '-5',
    '--5': '-5',
    '.5': '0.5',
    '5.': '5',
    '-.5': '-0.5',
    '1-2': '12',
    '-': '0',
    '-0': '0',
    '000.500': '0.5',
    '.0000001': '0.0000001',
    '.0000000000000001': '0',
    '99999999999999999999999': '2147483647',
    '-99999999999': '-2147483647',
  };
  for (const [text, wanted] of Object.entries(written))
    assert.equal(rewritten(text + ' w'), wanted + ' w', text);
  assert.equal(rewritten('1.2.3 0 m S'), '0.3 0 m S', 'two numbers');
  for (const text of ['--5', '1-2', '-', '1.2.3']) assert.equal(isPlain(text + ' w'), false, text);
  for (const text of ['5', '+5', '-5', '.5', '5.', '000.5'])
    assert.equal(isPlain(text + ' w'), true, text);
});

test('a string keeps every byte', () => {
  for (let byte = 0; byte < 256; byte++) {
    const digits = byte.toString(16).padStart(2, '0');
    const [start, end] = ['BT ', ' Tj ET'];
    const again = rewritten(`${start}<41${digits}42>${end}`);
    const isReadable = byte >= 32 && byte < 127;
    const char = String.fromCharCode(byte);
    const escaped = /[\\()]/.test(char) ? '\\' + char : char;
    const wanted = isReadable ? `(A${escaped}B)` : `<41${digits}42>`;
    assert.equal(again, start + wanted + end);
    assert.equal(rewritten(again), again, 'the second time');
  }
});

test('strings are read with their brackets and signs', () => {
  const shown = {
    '(a(b)c)': '(a\\(b\\)c)',
    '(\\101\\60)': '(A0)',
    '(a\\\nb)': '(ab)',
    '(\\x)': '(x)',
    '(a\\n)': '<610a>',
    '<4>': '(@)',
    '<41 4\n2>': '(AB)',
    '<41zz42>': '(AB)',
    '()': '()',
  };
  for (const [text, wanted] of Object.entries(shown))
    assert.equal(rewritten(`BT ${text} Tj ET`), `BT ${wanted} Tj ET`, text);
});

test('names keep odd signs', () => {
  assert.equal(rewritten('/F#31x#20y 5 Tf'), '/F1x#20y 5 Tf');
  assert.equal(rewritten('/A#2FB gs'), '/A#2fB gs');
  assert.equal(rewritten('/\xd8 gs'), '/#d8 gs');
});

test('a bracket that is never closed swallows only itself and what comes after it', () => {
  for (const open of ['(', '<', '[', '<<', '[ (a) [ ', '<< /A << /B 1 >> ']) {
    const text = `q 1 0 0 1 5 5 cm BT /F1 5 Tf (seen) Tj ${open} secret Tj ET Q`;
    assert.equal(rewritten(text), 'q 1 0 0 1 5 5 cm BT /F1 5 Tf (seen) Tj ET Q', open);
    assert.equal(isPlain(text), false);
  }
});

test('a closing bracket without its start is left out', () => {
  assert.equal(rewritten('1 w ) ] >> > } 2 w'), '1 w 2 w');
});

test('lists keep only what belongs into them', () => {
  assert.equal(rewritten('BT [(a) /Name 5 ET [(b)] (c)] TJ ET'), 'BT [(a) 5 (c)] TJ ET');
  assert.equal(rewritten('[1 (a) 2] 0 d'), '[1 2] 0 d');
  assert.equal(
    rewritten('/Span <</A [1 (x) /N <</B true /C null>>]>> BDC EMC'),
    '/Span <</A [1 (x) /N <</B true /C null>>]>> BDC EMC',
  );
});

test('very deep lists do not stop it', () => {
  assert.equal(rewritten('1 w ' + '['.repeat(100000)), '1 w');
  assert.equal(rewritten('1 w ' + '['.repeat(100000) + ']'.repeat(100000) + ' 2 w'), '1 w 2 w');
});

test('nothing stays open at the end', () => {
  assert.equal(rewritten('q q 1 w Q'), 'q q 1 w Q Q');
  assert.equal(rewritten('Q Q 1 w Q'), '1 w');
  assert.equal(rewritten('q BT (a) Tj'), 'q BT (a) Tj ET Q');
  assert.equal(rewritten('0 0 600 800 re'), '0 0 600 800 re n');
  assert.equal(rewritten('0 0 6 8 re W'), '0 0 6 8 re W n');
  for (const text of ['q', 'Q', 'BT', '1 2 m', '5']) assert.equal(isPlain(text), false, text);
});

test('text and paths are only drawn where they belong', () => {
  assert.equal(rewritten('(a) Tj 5 5 Td BT (b) Tj ET (c) Tj ET'), 'BT (b) Tj ET');
  assert.equal(rewritten('BT (a) Tj BT (b) Tj ET'), 'BT (a) Tj ET BT (b) Tj ET');
  assert.equal(rewritten('5 5 l h W n 1 1 m 2 2 l S 3 3 l S'), 'n 1 1 m 2 2 l S S');
});

/* ---------- pictures ---------- */

const PICTURE = 'BI /W 2 /H 3 /BPC 8 /CS /G ID ';
const digits = text =>
  Array.from(text, char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const written = (settings, data) => `BI ${settings} /F /AHx ID ${digits(data)}> EI`;

test('a picture between the instructions is written with digits', () => {
  assert.equal(
    rewritten(PICTURE + 'abcdef EI 1 w'),
    written('/W 2 /H 3 /BPC 8 /CS /G', 'abcdef') + ' 1 w',
  );
  assert.equal(isPlain(PICTURE + 'abcdef EI 1 w'), true);
});

test('a picture can contain the sign for its end', () => {
  const wanted = data => written('/W 2 /H 3 /BPC 8 /CS /G', data) + ' 1 w';
  for (const data of ['a EI b', ' EI q ', 'EI EI '])
    assert.equal(rewritten(`${PICTURE}${data} EI 1 w`), wanted(data));
});

test('a picture has exactly as much data as it needs', () => {
  const wanted = data => written('/W 2 /H 3 /BPC 8 /CS /G', data) + ' 1 w';
  assert.equal(rewritten(PICTURE + 'abc EI 1 w'), wanted('abc\0\0\0'));
  assert.equal(rewritten(PICTURE + 'abcdef (secret) Tj EI 1 w'), wanted('abcdef'));
  assert.equal(isPlain(PICTURE + 'abc EI 1 w'), false);
});

test('a picture that never ends does not swallow what comes after it', () => {
  assert.equal(
    rewritten(PICTURE + 'abcdef 1 w 2 w'),
    written('/W 2 /H 3 /BPC 8 /CS /G', 'abcdef') + ' 1 w 2 w',
  );
});

test('a picture that is not complete is left out', () => {
  assert.equal(rewritten('1 w BI EI 2 w'), '1 w 2 w');
  assert.equal(rewritten('1 w BI /W 2 ID ab EI 2 w'), '1 w 2 w');
  assert.equal(rewritten('1 w BI /W 2 /H 0 /CS /G ID ab EI 2 w'), '1 w 2 w');
  assert.equal(rewritten('1 w BI /W 2 /H'), '1 w');
});

test('a picture has short names, and none that nobody knows', () => {
  const long = 'BI /Width 8 /Height 2 /ImageMask true /Secret (word) /Decode [1 0] ID ab EI';
  assert.equal(rewritten(long), written('/W 8 /H 2 /IM true /D [1 0]', 'ab'));
});

test('packed data goes up to the end that instructions come after', () => {
  const start = 'BI /W 2 /H 3 /BPC 8 /CS /G /F /Fl ID ';
  const data = 'x\x9c EI \x01\x02 EI zzz';
  const wanted = `BI /W 2 /H 3 /BPC 8 /CS /G /F [/AHx /Fl] ID ${digits(data)}> EI Q`;
  assert.equal(rewritten(`q ${start}${data} EI Q`), 'q ' + wanted);
  assert.equal(rewritten(`q ${start}${data}EI Q`), 'q ' + wanted, 'no space before the end');
});

test('packed data can be replaced by plain samples', () => {
  const seen = [];
  const unpack = (settings, data) => {
    seen.push([settings.get('/F'), textOf(data)]);
    return bytesOf('sample');
  };
  const text = 'BI /W 2 /H 3 /BPC 8 /CS /G /F [/Fl] /DP <</Predictor 12>> ID packed EI';
  assert.equal(rewritten(text, { unpack }), written('/W 2 /H 3 /BPC 8 /CS /G', 'sample'));
  assert.deepEqual(seen, [[['/Fl'], 'packed']]);
});

test('data in digits is not written in digits twice', () => {
  const text = 'q BI /W 2 /H 3 /BPC 8 /CS /G /F [/AHx /Fl] ID 61 62> EI Q';
  assert.equal(rewritten(text), 'q BI /W 2 /H 3 /BPC 8 /CS /G /F [/AHx /Fl] ID 6162> EI Q');
  const short = 'BI /W 2 /H 1 /BPC 8 /CS /G /F /ASCIIHexDecode ID 61 62 63> EI';
  assert.equal(rewritten(short), written('/W 2 /H 1 /BPC 8 /CS /G', 'ab'));
});

test('settings for the packing stay with it', () => {
  const text = 'BI /W 2 /H 3 /BPC 8 /CS /G /F /Fl /DP <</Predictor 12>> ID packed EI';
  const wanted =
    'BI /W 2 /H 3 /BPC 8 /CS /G /F [/AHx /Fl] /DP [null <</Predictor 12>>] ID 7061636b6564> EI';
  assert.equal(rewritten(text), wanted);
});

test('a space of the resources tells how much data there is', () => {
  const text = 'BI /W 2 /H 1 /BPC 8 /CS /Ink ID abcdEI 1 w';
  const componentsOf = name => ({ '/Ink': 2 })[name];
  assert.equal(
    rewritten(text, { componentsOf }),
    written('/W 2 /H 1 /BPC 8 /CS /Ink', 'abcd') + ' 1 w',
  );
});

test('writing twice changes nothing more', () => {
  const text = 'Q qBT/F1 5.0.1 Tf[(a)-5(\xff)]TJ 5 5 l BI /W 1 /H 1 /CS /G ID a EI (open';
  const once = rewritten(text);
  assert.equal(rewritten(once), once);
  assert.equal(isPlain(once), true);
});
