'use strict';
// Watermark image: a text or a logo on pictures. The preview and the result are drawn by the same code.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const MEASURED_AT = 100; // the font size at which texts are measured
const LINE_HEIGHT = 1.18; // of the font size
const EDGE = 0.03; // distance from the edge of the picture, of its shorter side
const LARGEST_LOGO = 2400; // pixels

const radians = degrees => (degrees * Math.PI) / 180;

/* ---------- what the mark is ---------- */

let measuringPen = null;

/** Every kind of mark has a size, and draw(pen, width) paints it around 0,0 as wide as wanted. */
function textMark({ text, look, color }) {
  if (!text.trim()) throw new DC.UserError('Enter the watermark text.');
  measuringPen ||= I.canvas(4, 4).getContext('2d');
  const font = size => `${look === 'lines' ? 'normal' : 'bold'} ${size}px ${I.FONT}`;
  const lines = text.split('\n');
  measuringPen.font = font(MEASURED_AT);
  const width = Math.max(1, ...lines.map(line => measuringPen.measureText(line).width));
  return {
    width,
    height: lines.length * LINE_HEIGHT * MEASURED_AT,
    draw(pen, wanted) {
      const size = (wanted / width) * MEASURED_AT;
      pen.font = font(size);
      pen.fillStyle = color;
      I.alignToMiddle(pen);
      for (const [index, line] of lines.entries())
        I.writeLine(pen, line, 0, (index - (lines.length - 1) / 2) * LINE_HEIGHT * size);
    },
  };
}

const logoMark = logo => ({
  width: logo.width,
  height: logo.height,
  draw(pen, width) {
    const height = (width * logo.height) / logo.width;
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(logo, -width / 2, -height / 2, width, height);
  },
});

function markFor(options, logo) {
  if (options.kind !== 'image') return textMark(options);
  if (!logo) throw new DC.UserError('Choose a logo picture first.');
  return logoMark(logo);
}

/** A logo as a canvas. Public, because the tests let it take a while. */
I.logo = async source => (await I.decode(source, { max: LARGEST_LOGO })).canvas;

/* ---------- where it goes ---------- */

/** The upright rectangle around something that is turned: [width, height]. */
function boundsOf(width, height, degrees) {
  const cos = Math.abs(Math.cos(radians(degrees)));
  const sin = Math.abs(Math.sin(radians(degrees)));
  return [width * cos + height * sin, width * sin + height * cos];
}

/** The box around a single mark, as fractions of the picture. */
function boxOf(mark, { size, angle, pos }, width, height) {
  const wide = (width * size) / 100;
  const [boxWidth, boxHeight] = boundsOf(wide, (mark.height * wide) / mark.width, angle);
  const edge = Math.min(width, height) * EDGE;
  const place = (start, end, room) => {
    if (pos.includes(start)) return edge;
    return pos.includes(end) ? room - edge : room / 2;
  };
  return {
    x: place('left', 'right', width - boxWidth) / width,
    y: place('top', 'bottom', height - boxHeight) / height,
    w: boxWidth / width,
    h: boxHeight / height,
  };
}

function drawAt(pen, mark, x, y, degrees, width) {
  pen.save();
  pen.translate(x, y);
  pen.rotate(radians(degrees));
  mark.draw(pen, width);
  pen.restore();
}

