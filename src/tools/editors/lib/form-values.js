'use strict';
// The fields of a form and their values. A field is what the engine calls so in formInfo: { name, type, value, widgets, ... }.
// A widget is one box of a field on a page.
const DC = window.DC;
const { UserError } = DC;
const F = (DC.pdfForm ||= {});

/** Fields whose value is written into their box. */
F.WRITTEN = new Set(['text', 'password', 'select', 'list']);

/** Fields that can be filled in here. */
F.FILLABLE = new Set([...F.WRITTEN, 'check', 'radio']);

F.listOf = value => {
  if (Array.isArray(value)) return value;
  return value == null || value === '' ? [] : [value];
};

F.title = ({ label, name }) => String(label || name || '').trim() || 'Field without a name';

F.isShown = ({ widgets }) => widgets.some(({ hidden }) => !hidden);

F.firstShown = ({ widgets }) => widgets.find(({ hidden }) => !hidden);

/** Only one box of the field can be on: choices, and boxes under one name with different states, such as Yes and No. */
F.isOneOf = ({ type, widgets }) =>
  type === 'radio' || (type === 'check' && new Set(widgets.map(({ on }) => on)).size > 1);

/** The value that the file has. */
F.current = field => {
  if (F.isOneOf(field)) {
    const state = field.type === 'radio' ? field.value : field.state;
    return state === 'Off' ? '' : state;
  }
  if (field.type === 'select') return F.listOf(field.value)[0] || '';
  return field.type === 'list' ? F.listOf(field.value) : field.value;
};

/** What a choice looks like on the page. A value that is not among the choices was typed. */
F.shownAs = ({ options }, value) => {
  const known = options.find(([saved]) => saved === value);
  return known ? known[1] : String(value ?? '');
};

F.refuseEmptyForm = ({ xfa }) => {
  throw new UserError(
    xfa
      ? 'This form uses Adobe XFA, a format that only Adobe Acrobat and Reader can fill in. Open it there, fill it in, and print it to PDF if you want to work with it here.'
      : 'This PDF has no form fields to fill in. Use Edit PDF to type text onto the page instead.',
  );
};

/* ---------- values from outside ---------- */

/** The saved value of a choice, which can be named by its value or its label. */
const choiceOf = ({ options }, name) =>
  (options.find(([saved]) => saved === name) || options.find(([, label]) => label === name))?.[0];

function tickOf({ widgets }, value, refuse) {
  if (typeof value === 'string' && !['', 'Off', widgets[0]?.on].includes(value))
    refuse(`has no box called "${value}".`);
  return value !== 'Off' && !!value;
}

function boxOf({ widgets }, value, refuse) {
  if (value === true) return widgets[0].on;
  if (value === false || value == null || value === '' || value === 'Off') return '';
  const name = String(value);
  const box = widgets.find(({ on }) => on === name) || widgets.find(({ label }) => label === name);
  if (!box)
    refuse(`has no choice called "${name}". Choices: ${widgets.map(({ on }) => on).join(', ')}.`);
  return box.on;
}

function selectedOf(field, value, refuse) {
  const name = String(value ?? '');
  const choice = choiceOf(field, name);
  if (choice === undefined && name && !field.editable) refuse(`has no choice called "${name}".`);
  return choice ?? name;
}

function listedOf(field, value, refuse) {
  const choices = F.listOf(value).map(
    name => choiceOf(field, String(name)) ?? refuse(`has no choice called "${name}".`),
  );
  if (choices.length > 1 && !field.multi) refuse('takes only one choice.');
  return choices;
}

function textOf({ multiline, max }, value, refuse) {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n');
  const text = multiline ? lines : lines.replace(/\n+/g, ' ');
  const { length } = [...text];
  if (max != null && length > max)
    refuse(`takes at most ${DC.plural(max, 'character')}. This text has ${length}.`);
  return text;
}

const READERS = { select: selectedOf, list: listedOf, text: textOf, password: textOf };

/** One value as the engine wants it. Throws a plain sentence when it does not fit the field. */
F.checked = (field, value) => {
  const refuse = why => {
    throw new UserError(`"${F.title(field)}" ${why}`);
  };
  if (field.type === 'signature')
    refuse('is a signature field. Use Sign PDF to put a signature on the page.');
  if (!F.FILLABLE.has(field.type)) refuse('cannot be filled in here.');
  const read = F.isOneOf(field) ? boxOf : READERS[field.type] || tickOf;
  const result = read(field, value, refuse);
  if (field.readOnly && JSON.stringify(result) !== JSON.stringify(F.current(field)))
    refuse('is read only and cannot be changed.');
  return result;
};
