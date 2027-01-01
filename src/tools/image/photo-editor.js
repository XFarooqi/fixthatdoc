'use strict';
// Photo editor: light, colours and filters, and texts, shapes and arrows on the picture.
const DC = window.DC;
const { el, clamp } = DC;
const I = (DC.img ||= {});

/* ---------- light and colours ---------- */

const FILTERS = {
  none: {},
  gray: { grayscale: true },
  sepia: { sepia: true },
  bw: { threshold: 128 },
  invert: { invert: true },
  vivid: { saturation: 0.35, contrast: 0.1 },
  warm: { temperature: 0.5, saturation: 0.08 },
  cool: { temperature: -0.5 },
  fade: { contrast: -0.2, brightness: 0.06, saturation: -0.25 },
};

/** The sliders and the filter together, as arguments for ops.adjust of the engine. Null when they change nothing. */
function adjustmentFor(options) {
  const filter = FILTERS[options.filter];
  const strength = id => options[id] / 100 + (filter[id] || 0);
  const look = {
    brightness: clamp(strength('brightness') * 0.6, -1, 1),
    contrast: clamp(strength('contrast') * 0.8, -0.95, 0.95),
    saturation: clamp(strength('saturation'), -1, 2),
    temperature: clamp(strength('temperature'), -2, 2),
    gamma: 2 ** (options.shadows / 100),
    grayscale: !!filter.grayscale,
    sepia: !!filter.sepia,
    invert: !!filter.invert,
    threshold: filter.threshold,
  };
  const { gamma, threshold, ...others } = look;
  const isPlain = gamma === 1 && threshold == null && !Object.values(others).some(Boolean);
  return isPlain ? null : look;
}

/** Light, colours and sharpness: everything that lies below the drawings. job: I.finalJob for the last use of a picture. */
async function adjust(picture, options, ctx, job = I.job) {
  let result = picture;
  const adjustment = adjustmentFor(options);
  if (adjustment) result = await job('ops.adjust', [result, adjustment], ctx);
  if (options.sharp) {
    const radius = Math.max(1, Math.round(Math.max(result.width, result.height) / 2400));
    result = await job('ops.sharpen', [result, options.sharp / 60, radius], ctx);
  }
  return result;
}

async function edit(file, options, ctx) {
  const { items = [], frame, frameColor, format } = options;
  if (!adjustmentFor(options) && !options.sharp && !frame && !items.length)
    throw new DC.UserError(
      'Nothing has been changed yet. Move a slider, choose a filter or add something.',
    );
  const paint = (pen, width, height) => I.paintObjects(pen, width, height, items);
  return I.change(file, ctx, { suffix: '-edited', save: { format } }, async picture => {
    const adjusted = await adjust(picture, options, ctx, I.finalJob);
    const drawn = items.length ? await I.drawOver(adjusted, paint, ctx) : adjusted;
    if (!frame) return drawn;
    const width = Math.max(1, Math.round((Math.min(drawn.width, drawn.height) * frame) / 100));
    return I.finalJob('ops.frameAround', [drawn, width, I.rgb(frameColor)], ctx);
  });
}

/* ---------- the editor ---------- */

const RED = '#e02020';
const KINDS = {
  text: {
    name: 'Text',
    icon: 'type',
    start: { x: 0.2, y: 0.4, w: 0.6, h: 0.16, text: 'Your text', color: '#ffffff', bold: true },
  },
  arrow: {
    name: 'Arrow',
    icon: 'move-up-right',
    start: { x: 0.3, y: 0.3, w: 0.3, h: 0.25, color: RED, thick: 1.2 },
  },
  rect: {
    name: 'Rectangle',
    icon: 'square',
    start: { x: 0.3, y: 0.3, w: 0.4, h: 0.3, color: RED, thick: 1 },
  },
  ellipse: {
    name: 'Circle',
    icon: 'circle',
    start: { x: 0.3, y: 0.3, w: 0.4, h: 0.3, color: RED, thick: 1 },
  },
  line: {
    name: 'Line',
    icon: 'minus',
    start: { x: 0.25, y: 0.4, w: 0.5, h: 0.1, color: RED, thick: 1 },
  },
};

let lastField = 0;
function field(label, input, more = '') {
  input.id = 'im-field-' + ++lastField;
  const name = el('label', { class: 'lb', for: input.id }, label);
  return el('div', { class: 'f ' + more }, name, input);
}

const tick = (label, checked, onchange) =>
  el(
    'label',
    { class: 'ck' },
    el('input', { type: 'checkbox', checked, onchange: event => onchange(event.target.checked) }),
    el('span', {}, label),
  );

/** The next of the four directions in which a line can go through its box. */
function turn(item) {
  if (item.dir === 'up') item.isReversed = !item.isReversed;
  item.dir = item.dir === 'up' ? null : 'up';
}

