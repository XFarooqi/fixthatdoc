'use strict';
// Collage: several pictures on one, in a grid, in rows, below each other or side by side.
const DC = window.DC;
const I = (DC.img ||= {});

const NARROWEST_CELL = 8; // pixels
const HIGHEST_ROW = 1.4; // of the width of the result
const MOST_PIXELS = 1.2e8; // of the result
const CLEARLY_SMALLER = 0.8;
const PREVIEW_WIDTH = 1400;
const PREVIEW_PIXELS = 2000; // on a side, for the copies of all pictures together
const PREVIEW_DELAY = 150; // milliseconds

/* ---------- layouts ---------- */

const shapeOf = ({ width, height }) => width / height;
const sum = numbers => numbers.reduce((total, number) => total + number, 0);
const atLeastOne = side => Math.max(1, Math.round(side));

/** From here to there in whole pixels, so that no gap opens between two cells. */
const span = (start, length) => atLeastOne(Math.round(start + length) - Math.round(start));

function refuseNarrow(width) {
  if (width < NARROWEST_CELL)
    throw new DC.UserError(
      'These pictures do not fit side by side at this width. Choose fewer columns or a wider result.',
    );
}

/** Which pictures stand in which row, as lists of numbers. All rows become about equally wide. */
function dividedIntoRows(shapes, columns) {
  const inOneRow = columns || Math.max(1, Math.round(Math.sqrt(shapes.length * 1.2)));
  const target = sum(shapes) / Math.ceil(shapes.length / inOneRow);
  const rows = [];
  let row = [];
  let wide = 0;
  for (const [index, shape] of shapes.entries()) {
    if (row.length && (wide + shape / 2 > target || row.length >= inOneRow + 2)) {
      rows.push(row);
      row = [];
      wide = 0;
    }
    row.push(index);
    wide += shape;
  }
  return [...rows, row];
}

/**
 * Each layout gets the sizes of the pictures, the options, and in pixels: width, margin, gap. It gives the height of the
 * result and a cell { x, y, w, h } for each picture.
 */
const LAYOUTS = {
  /** Whole pictures in rows. All pictures of a row are equally high, and every row fills the width. */
  rows(sizes, { cols }, { width, margin, gap }) {
    const shapes = sizes.map(shapeOf);
    const cells = [];
    let y = margin;
    for (const row of dividedIntoRows(shapes, cols)) {
      const room = width - 2 * margin - gap * (row.length - 1);
      refuseNarrow(room / row.length);
      const wide = sum(row.map(index => shapes[index]));
      const height = Math.min(room / wide, width * HIGHEST_ROW);
      const h = atLeastOne(height);
      let x = margin + Math.max(0, (room - height * wide) / 2);
      for (const index of row) {
        const length = height * shapes[index];
        cells[index] = { x: Math.round(x), y, w: span(x, length), h };
        x += length + gap;
      }
      y += h + gap;
    }
    return { height: y - gap + margin, cells };
  },

  column(sizes, options, { width, margin, gap }) {
    const wide = width - 2 * margin;
    refuseNarrow(wide);
    let y = margin;
    const cells = sizes.map(size => {
      const h = atLeastOne((wide * size.height) / size.width);
      const cell = { x: margin, y, w: Math.round(wide), h };
      y += cell.h + gap;
      return cell;
    });
    return { height: y - gap + margin, cells };
  },

  row(sizes, options, { width, margin, gap }) {
    const room = width - 2 * margin - gap * (sizes.length - 1);
    refuseNarrow(room / sizes.length);
    const height = room / sum(sizes.map(shapeOf));
    let x = margin;
    const cells = sizes.map(size => {
      const length = (height * size.width) / size.height;
      const cell = { x: Math.round(x), y: margin, w: span(x, length), h: atLeastOne(height) };
      x += length + gap;
      return cell;
    });
    return { height: atLeastOne(height) + 2 * margin, cells };
  },

  /** Equal cells. The pictures of the last row stand in the middle when it is not full. */
  grid(sizes, { cols, cell: shapeOfCell }, { width, margin, gap }) {
    const count = sizes.length;
    const columns = Math.min(count, cols || Math.ceil(Math.sqrt(count)));
    const wide = (width - 2 * margin - gap * (columns - 1)) / columns;
    refuseNarrow(wide);
    const [across, down] = shapeOfCell.split(':').map(Number);
    const high = (wide * down) / across;
    const rows = Math.ceil(count / columns);
    const indent = ((columns * rows - count) * (wide + gap)) / 2;
    const cells = sizes.map((_, index) => {
      const row = Math.floor(index / columns);
      const start = row === rows - 1 ? margin + indent : margin;
      const x = start + (index % columns) * (wide + gap);
      const y = margin + row * (high + gap);
      return { x: Math.round(x), y: Math.round(y), w: span(x, wide), h: span(y, high) };
    });
    return { height: Math.round(2 * margin + rows * high + (rows - 1) * gap), cells };
  },
};

