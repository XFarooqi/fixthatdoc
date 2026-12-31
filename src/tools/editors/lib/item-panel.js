'use strict';
// The panel beside the page of Edit PDF: colours, sizes and text of the selected item, or of the next one.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const HINT = {
  select:
    'Tap something you added to move it, resize it or change how it looks. Pick a tool above to add more.',
  text: 'Tap the page where the text should start, or drag to set the width.',
  cover: 'Tap a line of text on the page to retype it, or drag over the part to replace.',
  highlight: 'Drag over the words to mark.',
  pen: 'Draw on the page. Each stroke can be moved or removed later.',
  rect: 'Drag on the page to draw a rectangle.',
  ellipse: 'Drag on the page to draw an ellipse.',
  line: 'Drag from one end to the other. Hold Shift for straight angles.',
  arrow: 'Drag from the start to the tip. Hold Shift for straight angles.',
  pick: 'Tap the page where it has the colour you want.',
};

const HIDES =
  'Retyping covers the old text, it does not remove it. The old words are still inside the file and can be copied out. Use Redact PDF to remove them for good.';

const ALIGN = [
  ['left', 'Left'],
  ['center', 'Middle'],
  ['right', 'Right'],
];

const LINE = { id: 'width', type: 'number', label: 'Line width', min: 0.25, max: 60, step: 0.25 };

const COLOR = { id: 'color', type: 'color', label: 'Colour' };

const SEE = { id: 'solid', type: 'range', label: 'Opacity', min: 10, max: 100, step: 5, unit: '%' };

const TEXT = [
  { id: 'text', type: 'textarea', label: 'Text', rows: 3 },
  { id: 'size', type: 'number', label: 'Size, in points', min: 3, max: 400, step: 0.5 },
  { id: 'color', type: 'color', label: 'Text colour' },
  { id: 'bold', type: 'check', label: 'Bold' },
  { id: 'italic', type: 'check', label: 'Italic' },
  { id: 'align', type: 'seg', label: 'Align', choices: ALIGN },
];

const FORMS = {
  text: [...TEXT, SEE],
  cover: [TEXT[0], { id: 'fill', type: 'color', label: 'Cover colour' }, ...TEXT.slice(1)],
  image: [SEE],
  highlight: [COLOR, SEE],
  pen: [COLOR, LINE, SEE],
  line: [COLOR, LINE, SEE],
  arrow: [COLOR, LINE, SEE],
  rect: [
    { id: 'outline', type: 'check', label: 'Outline' },
    Object.assign({ show: o => o.outline }, COLOR, { label: 'Outline colour' }),
    Object.assign({ show: o => o.outline }, LINE),
    { id: 'filled', type: 'check', label: 'Fill' },
    { id: 'fill', type: 'color', label: 'Fill colour', show: o => o.filled },
    SEE,
  ],
};

FORMS.ellipse = FORMS.rect;

/** What a change in the form means for the item. */
function changeOf(key, form, type) {
  const hasOutline = type !== 'rect' && type !== 'ellipse' ? true : form.outline;
  switch (key) {
    case 'solid':
      return { opacity: form.solid / 100 };
    case 'outline':
    case 'color':
      return { color: hasOutline ? form.color : null };
    case 'filled':
    case 'fill':
      return { fill: type === 'cover' || form.filled ? form.fill : null };
    default:
      return { [key]: form[key] };
  }
}

/** The values in the form for an item. */
const formOf = (item, type) => ({
  ...item,
  solid: Math.round((item.opacity ?? 1) * 100),
  align: item.align || (E.rtl(item.text) ? 'right' : 'left'),
  outline: item.color !== null,
  color: item.color || '#000000',
  filled: !!item.fill,
  fill: item.fill || (type === 'cover' ? '#ffffff' : '#fff3bf'),
});

/** What is wrong with a drawn text, or ''. info: see ItemLooks.infoOf. */
function problemOf(item, info) {
  if (!info) return '';
  if (info.error) return info.error;
  if (info.missing?.length)
    return `No built-in font has ${info.missing.slice(0, 12).join(' ')}. Take that out, or add it as a picture.`;
  if (info.over)
    return item.type === 'cover'
      ? 'The text is larger than its box. Make the box wider, or the text smaller.'
      : 'One word is wider than the box. Make the box wider, or the text smaller.';
  return item.type === 'text' && item.y + item.h > 1.001
    ? 'The text runs over the bottom of the page.'
    : '';
}

E.ItemPanel = class {
  /** looks: { type: colours and so on of the next item }, changed here. onpick(item): choose a colour from the page. */
  constructor(board, looks, onpick) {
    Object.assign(this, { board, looks, onpick });
    this.node = el('div', { class: 'pe-panel' });
    this.hint = el('p', { 'aria-live': 'polite' });
    this.problem = el('div', { 'aria-live': 'polite' });
    this.shown = {};
  }

  /** Shows the selected item, or the next one of a tool. Nothing happens when it is shown already, unless isForced. */
  show(tool, isForced = false) {
    const item = this.board.selected;
    const type = item ? item.type : tool;
    if (!isForced && this.shown.item === item && this.shown.type === type) return;
    this.shown = { item, type };
    this.problem.replaceChildren();
    this.hint.textContent = HINT[type] || HINT.select;
    if (!FORMS[type]) {
      this.node.replaceChildren(el('h2', {}, 'What you can do'), this.hint);
      return;
    }
    const form = this.form(item, type);
    this.node.replaceChildren(
      el('h2', {}, item ? E.TYPES[type] : `Next: ${E.TYPES[type].toLowerCase()}`),
      ...(item ? [] : [this.hint]),
      ...(type === 'cover' ? [el('div', { class: 'msg warn' }, HIDES)] : []),
      form,
      this.problem,
    );
    if (!item) return;
    if (type === 'cover') form.querySelector('#o-fill').closest('.f').append(this.pickButton(item));
    this.node.append(P.btn('Delete', 'trash-2', () => this.board.remove(item)));
    this.showProblem();
  }

  form(item, type) {
    const options = FORMS[type].filter(({ id }) => item || id !== 'text');
    const values = formOf(item || this.looks[type], type);
    return DC.form({ options }, values, key => {
      const { min = -Infinity, max = Infinity } = options.find(({ id }) => id === key);
      const isNumber = key === 'size' || key === 'width';
      if (isNumber && !(values[key] >= min && values[key] <= max)) return; // still being typed
      const change = changeOf(key, values, type);
      // The next item gets the same look, but not the text, nor the paper colour of this place.
      const isOwn = key === 'text' || key === 'align' || (type === 'cover' && key === 'fill');
      if (!isOwn) Object.assign(this.looks[type], change);
      if (!item) return;
      this.board.set(change, item);
      this.showProblem();
    });
  }

  pickButton(item) {
    return P.btn('Pick from the page', 'pipette', () => this.onpick(item), {
      style: { marginTop: '8px' },
    });
  }

  showProblem() {
    const item = this.board.selected;
    const problem = item && problemOf(item, this.board.looks.infoOf(item));
    this.problem.replaceChildren(...(problem ? [el('div', { class: 'msg warn' }, problem)] : []));
  }

  focusText() {
    const field = this.node.querySelector('textarea');
    field?.focus({ preventScroll: innerWidth > 860 });
    field?.select();
  }
};
