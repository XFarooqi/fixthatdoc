'use strict';
// The editor for cutting out a part: one box per picture, with fields for exact pixels.
const DC = window.DC;
const { el, clamp } = DC;
const I = (DC.img ||= {});

const NAMES = ['Left', 'Top', 'Width', 'Height'];
const HEIGHT = NAMES.indexOf('Height');

/** The numbers in the fields: left, top, width and height in pixels. */
const numbersOf = ({ x, y, w, h }, { width, height }) =>
  [x * width, y * height, w * width, h * height].map(Math.round);

/**
 * The box for the numbers in the fields. It stays inside the picture. When it has to keep a shape (width / height), the
 * field that was changed decides about its size.
 */
function boxFor([left, top, wide, high], changed, shape, { width, height }) {
  let w = clamp(wide / width, 1 / width, 1);
  let h = clamp(high / height, 1 / height, 1);
  if (shape) {
    if (changed === HEIGHT) w = (h * height * shape) / width;
    else h = (w * width) / shape / height;
    const fitting = Math.min(1, 1 / w, 1 / h);
    w *= fitting;
    h *= fitting;
  }
  return { x: clamp(left / width, 0, 1 - w), y: clamp(top / height, 0, 1 - h), w, h };
}

/**
 * key and shape are explained at I.BoxEditor. text(box, picture) describes the box. start: how much of the picture the
 * first box covers, when it has a shape and when it has none.
 */
I.cropEditor = async (host, files, api, { key, shape, text, start }) => {
  const inputs = NAMES.map((_, field) =>
    el('input', {
      type: 'number',
      min: '0',
      inputMode: 'numeric',
      onchange: () => followField(field),
    }),
  );
  const showNumbers = ([box], picture) => {
    const numbers = numbersOf(box, picture);
    for (const [field, input] of inputs.entries())
      if (document.activeElement !== input) input.value = numbers[field];
  };
  const editor = new I.BoxEditor(host, files, api, {
    stage: { max: 1, draw: false, label: () => 'Part to keep' },
    key,
    shape,
    init(picture) {
      const { width, height } = picture;
      const wanted = shape(picture);
      const scale = wanted ? start.withShape : start.free;
      return [{ ...DC.Stage.fit(width, height, wanted || width / height, scale), cls: 'crop' }];
    },
    caption: ([box], picture) => text(box, picture),
    onchange: showNumbers,
    onpicture: showNumbers,
  });

  async function followField(field) {
    const number = Math.max(0, Number(inputs[field].value) || 0);
    await editor.ready();
    const { picture, stage } = editor;
    if (!picture) return;
    const [box] = editor.list;
    const numbers = numbersOf(box, picture);
    numbers[field] = number;
    Object.assign(box, boxFor(numbers, field, shape(picture), picture));
    stage.place(box);
    stage.changed();
    for (const input of inputs) input.blur();
    showNumbers([box], picture);
  }

  const fields = NAMES.map((name, field) => el('label', {}, name + ' (px)', inputs[field]));
  const summary = el('summary', {}, 'Set the frame in numbers');
  host.append(
    el('details', { class: 'im-exact' }, summary, el('div', { class: 'im-num' }, fields)),
  );
  await editor.ready();
  return {
    data: async () => ({ rects: await editor.rects() }),
    destroy: () => editor.destroy(),
  };
};
