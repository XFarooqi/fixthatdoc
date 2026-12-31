// Files that programs write rarely, but that people do have. The files are made by samples/unusual.py.
const cases = [];
export default cases;

const add = (name, tool, file, options, expected) =>
  cases.push({ name, tool, files: [file], options, ...expected });

/* TIFF files. Every kind is either read with the right colours or refused with the reason. */
for (const kind of ['cmyk', 'cmyk16', 'cmyk_lzw'])
  add('tiff ' + kind, 'convert-image', kind + '.tif', { to: 'png' }, { notes: [/CMYK/] });
for (const kind of [
  'ycbcr',
  'planes',
  'planes_in_strips',
  'grey4',
  'grey4_inverted',
  'grey_alpha',
  'fourth_channel_unused',
  'premultiplied',
  'preview_first',
])
  add('tiff ' + kind, 'convert-image', kind + '.tif', { to: 'png' });
for (const [kind, reason] of [
  ['lab', /with LAB colours, which this app cannot read/],
  ['lzma', /with LZMA compression, which this app cannot read/],
  ['zstd', /with Zstandard compression, which this app cannot read/],
  ['float', /with 32-bit colours, which this app cannot read/],
  ['ycbcr_small_colors', /colours of reduced resolution, which this app cannot read/],
])
  add('tiff ' + kind, 'convert-image', kind + '.tif', { to: 'png' }, { error: reason });
/* The page names itself as the next page. */
add('tiff endless', 'convert-image', 'endless.tif', { to: 'png' }, { notes: [/is incomplete/] });

/* Print resolution that stands in the EXIF block only. */
for (const file of ['dpi_in_exif', 'dpcm_in_exif']) {
  add(file + ' after resizing', 'resize-image', file + '.jpg', { w: 160 });
  add(file + ' after removing details', 'strip-metadata', file + '.jpg', {});
  add(file + ' in a PDF', 'image-to-pdf', file + '.jpg', {});
}
add('size of an SVG in a PDF', 'image-to-pdf', 'drawing.svg', {});
add('size of a tall SVG in a PDF', 'image-to-pdf', 'tall.svg', {});
add('page for a single pixel', 'image-to-pdf', 'one_pixel.png', {});

/* Files that were cut off or damaged: the user is told, whether there is a result or not. */
const isIncomplete = { notes: [/is incomplete/], mayRefuse: /damaged or incomplete/ };
for (const ending of ['png', 'webp', 'gif', 'bmp', 'tif'])
  add('half a file, ' + ending, 'convert-image', 'half.' + ending, { to: 'jpeg' }, isIncomplete);
add('half a file, type unchanged', 'convert-image', 'half.png', { to: 'png' }, isIncomplete);
add('half a file without details', 'strip-metadata', 'half.png', {}, isIncomplete);
add('half a file, smaller', 'compress-image', 'half.png', { mode: 'lossless' }, isIncomplete);
add('half a file, print size', 'resize-image', 'half.png', { mode: 'dpi' }, isIncomplete);
add('half a JPG in a PDF', 'image-to-pdf', 'cut.jpg', {}, { notes: [/is incomplete/] });
add(
  'damage in the middle',
  'convert-image',
  'overwritten.png',
  { to: 'jpeg' },
  {
    notes: [/is damaged, so part of the picture may be missing/],
    mayRefuse: /damaged or incomplete/,
  },
);
for (const to of ['png', 'jpeg'])
  add(
    'only the start, to ' + to,
    'convert-image',
    'only_start.png',
    { to },
    {
      error: /could not be read. The file may be damaged or incomplete/,
    },
  );

/* Names that do not fit the content. */
add('PNG named jpg', 'convert-image', 'png_inside.jpg', { to: 'png' });
add('JPG named jfif', 'convert-image', 'from_a_browser.jfif', { to: 'jpeg' });
add('good name', 'convert-image', 'plain.jpg', { to: 'jpeg' });

/* PNG files that ask to be turned. */
for (const orientation of [2, 3, 4, 5, 6, 7, 8])
  add('turned ' + orientation, 'convert-image', `turned${orientation}.png`, { to: 'bmp' });
const corner = { x: 0, y: 0, w: 0.25, h: 0.25 };
add('turned, corner cut out', 'crop-image', 'turned6.png', { rect: corner });
add('turned, without details', 'strip-metadata', 'turned6.png', {});
add('turned, smaller file', 'compress-image', 'turned6.png', { mode: 'lossless' });
add('turned, in a PDF', 'image-to-pdf', 'turned6.png', {});