/** sizes: { width, height } of the pictures. -> { width, height, cells } in pixels of the result. */
function layOut(sizes, options) {
  const width = Math.round(options.width);
  const [margin, gap] = [options.margin, options.gap].map(part => Math.round((width * part) / 100));
  return { width, ...LAYOUTS[options.layout](sizes, options, { width, margin, gap }) };
}

/** Only the grid has cells of another shape than the pictures. */
const framing = ({ layout, fit }) => (layout === 'grid' ? fit : 'stretch');

/* ---------- running ---------- */

/** An even background for the whole result. */
function blankPicture({ width, height }, [red, green, blue]) {
  const data = new Uint8ClampedArray(width * height * 4);
  new Uint32Array(data.buffer).fill(((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0);
  return { data, width, height };
}

function noteEnlarged(files, sizes, cells, ctx) {
  const isEnlarged = ({ kind }, index) => {
    const { width, height } = sizes[index];
    const { w, h } = cells[index];
    const isSmaller = width < w * CLEARLY_SMALLER && height < h * CLEARLY_SMALLER;
    return kind !== 'svg' && isSmaller;
  };
  const count = files.filter(isEnlarged).length;
  if (count)
    ctx.note(
      `${DC.plural(count, 'picture')} ${count === 1 ? 'is' : 'are'} smaller than the place in the collage ` +
        'and had to be enlarged. A smaller width gives a sharper result.',
    );
}

async function makeCollage(files, options, ctx) {
  const sizes = [];
  for (const file of files) {
    sizes.push(await I.size(file));
    await ctx.tick();
  }
  const { cells, ...size } = layOut(sizes, options);
  const { width, height } = size;
  if (width * height > MOST_PIXELS)
    throw new DC.UserError(
      `The collage would be ${width} x ${height} pixels, which is too large. Choose a smaller width.`,
    );
  const collage = blankPicture(size, I.rgb(options.bg));
  const { ops } = await I.engine();
  const frame = { mode: framing(options), bg: I.rgba(options.bg) };
  const place = async (file, index, fileCtx) => {
    const { x, y, w, h } = cells[index];
    const open = await I.drawnFor(file, { width: w, height: h }, framing(options));
    const { pics } = await I.open(file, fileCtx, open);
    ops.composite(collage, await I.finalJob('ops.frame', [pics[0], w, h, frame], fileCtx), x, y);
    return [];
  };
  await I.each(files, ctx, place, { skipBad: false });
  noteEnlarged(files, sizes, cells, ctx);
  ctx.progress(1, 'Saving');
  const { format } = options;
  const bytes = await I.encodePictures([collage], format, { quality: 92, dpi: 300 }, ctx);
  return [
    {
      name: 'collage.' + DC.ext(format),
      blob: DC.blob(bytes, format),
      note: `${width} x ${height} pixels`,
    },
  ];
}

/* ---------- the preview ---------- */

function drawPreview(copies, options) {
  const width = DC.clamp(options.width || PREVIEW_WIDTH, 200, PREVIEW_WIDTH);
  const { cells, ...size } = layOut(copies, { ...options, width });
  const canvas = I.canvas(size.width, size.height);
  const pen = canvas.getContext('2d');
  pen.fillStyle = options.bg;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  for (const [index, { x, y, w, h }] of cells.entries()) {
    const { canvas: picture } = copies[index];
    pen.save();
    pen.translate(x, y);
    pen.beginPath();
    pen.rect(0, 0, w, h);
    pen.clip();
    pen.drawImage(picture, ...I.placeIn({ width: w, height: h }, picture, framing(options)));
    pen.restore();
  }
  return canvas;
}

function view(host, files, api) {
  // The more pictures, the smaller each one is on the screen. All copies together stay at about 16 MB.
  const side = Math.round(PREVIEW_PIXELS / Math.sqrt(files.length));
  const loadCopies = async () => {
    const copies = [];
    for (const file of files) if (api.alive()) copies.push(await I.shrink(file, side));
    return copies;
  };
  const loading = loadCopies();
  loading.catch(() => {}); // the preview says it
  const draw = async () => {
    const copies = await loading;
    const canvas = drawPreview(copies, api.opts);
    const { width, height } = layOut(copies, api.opts);
    const size = I.dimensions(width, height);
    const text = `${DC.plural(files.length, 'picture')}, ${size}. Change the order in the list above.`;
    return { canvas, text };
  };
  return I.livePreview(host, [files[0]], api, draw, { delay: PREVIEW_DELAY });
}

/* ---------- the tool ---------- */

DC.tool({
  id: 'collage',
  name: 'Collage',
  icon: 'layout-grid',
  desc: 'Several pictures on one, as a grid, rows, one column or one line',
  keywords: 'combine merge join photos grid side by side stitch together',
  accept: ['image'],
  min: 2,
  max: 60,
  order: true,
  action: 'Create collage',
  options: [
    {
      id: 'layout',
      type: 'select',
      label: 'Layout',
      def: 'grid',
      choices: [
        ['grid', 'Grid of equal cells'],
        ['rows', 'Rows, nothing cut off'],
        ['column', 'One column'],
        ['row', 'One line, side by side'],
      ],
    },
    {
      id: 'cols',
      type: 'number',
      label: 'Columns',
      def: null,
      min: 1,
      max: 12,
      step: 1,
      optional: true,
      show: options => ['grid', 'rows'].includes(options.layout),
      help: 'Leave empty to choose automatically.',
    },
    {
      id: 'cell',
      type: 'select',
      label: 'Cell shape',
      def: '1:1',
      choices: [
        ['1:1', 'Square'],
        ['4:3', '4:3'],
        ['3:4', '3:4'],
        ['16:9', '16:9'],
        ['9:16', '9:16'],
      ],
      show: options => options.layout === 'grid',
    },
    {
      id: 'fit',
      type: 'seg',
      label: 'Pictures in cells',
      def: 'cover',
      choices: [
        ['cover', 'Fill the cell'],
        ['pad', 'Show all of it'],
      ],
      show: options => options.layout === 'grid',
    },
    {
      id: 'gap',
      type: 'range',
      label: 'Space between',
      more: true,
      def: 1.5,
      min: 0,
      max: 10,
      step: 0.5,
      unit: '%',
    },
    {
      id: 'margin',
      type: 'range',
      label: 'Outer margin',
      more: true,
      def: 1.5,
      min: 0,
      max: 10,
      step: 0.5,
      unit: '%',
    },
    { id: 'bg', type: 'color', label: 'Background', def: '#ffffff', more: true },
    {
      id: 'width',
      type: 'number',
      label: 'Width of the result in pixels',
      more: true,
      def: 2400,
      min: 200,
      max: 12000,
      step: 1,
    },
    {
      id: 'format',
      type: 'seg',
      label: 'Save as',
      def: 'jpeg',
      choices: [
        ['jpeg', 'JPG'],
        ['png', 'PNG'],
        ['webp', 'WebP'],
      ],
    },
  ],
  view,
  run: makeCollage,
});
