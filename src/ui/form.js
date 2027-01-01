'use strict';
// Builds the form for a list of options. Every field type has one builder below, which returns the
// element and a function that shows a value set by the program.
const DC = window.DC;
const { el } = DC;

const PLACES = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
];

const fieldId = option => 'o-' + option.id;
const helpId = option => (option.help ? fieldId(option) + '-h' : null);
const help = option => option.help && el('small', { id: helpId(option) }, option.help);
const text = value => (value == null ? '' : String(value));

/** A label above a control, with the help text below. */
const labelled = (option, control, besideLabel) =>
  el(
    'div',
    { class: 'f' },
    el('label', { class: 'lb', for: fieldId(option) }, option.label, besideLabel),
    control,
    help(option),
  );

const common = option => ({ id: fieldId(option), 'aria-describedby': helpId(option) });

const nameOfPlace = place => (place === 'center' ? 'centre' : place.replace('-', ' '));

function radios(option, value, change) {
  const places = option.type === 'pos9';
  const choices = places ? PLACES.map(place => [place, nameOfPlace(place)]) : option.choices;
  const inputs = choices.map(([choice, label]) =>
    el('input', {
      type: 'radio',
      name: fieldId(option),
      value: String(choice),
      checked: choice === value,
      'aria-label': label,
      onchange: () => change(choice),
    }),
  );
  const node = el(
    'fieldset',
    { class: 'f', 'aria-describedby': helpId(option) },
    el('legend', {}, option.label),
    el(
      'div',
      { class: option.type },
      inputs.map((input, i) => el('label', {}, input, el('span', {}, places ? '' : choices[i][1]))),
    ),
    help(option),
  );
  const write = chosen => {
    for (const input of inputs) input.checked = input.value === String(chosen);
  };
  return { node, write };
}

function checkbox(option, value, change) {
  const input = el('input', {
    type: 'checkbox',
    ...common(option),
    checked: !!value,
    onchange: () => change(input.checked),
  });
  const label = el('label', { class: 'ck' }, input, el('span', {}, option.label, help(option)));
  const write = checked => {
    input.checked = !!checked;
  };
  return { node: el('div', { class: 'f' }, label), write };
}

function select(option, value, change) {
  const input = el(
    'select',
    { ...common(option), onchange: () => change(option.choices[input.selectedIndex][0]) },
    option.choices.map(([choice, label]) =>
      el('option', { value: String(choice), selected: choice === value }, label),
    ),
  );
  const write = chosen => {
    input.value = String(chosen);
  };
  return { node: labelled(option, input), write };
}

function range(option, value, change) {
  const unit = option.unit || '';
  const shown = el('output', {}, value + unit);
  const input = el('input', {
    type: 'range',
    ...common(option),
    min: String(option.min),
    max: String(option.max),
    step: String(option.step || 1),
    value: String(value),
    oninput: () => {
      shown.textContent = input.value + unit;
      change(Number(input.value));
    },
  });
  const write = number => {
    input.value = String(number);
    shown.textContent = number + unit;
  };
  return { node: labelled(option, input, shown), write };
}

function number(option, value, change) {
  const input = el('input', {
    type: 'number',
    ...common(option),
    min: option.min == null ? null : String(option.min),
    max: option.max == null ? null : String(option.max),
    step: String(option.step || 'any'),
    value: text(value),
    inputMode: 'decimal',
    // For something that is no number, browsers report an empty field.
    oninput: () =>
      change(input.validity.badInput ? NaN : input.value === '' ? null : Number(input.value)),
    onwheel: () => input.blur(), // scrolling the page must not change the number
  });
  return { node: labelled(option, input), write: writeValue(input) };
}

function textarea(option, value, change) {
  const input = el(
    'textarea',
    {
      ...common(option),
      rows: String(option.rows || 5),
      placeholder: option.placeholder,
      dir: 'auto',
      oninput: () => change(input.value),
    },
    text(value),
  );
  return { node: labelled(option, input), write: writeValue(input) };
}

/** Text, password and colour. */
function line(option, value, change) {
  const input = el('input', {
    type: option.type,
    ...common(option),
    value: text(value),
    placeholder: option.placeholder,
    autocomplete: 'off',
    dir: option.type === 'text' ? 'auto' : null,
    oninput: () => change(input.value),
  });
  const control = option.type === 'password' ? DC.passwordField(input) : input;
  return { node: labelled(option, control), write: writeValue(input) };
}

const writeValue = input => value => {
  input.value = text(value);
};

const BUILDERS = {
  seg: radios,
  pos9: radios,
  check: checkbox,
  select,
  range,
  number,
  textarea,
  text: line,
  password: line,
  color: line,
};

/** The options that few people need, folded up. What has been changed is never out of sight. */
const folded = (fields, values) =>
  el(
    'details',
    { class: 'rare', open: fields.some(({ option: { id, def } }) => values[id] !== def) },
    el('summary', {}, 'More options'),
    fields.map(({ node }) => node),
  );

/**
 * A form for tool.options. It writes what the user enters into `values` and then calls onchange(id).
 * The returned element has a method set(id, value), with which an editor can change an option itself,
 * and in `paste` the field of an option that stands in for a file.
 */
DC.form = (tool, values, onchange, files = []) => {
  const fields = new Map();
  let fold = null;
  const showFitting = () => {
    for (const { option, node } of fields.values())
      node.hidden = !DC.isShown(option, values, files);
    if (fold)
      fold.hidden = [...fields.values()].every(({ option, node }) => !option.more || node.hidden);
  };
  for (const option of tool.options) {
    const change = value => {
      values[option.id] = value;
      showFitting();
      onchange?.(option.id);
    };
    const field = BUILDERS[option.type](option, values[option.id], change);
    fields.set(option.id, { option, ...field });
  }
  const all = [...fields.values()];
  const rare = all.filter(({ option }) => option.more);
  if (rare.length) fold = folded(rare, values);
  const form = el(
    'div',
    { class: 'form' },
    all.filter(({ option }) => !option.paste && !option.more).map(({ node }) => node),
    fold,
  );
  // The text that stands in for a file. Its place is where the files would be.
  form.paste = all.find(({ option }) => option.paste)?.node;
  form.set = (id, value) => {
    if (!fields.has(id)) return;
    values[id] = value;
    fields.get(id).write(value);
    if (fields.get(id).option.more) fold.open = true;
    showFitting();
  };
  showFitting();
  return form;
};
