'use strict';
// Meme maker: bold captions on a picture, or in a white strip above it.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const HEAVY_FONT =
  'Impact, "Anton", "Arial Narrow Bold", "Haettenschweiler", "Noto Sans Arabic", ' + I.FONT;
const LARGEST = 0.2; // font size of a text on the picture, of its height
const OUTLINE = 0.14; // of the font size
const CAPTION_SIZE = 0.062; // font size of the caption above, of the width of the picture
const CAPTION_LINE = 1.25; // of the font size
const TEXT_COLOR = '#111';

const isFilled = text => !!text?.trim();
const written = (text, { upper }) => (upper ? text.toLocaleUpperCase() : text);

/* ---------- on the picture ---------- */

/** The texts from the form in the places where they start. */
const textsFrom = ({ top, bottom }) =>
  [
    { id: 'top', text: top, y: 0.02 },
    { id: 'bottom', text: bottom, y: 0.76 },
  ]
    .filter(({ text }) => isFilled(text))
    .map(item => ({ ...item, x: 0.03, w: 0.94, h: 0.22 }));

/** The middle of the first line. A text near an edge of the picture stays at that edge, others are in the middle of their box. */
function firstLineAt({ y, h }, { size, lines, lineHeight }, height) {
  const middle = y + h / 2;
  if (middle < 0.34) return y * height + size * 0.58;
  if (middle > 0.66) return (y + h) * height - (lines.length - 0.42) * lineHeight;
  return middle * height - ((lines.length - 1) / 2) * lineHeight;
}

function paintTexts(pen, width, height, texts, options) {
  const font = size => `900 ${size}px ${HEAVY_FONT}`;
  for (const item of texts) {
    const text = written(item.text, options);
    if (!isFilled(text)) continue;
    const box = { width: item.w * width * 0.97, height: item.h * height };
    const fitted = I.fitText(pen, text, { ...box, font, most: height * LARGEST });
    pen.font = font(fitted.size);
    I.alignToMiddle(pen);
    pen.lineJoin = 'round';
    pen.lineWidth = fitted.size * OUTLINE;
    pen.strokeStyle = options.outline;
    pen.fillStyle = options.color;
    const x = (item.x + item.w / 2) * width;
    const start = firstLineAt(item, fitted, height);
    for (const [index, line] of fitted.lines.entries()) {
      const y = start + index * fitted.lineHeight;
      I.writeLine(pen, line, x, y, { outlined: true });
      I.writeLine(pen, line, x, y);
    }
  }
}

/* ---------- above the picture ---------- */

/** The strip for the caption: its height, and paint(pen). */
function captionFor(options, width) {
  const size = width * CAPTION_SIZE;
  const font = `bold ${size}px ${I.FONT}`;
  const pen = I.canvas(4, 4).getContext('2d');
  pen.font = font;
  const lines = I.wrapText(pen, written(options.top, options), width * 0.92);
  return {
    height: Math.round((lines.length * CAPTION_LINE + 0.9) * size),
    paint(target) {
      target.font = font;
      target.fillStyle = TEXT_COLOR;
      I.alignToMiddle(target);
      for (const [index, line] of lines.entries())
        I.writeLine(target, line, width / 2, (index * CAPTION_LINE + 1.07) * size);
    },
  };
}

/** The picture with a white strip above it. */
function withStrip({ data, width, height }, stripHeight) {
  const strip = width * stripHeight * 4;
  const higher = new Uint8ClampedArray(strip + data.length);
  higher.fill(255, 0, strip);
  higher.set(data, strip);
  return { data: higher, width, height: height + stripHeight };
}

/* ---------- running ---------- */

function makeMeme(file, options, ctx) {
  const isAbove = options.style === 'above';
  const texts = options.texts || textsFrom(options);
  if (isAbove ? !isFilled(options.top) : !texts.length)
    throw new DC.UserError('Write a caption first.');
  const paint = (pen, width, height) => paintTexts(pen, width, height, texts, options);
  const settings = { suffix: '-meme', save: { format: options.format } };
  return I.change(file, ctx, settings, picture => {
    if (!isAbove) return I.drawOver(picture, paint, ctx);
    const caption = captionFor(options, picture.width);
    return I.drawOver(withStrip(picture, caption.height), caption.paint, ctx);
  });
}

/* ---------- the editor ---------- */

const isExtra = ({ id }) => id.startsWith('x'); // a text that is not from the form

/** The texts on the picture after the user has changed something in the form. */
function followForm(list, options) {
  const fromForm = textsFrom(options);
  const isGone = item => !isExtra(item) && !fromForm.some(({ id }) => id === item.id);
  const kept = list.filter(item => !isGone(item));
  for (const text of fromForm) {
    const known = kept.find(({ id }) => id === text.id);
    if (known) known.text = text.text;
    else kept.push({ ...text, cls: 'im-free' });
  }
  return kept;
}