/** The fields for the properties of an object. change(properties) sets some of them. */
function fieldsFor(item, change, remove) {
  const color = field(
    'Colour',
    el('input', {
      type: 'color',
      value: item.color,
      oninput: event => change({ color: event.target.value }),
    }),
  );
  const removal = I.button('Remove', 'trash-2', remove);
  if (item.type === 'text') {
    const oninput = event => change({ text: event.target.value });
    const text = el('textarea', { rows: '2', dir: 'auto', oninput }, item.text);
    return [
      field('Text', text, 'wide'),
      color,
      tick('Bold', item.bold, bold => change({ bold })),
      tick('Dark strip behind', !!item.back, isOn => change({ back: isOn ? '#000000' : null })),
      removal,
    ];
  }
  const thickness = el('input', {
    type: 'range',
    min: '0.2',
    max: '6',
    step: '0.2',
    value: String(item.thick),
    oninput: event => change({ thick: Number(event.target.value) }),
  });
  const isShape = ['rect', 'ellipse'].includes(item.type);
  const special = isShape
    ? tick('Filled', !!item.fill, fill => change({ fill }))
    : I.button('Turn', 'rotate-cw', () => {
        turn(item);
        change({});
      });
  return [color, field('Thickness', thickness), special, removal];
}

async function view(host, files, api) {
  const panel = el('div', { class: 'im-props', hidden: true });
  const showPanel = item => {
    panel.hidden = !item;
    if (!item) {
      panel.replaceChildren();
      return;
    }
    const change = properties => {
      Object.assign(item, properties);
      editor.paint();
      api.changed();
    };
    const remove = () => {
      editor.stage.remove(item);
      showPanel(null);
    };
    panel.replaceChildren(...fieldsFor(item, change, remove));
  };
  const add = type => {
    if (!editor.picture) return;
    const { start } = KINDS[type];
    const step = (editor.list.length % 6) * 0.03; // so that a new object does not cover the last one
    const x = Math.min(1 - start.w, start.x + step);
    const y = Math.min(1 - start.h, start.y + step);
    const item = editor.stage.add({ type, cls: 'im-free', ...start, x, y });
    showPanel(item);
    if (type !== 'text') return;
    const text = panel.querySelector('textarea');
    text.focus();
    text.select();
  };
  const buttons = Object.entries(KINDS).map(([type, kind]) =>
    I.button(kind.name, kind.icon, () => add(type)),
  );
  /** The frame grows outwards, so it is shown around the picture and not on it. */
  const showFrame = canvas => {
    const { frame, frameColor } = api.opts;
    const { width, height } = editor.stage.frame.getBoundingClientRect();
    const thickness = Math.max(1, (Math.min(width, height) * frame) / 100).toFixed(1);
    canvas.style.outline = frame ? `${thickness}px solid ${frameColor}` : '';
  };

  host.append(
    el('div', { class: 'im-bar', role: 'group', 'aria-label': 'Add to the picture' }, buttons),
  );
  const editor = new I.BoxEditor(host, files, api, {
    stage: {
      draw: false,
      label: ({ type, text }) => KINDS[type].name + (text ? ' ' + text : ''),
      onselect: showPanel,
      minPx: 6,
    },
    async base({ canvas, pixels }) {
      const adjusted = await adjust(pixels, api.opts);
      return adjusted === pixels ? canvas : I.toCanvas(adjusted);
    },
    paint(pen, picture, list) {
      I.paintObjects(pen, pen.canvas.width, pen.canvas.height, list);
      showFrame(pen.canvas);
    },
    caption(list, { width, height }) {
      const objects = list.length ? `. ${DC.plural(list.length, 'object')} added.` : '';
      return I.dimensions(width, height) + objects;
    },
    onchange(list) {
      if (!list.includes(editor.stage.sel)) showPanel(null);
    },
  });
  host.append(panel);
  await editor.ready();
  return {
    async data() {
      await editor.ready();
      const properties = ({ cls, file, ...item }) => item;
      return { items: editor.all().map(properties) };
    },
    destroy: () => editor.destroy(),
  };
}

/* ---------- the tool ---------- */

const slider = (id, label, more = {}) => ({
  id,
  type: 'range',
  label,
  def: 0,
  min: -100,
  max: 100,
  ...more,
});

DC.tool({
  id: 'photo-editor',
  name: 'Photo editor',
  icon: 'sliders-horizontal',
  desc: 'Light, colour, filters, text, shapes, arrows and a frame',
  keywords:
    'add brightness contrast saturation filter black white sepia sharpen text arrow rectangle circle border annotate draw adjust',
  accept: ['image'],
  max: 1,
  action: 'Create picture',
  options: [
    {
      id: 'filter',
      type: 'select',
      label: 'Filter',
      def: 'none',
      choices: [
        ['none', 'None'],
        ['gray', 'Greyscale'],
        ['bw', 'Black and white (scans)'],
        ['sepia', 'Sepia'],
        ['vivid', 'Vivid'],
        ['warm', 'Warm'],
        ['cool', 'Cool'],
        ['fade', 'Faded'],
        ['invert', 'Inverted'],
      ],
    },
    slider('brightness', 'Brightness'),
    slider('contrast', 'Contrast'),
    slider('saturation', 'Colour'),
    slider('shadows', 'Lift dark areas', { more: true }),
    slider('temperature', 'Warmth', { more: true }),
    slider('sharp', 'Sharpness', { min: 0, more: true }),
    slider('frame', 'Frame', { min: 0, max: 20, step: 0.5, unit: '%', more: true }),
    {
      id: 'frameColor',
      type: 'color',
      label: 'Frame colour',
      def: '#ffffff',
      more: true,
      show: options => options.frame > 0,
    },
    { ...I.FORMAT, more: true },
  ],
  view,
  // items: what the editor has put on the picture, see I.paintObjects.
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) => edit(file, options, fileCtx)),
});
