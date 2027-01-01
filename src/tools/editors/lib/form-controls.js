'use strict';
// The controls for the fields of a form. A field has one in the list and one for each of its boxes on the page.
//   { node, sync(value) shows a value, mark(isOn) shows that the field is in use, wait(isOn) shows the control itself until
//     the picture of the page has the new value (only on the page) }
const DC = window.DC;
const { el } = DC;
const F = (DC.pdfForm ||= {});

const LARGEST_LIST = 6; // lines
const NEARLY_FULL = 0.8; // of the letters that a field can hold

/** The controls of a form, the values in them, and what happens when one of them changes. */
F.Controls = class {
  /** events: { onchange(), onfocus(field, widget) } */
  constructor(fields, events) {
    this.fields = fields;
    this.events = events;
    this.saved = new Map(fields.map(field => [field.name, F.current(field)]));
    this.values = new Map(this.saved);
    this.byField = new Map(fields.map(({ name }) => [name, new Set()]));
    this.suggestions = el('div');
  }

  number(field) {
    return this.fields.indexOf(field);
  }

  /** { name: value } of the fields that have another value than in the file. */
  changed() {
    const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const entries = [...this.values];
    return Object.fromEntries(
      entries.filter(([name, value]) => !isSame(value, this.saved.get(name))),
    );
  }

  /** Takes a value from one control and shows it in the others. */
  set(field, value, from) {
    this.values.set(field.name, value);
    for (const control of this.byField.get(field.name)) {
      if (control !== from) control.sync(value);
      control.wait?.(true);
    }
    this.events.onchange();
  }

  reset() {
    for (const { name } of this.fields) {
      const value = this.saved.get(name);
      this.values.set(name, value);
      for (const control of this.byField.get(name)) {
        control.sync(value);
        control.wait?.(true);
      }
    }
    this.events.onchange();
  }

  mark(field, isOn) {
    for (const control of this.byField.get(field.name)) control.mark(isOn);
  }

  add(field, control) {
    this.byField.get(field.name).add(control);
    control.sync(this.values.get(field.name));
    return control;
  }

  remove(field, control) {
    this.byField.get(field.name).delete(control);
  }

  /** What all controls of a field have in common. */
  common(field, onfocus) {
    return {
      disabled: field.readOnly,
      onfocus: () => {
        this.mark(field, true);
        onfocus?.();
      },
      onblur: () => this.mark(field, false),
    };
  }

  /* ---------- text and lists ---------- */

  /** A control for what is written into a box. */
  written(field, attributes, onfocus) {
    const all = { ...this.common(field, onfocus), autocomplete: 'off', ...attributes };
    const isList = field.type === 'list' || (field.type === 'select' && !field.editable);
    const control = isList ? this.list(field, all) : this.text(field, all);
    control.mark = isOn => control.node.classList.toggle('hot', isOn);
    return this.add(field, control);
  }

  list(field, attributes) {
    const { type, multi, options } = field;
    const isOpen = type === 'list';
    const hasEmpty = !isOpen && !options.some(([value]) => value === '');
    const isValue = ({ dataset }) => dataset.v !== undefined;
    const node = el(
      'select',
      {
        ...attributes,
        multiple: isOpen && multi,
        size: isOpen ? String(DC.clamp(options.length, 2, LARGEST_LIST)) : null,
        onchange: () => {
          const chosen = [...node.options].filter(option => option.selected && isValue(option));
          const values = chosen.map(({ dataset }) => dataset.v);
          this.set(field, isOpen ? values : values[0] || '', control);
        },
      },
      hasEmpty && el('option', {}, 'Choose'),
      options.map(([value, label]) => el('option', { 'data-v': value }, label)),
    );
    const sync = value => {
      const wanted = F.listOf(value);
      let isAny = false;
      for (const option of node.options) {
        option.selected = isValue(option) && wanted.includes(option.dataset.v);
        isAny ||= option.selected;
      }
      if (!isAny && hasEmpty) node.options[0].selected = true;
    };
    const control = { node, sync };
    return control;
  }

  text(field, attributes) {
    const { type, multiline, max } = field;
    const kind = multiline ? { rows: '3' } : { type: type === 'password' ? 'password' : 'text' };
    const node = el(multiline ? 'textarea' : 'input', {
      ...attributes,
      ...kind,
      maxlength: max == null ? null : String(max),
      dir: 'auto',
      oninput: () => this.set(field, node.value, control),
    });
    const control = { node, sync: value => (node.value = value ?? '') };
    if (type === 'select') {
      node.setAttribute('list', this.suggest(field));
      control.sync = value => (node.value = F.shownAs(field, value));
    }
    return control;
  }

  /** The choices for a field in which other text can be typed as well. Returns their id. */
  suggest(field) {
    const id = `pf-choices-${this.number(field)}`;
    const isThere = [...this.suggestions.children].some(list => list.id === id);
    if (!isThere)
      this.suggestions.append(
        el(
          'datalist',
          { id },
          field.options.map(([, label]) => el('option', { value: label })),
        ),
      );
    return id;
  }

  /* ---------- boxes and choices ---------- */

  /** A box or a round choice as it stands on the page. */
  box(field, widget) {
    const isOneOf = F.isOneOf(field);
    const isRadio = field.type === 'radio';
    const node = el('input', {
      ...this.common(field),
      type: isRadio ? 'radio' : 'checkbox',
      name: isRadio ? `pf-page-${this.number(field)}` : null,
      onchange: () => {
        const isOn = node.checked;
        this.set(field, isOneOf ? (isOn ? widget.on : '') : isOn, null);
      },
    });
    return this.add(field, {
      node,
      sync: value => (node.checked = isOneOf ? value === widget.on : !!value),
      mark: isOn => node.classList.toggle('hot', isOn),
    });
  }

  /* ---------- rows of the list ---------- */

  /** A field with its name and what it asks for. */
  row(field) {
    const hint = hintOf(field);
    if (F.isOneOf(field)) return this.choiceRow(field, hint);
    return field.type === 'check' ? this.tickRow(field, hint) : this.writtenRow(field, hint);
  }

  tickRow(field, hint) {
    const box = el('input', {
      ...this.common(field, () => this.events.onfocus(field)),
      type: 'checkbox',
      onchange: () => this.set(field, box.checked, control),
    });
    const words = el('span', {}, F.title(field), hint && el('small', {}, hint));
    const row = el('div', { class: 'f' }, el('label', { class: 'ck' }, box, words));
    const control = {
      node: box,
      sync: value => (box.checked = !!value),
      mark: isOn => row.classList.toggle('hot', isOn),
    };
    this.add(field, control);
    return row;
  }

  /** Boxes of which only one can be on, and a last choice for none. */
  choiceRow(field, hint) {
    const byState = new Map();
    for (const widget of field.widgets)
      if (!widget.hidden && !byState.has(widget.on)) byState.set(widget.on, widget);
    const choice = (value, label, widget) => {
      const radio = el('input', {
        ...this.common(field, () => this.events.onfocus(field, widget)),
        type: 'radio',
        name: `pf-${this.number(field)}`,
        'data-v': value,
        onchange: () => this.set(field, value, control),
      });
      radios.push(radio);
      return el('label', { class: 'ck' }, radio, el('span', {}, label));
    };
    const radios = [];
    const row = el(
      'fieldset',
      { class: 'f' },
      el('legend', {}, F.title(field)),
      [...byState.values()].map(widget => choice(widget.on, widget.label || widget.on, widget)),
      choice('', 'No choice'),
      hint && el('small', {}, hint),
    );
    const control = {
      sync: value => {
        for (const radio of radios) radio.checked = radio.dataset.v === (value || '');
      },
      mark: isOn => row.classList.toggle('hot', isOn),
    };
    this.add(field, control);
    return row;
  }

  writtenRow(field, hint) {
    const id = `pf-${this.number(field)}`;
    const about = el('div', { id: `${id}-h` }, hint && el('small', {}, hint));
    const attributes = { id, 'aria-describedby': about.id };
    const control = this.written(field, attributes, () => this.events.onfocus(field));
    if (field.max != null) about.append(this.room(field, control));
    const label = el('label', { class: 'lb', for: id }, F.title(field));
    const row = el('div', { class: 'f' }, label, control.node, about);
    control.mark = isOn => row.classList.toggle('hot', isOn);
    return row;
  }

  /** Says how full a field is, but only when there is little space left. */
  room({ max }, control) {
    const text = el('small', {});
    const show = () => {
      const { length } = control.node.value;
      text.hidden = length < max * NEARLY_FULL;
      text.textContent = text.hidden ? '' : `${length} of ${DC.plural(max, 'character')}`;
    };
    const { sync } = control;
    control.sync = value => {
      sync(value);
      show();
    };
    control.node.addEventListener('input', show);
    show();
    return text;
  }
};

function hintOf({ readOnly, required, type, multi }) {
  return [
    readOnly && 'Read only',
    required && !readOnly && 'Must be filled in',
    type === 'list' && multi && 'Several choices possible',
  ]
    .filter(Boolean)
    .join('. ');
}