/** One field for each extra text. They are only replaced when there is another text, so that typing is not disturbed. */
function extraFields(onchange) {
  const root = el('div');
  let shown = '';
  const fieldFor = (item, index) => {
    const id = 'im-' + item.id;
    const oninput = event => {
      item.text = event.target.value;
      onchange();
    };
    const attributes = { id, 'data-id': item.id, rows: '2', dir: 'auto', oninput };
    const label = el('label', { class: 'lb', for: id }, 'Extra text ' + (index + 1));
    return el('div', { class: 'f' }, label, el('textarea', attributes, item.text));
  };
  return {
    root,
    update(list) {
      const extras = list.filter(isExtra);
      const wanted = extras.map(({ id }) => id).join();
      if (wanted === shown) return;
      shown = wanted;
      root.replaceChildren(...extras.map(fieldFor));
    },
  };
}

/** What the picture looks like with its caption above it. */
function previewAbove(picture, options) {
  const { width, height } = picture;
  const caption = captionFor(options, width);
  const canvas = I.canvas(width, height + caption.height);
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, width, caption.height);
  pen.drawImage(picture, 0, caption.height);
  caption.paint(pen);
  return I.framed(canvas, 'Preview with the caption above the picture');
}

async function view(host, files, api) {
  const options = api.opts;
  const isOn = () => options.style === 'on';
  const fields = extraFields(() => {
    editor.paint();
    api.changed();
  });
  const add = I.button('Add another text', 'plus', () => {
    if (!editor.picture) return;
    const numbers = editor.list.filter(isExtra).map(({ id }) => Number(id.slice(1)));
    const id = 'x' + (Math.max(0, ...numbers) + 1);
    const place = { x: 0.1, y: 0.4, w: 0.8, h: 0.16 };
    editor.stage.add({ id, text: 'TEXT', ...place, cls: 'im-free' });
    const field = fields.root.querySelector(`[data-id=${id}]`);
    field.focus();
    field.select();
  });
  const above = el('div', { class: 'stage', hidden: true });

  const editor = new I.BoxEditor(host, files, api, {
    stage: { draw: false, label: ({ text }) => 'Text ' + text },
    init: () => (isOn() ? followForm([], options) : []),
    paint(pen, picture, list) {
      if (isOn()) paintTexts(pen, pen.canvas.width, pen.canvas.height, list, options);
    },
    caption: () =>
      isOn()
        ? 'Drag a text to move it, or a corner to change its size.'
        : 'The caption gets its own white strip above the picture.',
    onchange(list) {
      for (const id of ['top', 'bottom'])
        if (isFilled(options[id]) && !list.some(item => item.id === id)) api.set(id, ''); // removed
      fields.update(list);
    },
  });
  editor.stage.root.after(above);
  host.append(el('div', { class: 'im-bar im-more' }, add), fields.root);

  const showStyle = () => {
    editor.stage.root.hidden = !isOn();
    above.hidden = isOn();
    add.hidden = fields.root.hidden = !isOn();
    if (!isOn() && editor.picture)
      above.replaceChildren(previewAbove(editor.picture.canvas, options));
  };
  api.onOpts(id => {
    if (editor.picture && ['top', 'bottom', 'style'].includes(id))
      editor.list = followForm(editor.list, options);
    showStyle();
  });
  await editor.ready();
  fields.update(editor.list);
  showStyle();
  return {
    async data() {
      if (!isOn()) return {};
      await editor.ready();
      return { texts: editor.list.map(({ text, x, y, w, h }) => ({ text, x, y, w, h })) };
    },
    destroy: () => editor.destroy(),
  };
}

/* ---------- the tool ---------- */

const isOnPicture = options => options.style === 'on';

DC.tool({
  id: 'meme-maker',
  name: 'Meme maker',
  icon: 'laugh',
  desc: 'Bold captions on or above a picture',
  keywords: 'caption funny text impact top bottom gif',
  accept: ['image'],
  max: 1,
  action: 'Create meme',
  options: [
    {
      id: 'style',
      type: 'seg',
      label: 'Caption',
      def: 'on',
      choices: [
        ['on', 'On the picture'],
        ['above', 'Above the picture'],
      ],
    },
    { id: 'top', type: 'textarea', rows: 2, label: 'Top text', def: 'TOP TEXT' },
    {
      id: 'bottom',
      type: 'textarea',
      rows: 2,
      label: 'Bottom text',
      def: '',
      show: isOnPicture,
    },
    { id: 'upper', type: 'check', label: 'Capital letters', def: true },
    { id: 'color', type: 'color', label: 'Text colour', def: '#ffffff', show: isOnPicture },
    {
      id: 'outline',
      type: 'color',
      label: 'Outline colour',
      def: '#000000',
      more: true,
      show: isOnPicture,
    },
    { ...I.FORMAT, more: true },
  ],
  view,
  // texts: the texts on the picture with their places, from the editor.
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) => makeMeme(file, options, fileCtx)),
});