const LOOKS = {
  /** Twice along the diagonal, as banks and offices mark copies, and as large as fits without losing a letter. */
  lines(pen, mark, options, width, height) {
    const diagonal = Math.hypot(width, height);
    const tilt = (-Math.atan2(height, width) * 180) / Math.PI;
    const distance = height * 0.18; // from the middle of the picture
    const flatness = mark.height / mark.width;
    const wide = Math.min(
      diagonal * 0.85,
      (0.63 * height) / (height / diagonal + (flatness * width) / diagonal),
      (0.98 * width) / (width / diagonal + (flatness * height) / diagonal),
    );
    for (const y of [height / 2 - distance, height / 2 + distance])
      drawAt(pen, mark, width / 2, y, tilt, wide);
  },

  /** Rows that cover the whole picture. Every second one is moved, like bricks. */
  tile(pen, mark, { size, angle }, width, height) {
    const wide = (width * size) / 100;
    const high = (wide * mark.height) / mark.width;
    const [boxWidth, boxHeight] = boundsOf(wide, high, angle);
    const stepX = boxWidth + Math.max(wide * 0.25, 4);
    const gap = Math.max(high * 1.2, 4);
    const stepY = boxHeight + gap;
    // The first row begins above the picture. A flat picture could lie between two rows, so it gets one in its middle.
    const isFlat = height <= boxHeight + gap / 2;
    let row = 0;
    for (let y = isFlat ? height / 2 : -gap / 2; y - boxHeight / 2 < height; y += stepY) {
      const start = boxWidth / 2 - stepX * (row % 2 ? 0.75 : 0.25);
      for (let x = start; x - boxWidth / 2 < width; x += stepX)
        drawAt(pen, mark, x, y, angle, wide);
      row++;
    }
  },

  /** rect: the box that the user has moved, if any. */
  single(pen, mark, options, width, height) {
    const { x, y, w, h } = options.rect || boxOf(mark, options, width, height);
    const [widthOfOne] = boundsOf(1, mark.height / mark.width, options.angle);
    const middle = [(x + w / 2) * width, (y + h / 2) * height];
    drawAt(pen, mark, ...middle, options.angle, (w * width) / widthOfOne);
  },
};

function paint(pen, mark, options, width, height) {
  pen.globalAlpha = options.opacity / 100;
  LOOKS[options.look](pen, mark, options, width, height);
}

/* ---------- the editor ---------- */

const MOVES_THE_MARK = ['size', 'angle', 'pos', 'text', 'kind', 'look']; // options

/**
 * The buttons for the logo. kept: { logo, file, opening }, which lasts longer than this editor. opening is a promise that
 * fails when the file cannot be opened. onchange is called when there is another logo or none.
 */
function logoChooser(kept, onchange) {
  const name = el('span', { class: 'nm' }, kept.file?.name);
  const isOpened = async () => {
    try {
      await kept.opening;
    } catch {
      // The reason stands beside the button, and Start says it again.
    }
  };
  const open = async file => {
    try {
      const source = await DC.Src.from(file);
      if (!DC.IMAGES.includes(source.kind))
        throw new DC.UserError(`"${file.name}" is not a picture.`);
      Object.assign(kept, { logo: await I.logo(source), file: source });
      name.textContent = file.name;
    } catch (error) {
      Object.assign(kept, { logo: null, file: null });
      name.textContent = I.sentenceFor(error);
      throw error;
    } finally {
      onchange();
    }
  };
  const choose = file => {
    name.textContent = `Opening ${file.name}…`;
    kept.opening = isOpened().then(() => open(file)); // one after the other, so that the last one stays
    isOpened();
  };
  const input = el('input', {
    type: 'file',
    accept: DC.acceptAttr(['image']),
    hidden: true,
    'aria-label': 'Logo picture',
    onchange: () => {
      const [file] = input.files;
      input.value = ''; // so that the same file can be chosen again
      if (file) choose(file);
    },
  });
  const button = I.button('Choose logo picture', 'image', () => input.click());
  return { isOpened, bar: el('div', { class: 'im-bar' }, button, name, input) };
}

