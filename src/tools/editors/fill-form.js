'use strict';
// Fill form. Headless: DC.run('fill-form', [file], { values, flatten }).
//   values  { 'field name': value }. Only the fields named here change; all others keep the look they had.
//     text, password: text        checkbox: true | false, or the name of one box when several boxes share a field
//     radio: name of the choice, '' = none        dropdown: export value or label (own text only when the field allows it)
//     list box: value, or [values] when the field allows several
//   flatten  true: the values become part of the page and the fields are gone
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});
const F = (DC.pdfForm ||= {});

const MOST_NAMES = 8; // in a note

/** Fields that the form asks for and that stay empty. */
function stillEmpty(fields, values) {
  const isEmpty = field => {
    const value = field.name in values ? values[field.name] : F.current(field);
    return !F.listOf(value).length || value === false || value === 'Off';
  };
  return fields.filter(
    field =>
      field.required &&
      !field.readOnly &&
      F.isShown(field) &&
      F.FILLABLE.has(field.type) &&
      isEmpty(field),
  );
}

/** What the user should know about the result. */
function explain({ xfa, scripts, fields }, { values, flatten, cut }, ctx) {
  if (xfa)
    ctx.note('The Adobe XFA layer of this form was left out. The normal form fields are kept.');
  if (scripts)
    ctx.note(
      'This form uses scripts to calculate or check some fields. They do not run here, so check the totals yourself.',
    );
  if (cut.length)
    ctx.note(
      `Does not fit in its box, so a part does not show: ${cut.join(', ')}.${
        flatten
          ? ' Turn "Make it final" off to keep the whole answer inside the field.'
          : ' The whole answer is stored in the field.'
      }`,
    );
  const empty = stillEmpty(fields, values).map(F.title);
  if (!empty.length) return;
  const more = empty.length > MOST_NAMES ? ` and ${empty.length - MOST_NAMES} more` : '';
  const names = empty.slice(0, MOST_NAMES).join(', ');
  ctx.note(`Still empty, although the form asks for it: ${names}${more}.`);
}

P.tool({
  id: 'fill-form',
  name: 'Fill form',
  icon: 'form-input',
  desc: 'Fill in text fields, tick boxes and lists of a PDF form',
  keywords: 'acroform fields checkbox radio dropdown application flatten',
  accept: ['pdf'],
  max: 1,
  action: 'Save filled form',
  long: 'Type on the page or in the list. Both stay in step, and the page shows exactly what the saved file will look like.',
  options: [
    {
      id: 'flatten',
      type: 'check',
      label: 'Make it final',
      def: false,
      help: 'The answers become part of the page and nobody can change the fields any more. Leave this off to keep the form fillable.',
    },
  ],
  view: (host, [file], api) => F.edit(host, file, api),
  async run([file], { values = {}, flatten = false }, ctx) {
    const bytes = await P.openToChange(file, ctx);
    const info = await P.engine('formInfo', { bytes }, null, P.job(ctx));
    if (!info.fields.some(({ type }) => F.FILLABLE.has(type))) F.refuseEmptyForm(info);
    const count = Object.keys(values).length;
    if (!count && !flatten) throw new UserError('Fill in at least one field first.');
    ctx.progress(0.3, 'Filling in');
    await ctx.tick();
    const filled = await F.fill(bytes, info, values, { flatten, ctx });
    explain(info, { values, flatten, cut: filled.cut }, ctx);
    const what = count ? `${DC.plural(count, 'field')} filled in` : 'Answers kept as they were';
    return [P.out(`${file.stem}-filled`, filled.bytes, what + (flatten ? ', made final' : ''))];
  },
});
