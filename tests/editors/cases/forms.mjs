// Fill form. The files are made by ../pdf/samples/forms.py, except for plain.pdf, which has no form.
import { newTable } from '../../pdf/cases/table.mjs';

const { cases, adder } = newTable();
export default cases;

const fill = adder('fill-form');

const FORM = 'form.pdf';
const ANSWERS = {
  'person.name': 'Sample Person',
  postcode: '54000',
  remarks:
    'A longer remark that has to wrap because it does not fit on a single line of this box.\nSecond paragraph.',
  account: '1234 5678',
  total: '99.50',
  news: true,
  colour: 'green',
  member: 'No',
  city: 'Karachi',
  title: 'Prof',
  days: ['Tue', 'Sat'],
  side: 'Sideways',
  upright: 'Upright',
  offset: 'Offset',
  twice: 'Both',
};

fill(
  'all kinds of fields are filled in',
  FORM,
  { values: ANSWERS },
  {
    notes: [/a part does not show: days\. The whole/],
  },
);
fill(
  'flat answers become a part of the page',
  FORM,
  { values: ANSWERS, flatten: true },
  {
    notes: [/a part does not show: days\. Turn/],
  },
);
fill(
  'one answer leaves the rest as it was',
  FORM,
  { values: { news: true } },
  {
    notes: [/Still empty.*Your full name/],
  },
);
fill(
  'one of two boxes with the same name',
  FORM,
  { values: { member: 'Yes', 'person.name': 'x' } },
  { silent: true },
);
fill(
  'a plain yes ticks the first of two boxes',
  FORM,
  { values: { member: true, 'person.name': 'x' } },
  { silent: true },
);
fill('answers can be changed', 'filled.pdf', {
  values: { member: 'Yes', news: false, colour: 'blue' },
});
fill('answers can be taken back', 'filled.pdf', { values: { member: '', news: false } });
fill(
  'old looks are drawn anew',
  'needs-looks.pdf',
  { values: { 'person.name': 'New Name' } },
  { silent: true },
);
fill(
  'old looks do not get into flat pages',
  'needs-looks.pdf',
  { flatten: true },
  {
    notes: [/Still empty/],
  },
);
fill(
  'the second form inside of a file is taken out',
  'both-forms.pdf',
  { values: { 'person.name': 'X' } },
  { notes: [/second copy of this form.*XFA/, /scripts/] },
);
fill(
  'an answer that is too long is reported and kept',
  FORM,
  {
    values: {
      'person.name': 'x',
      total: 'a very long text that cannot possibly fit in the small box, not even in tiny letters',
    },
  },
  { notes: [/a part does not show: total/] },
);

for (const [name, file, values, error] of [
  ['a field that is read only', FORM, { office: 'x' }, /"office" is read only/],
  [
    'more letters than allowed',
    FORM,
    { postcode: '123456' },
    /at most 5 characters. This text has 6/,
  ],
  [
    'a button that is not there',
    FORM,
    { colour: 'pink' },
    /no choice called "pink".*red, green, blue/,
  ],
  ['a box that is not there', FORM, { member: 'Maybe' }, /no choice called "Maybe"/],
  ['a town that is not in the menu', FORM, { city: 'Paris' }, /no choice called "Paris"/],
  ['a day that is not in the list', FORM, { days: ['Tue', 'Never'] }, /no choice called "Never"/],
  ['a field that is not there', FORM, { nope: 'x' }, /no field called "nope"/],
  ['words in a signature field', FORM, { sig: 'x' }, /signature field/],
  ['a letter without a font', FORM, { remarks: 'a \ue123' }, /In "remarks": no built-in font has/],
  ['no answers at all', FORM, {}, /at least one field/],
  ['a file without a form', 'plain.pdf', { a: 'x' }, /no form fields/],
  ['a form that only Adobe can read', 'only-xfa.pdf', { a: 'x' }, /Adobe XFA/],
])
  fill(`refused: ${name}`, file, { values }, { error, skipForm: true });