async function view(host, files, api) {
  const options = api.opts;
  // The logo, and the place the user dragged the mark to, for all pictures.
  const kept = (options.$mark ||= { logo: null, file: null, moved: null, opening: null });
  const isLogoMissing = () => options.kind === 'image' && !kept.logo;
  const chooser = logoChooser(kept, () => {
    if (api.alive()) editor.startAnew();
    api.changed();
  });
  await chooser.isOpened(); // it was chosen just before this editor took the place of another

  const reset = I.button('Back to the chosen position', 'undo-2', () => {
    kept.moved = null;
    editor.startAnew();
  });
  const showControls = () => {
    chooser.bar.hidden = options.kind !== 'image';
    reset.hidden = !kept.moved;
  };
  /** The mark that can be moved, as the only box on the picture. */
  const boxesFor = ({ width, height }) => {
    if (options.look !== 'single' || isLogoMissing()) return [];
    try {
      const box = kept.moved || boxOf(markFor(options, kept.logo), options, width, height);
      return [{ ...box, cls: 'im-free' }];
    } catch {
      return []; // no text yet: said below the picture
    }
  };

  host.append(chooser.bar);
  const editor = new I.BoxEditor(host, files, api, {
    stage: { max: 1, draw: false, label: () => 'Watermark' },
    init: boxesFor,
    shape(picture) {
      const [box] = boxesFor(picture);
      return box ? (box.w * picture.width) / (box.h * picture.height) : null;
    },
    onpicture: showControls,
    onchange([{ x, y, w, h }]) {
      kept.moved = { x, y, w, h };
      editor.forgetOthers();
      showControls();
    },
    caption() {
      if (isLogoMissing())
        return 'Choose a logo picture. A PNG with a transparent background looks best.';
      return options.look === 'single'
        ? 'Drag the mark to move it, or a corner to change its size.'
        : 'The mark becomes part of the picture and cannot be lifted off again.';
    },
    paint(pen, picture, [rect]) {
      if (isLogoMissing()) return;
      const { width, height } = pen.canvas;
      paint(pen, markFor(options, kept.logo), { ...options, rect }, width, height);
    },
  });
  host.append(el('div', { class: 'im-bar' }, reset));
  api.onOpts(id => {
    if (!MOVES_THE_MARK.includes(id)) return;
    if (id !== 'text') kept.moved = null;
    editor.startAnew();
  });
  showControls();
  await editor.ready();
  return {
    async data() {
      if (options.kind === 'image') await kept.opening;
      return { logo: kept.file, rect: (options.look === 'single' && kept.moved) || undefined };
    },
    destroy: () => editor.destroy(),
  };
}

/* ---------- the tool ---------- */

DC.tool({
  id: 'watermark-image',
  name: 'Watermark image',
  icon: 'stamp',
  desc: 'Put text or a logo on photos and scans, once, repeated or as two diagonal lines',
  keywords: 'add copyright copy banking stamp logo mark protect urdu arabic',
  accept: ['image'],
  action: 'Add watermark',
  options: [
    {
      id: 'kind',
      type: 'seg',
      label: 'Mark',
      def: 'text',
      choices: [
        ['text', 'Text'],
        ['image', 'Logo picture'],
      ],
    },
    {
      id: 'look',
      type: 'seg',
      label: 'Look',
      def: 'lines',
      choices: [
        ['lines', 'Two diagonal lines'],
        ['single', 'Once'],
        ['tile', 'Repeated'],
      ],
      help: 'Two diagonal lines are usual on copies for a bank.',
    },
    {
      id: 'text',
      type: 'textarea',
      rows: 2,
      label: 'Text',
      def: 'FOR BANKING USE ONLY',
      show: options => options.kind === 'text',
    },
    {
      id: 'color',
      type: 'color',
      label: 'Colour',
      def: '#ff0000',
      show: options => options.kind === 'text',
    },
    { id: 'opacity', type: 'range', label: 'Strength', def: 15, min: 3, max: 100, unit: '%' },
    {
      id: 'size',
      type: 'range',
      label: 'Width, part of the picture',
      def: 40,
      min: 3,
      max: 100,
      unit: '%',
      show: options => options.look !== 'lines',
    },
    {
      id: 'angle',
      type: 'range',
      label: 'Tilt',
      def: 0,
      min: -90,
      max: 90,
      unit: '°',
      more: true,
      show: options => options.look !== 'lines',
      help: 'Below zero tilts upwards.',
    },
    {
      id: 'pos',
      type: 'pos9',
      label: 'Position',
      def: 'bottom-right',
      show: options => options.look === 'single',
    },
    { ...I.FORMAT, more: true },
  ],
  view,
  // logo: a picture file. rect: the place of a single mark, when the user has moved it.
  async run(files, options, ctx) {
    const hasLogo = options.kind === 'image' && options.logo;
    const mark = markFor(options, hasLogo ? await I.logo(options.logo) : null);
    const settings = { suffix: '-watermarked', save: { format: options.format } };
    const draw = (pen, width, height) => paint(pen, mark, options, width, height);
    return I.each(files, ctx, (file, _, fileCtx) =>
      I.change(file, fileCtx, settings, picture => I.drawOver(picture, draw, fileCtx)),
    );
  },
});
