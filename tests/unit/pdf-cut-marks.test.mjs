// What stays of the marks around parts of a page that is cut.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarkCutter } from '../../engine-pdf/src/cut-marks.js';
import { scan } from '../../engine-pdf/src/content.js';

/** The content with its marks after the cut. lose: the text of an instruction that is taken out. */
function cut(content, lose = 'none') {
  const bytes = new TextEncoder().encode(content);
  const changes = [];
  const cutter = {
    bytes,
    owner: 'page',
    area: { silenced: [] },
    numberOfMark: () => null,
    replace({ start, end }, text) {
      changes.push({ start, end, text });
      return changes.at(-1);
    },
  };
  const marks = new MarkCutter(cutter);
  for (const [operator, , start, end] of scan(bytes)) {
    const place = { start, end };
    if (['BMC', 'BDC'].includes(operator)) marks.begin(place);
    else if (operator === 'EMC') marks.end();
    else if (['MP', 'DP'].includes(operator)) marks.point(place);
    else if (content.slice(start, end).includes(lose)) marks.lose();
  }
  marks.endAll();
  let result = content;
  for (const { start, end, text } of changes.reverse())
    result = result.slice(0, start) + text + result.slice(end);
  return { result, silenced: cutter.area.silenced };
}

test('only the number of a mark stays, and the name of a layer', () => {
  const { result } = cut(
    '/P <</MCID 4 /Alt (Sana) /A [<</B (Sana)>>]>> BDC f EMC /OC /L1 BDC f EMC /Sana BMC f EMC /Note <</T (Sana)>> DP',
  );
  assert.equal(result, '/P <</MCID 4>> BDC f EMC /OC /L1 BDC f EMC /Span BMC f EMC /Note MP');
});

test('how one sign is read stays, but no word and nothing that was cut', () => {
  assert.equal(
    cut('/Span <</ActualText <feff0645>>> BDC f EMC').result,
    '/Span <</ActualText <feff0645>>> BDC f EMC',
  );
  assert.equal(cut('/Span <</ActualText (Sana)>> BDC f EMC').result, '/Span BMC f EMC');
  assert.equal(cut('/Span <</ActualText (ab)>> BDC f* EMC', 'f*').result, '/Span BMC f* EMC');
});

test('the structure loses what it says about a part that was cut, in every group around it', () => {
  const content = '/P <</MCID 1>> BDC /Span <</MCID 2>> BDC f* EMC EMC /P <</MCID 3>> BDC f EMC';
  assert.deepEqual(cut(content, 'f*').silenced, [
    ['page', 2],
    ['page', 1],
  ]);
});
