// Watermark, photo editor, meme maker, hidden areas and removed backgrounds.
const cases = [];
export default cases;

const adder = tool => (name, files, options, expected) =>
  cases.push({ name, tool, files: [files].flat(), options, ...expected });
const mark = adder('watermark-image');
const edit = adder('photo-editor');
const meme = adder('meme-maker');
const hide = adder('blur-image');
const cutOut = adder('remove-background');

const BOX = { x: 0.25, y: 0.2, w: 0.5, h: 0.4 };
const ONCE = { look: 'single', opacity: 100 };

mark('two diagonal lines', 'photo.jpg', {});
mark('repeated', 'small.png', { look: 'tile', text: 'SAMPLE', angle: -30, size: 20 });
mark('in a corner', 'small.png', { ...ONCE, text: 'COPY', size: 30 });
mark('in the middle', 'small.png', { ...ONCE, text: 'صرف بینک کے لیے', pos: 'center', size: 60 });
mark('where it was dragged', 'small.png', {
  ...ONCE,
  text: 'COPY',
  rect: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
});
mark(
  'logo in a corner',
  'small.png',
  { ...ONCE, kind: 'image', size: 40, logo: { $file: 0 } },
  { extraFiles: ['logo.png'] },
);
mark('no logo', 'small.png', { kind: 'image' }, { error: /logo/ });
mark('no text', 'small.png', { text: ' ' }, { error: /Enter the watermark/ });
mark('marked photo with a place', 'gps.jpg', {}, { notes: [/GPS/] });
mark('photo with 48 megapixels', 'megapixels48.jpg', {});
mark('marked GIF', 'ball.gif', { look: 'single' });

edit('brighter', 'small.png', { brightness: 40 });
edit('greyscale', 'small.png', { filter: 'gray' });
edit('shapes and text', 'small.png', {
  items: [
    { type: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, color: '#ff0000', fill: true },
    { type: 'ellipse', x: 0.4, y: 0.1, w: 0.2, h: 0.3, color: '#00ff00', thick: 2 },
    { type: 'line', x: 0.1, y: 0.6, w: 0.3, h: 0.2, dir: 'up', color: '#ff00ff', thick: 2 },
    { type: 'arrow', x: 0.6, y: 0.5, w: 0.3, h: 0.2, color: '#0000ff', thick: 2 },
    { type: 'text', x: 0.1, y: 0.82, w: 0.8, h: 0.15, text: 'Hello مرحبا', color: '#ffff00' },
  ],
});
edit('frame', 'small.png', { frame: 10, frameColor: '#123456' });
edit('nothing to edit', 'small.png', {}, { error: /Nothing has been changed/ });

meme('captions on the picture', 'photo.jpg', { top: 'When it works', bottom: 'the first time' });
meme('caption above the picture', 'small.png', {
  style: 'above',
  top: 'A longer caption that needs more than one line to fit over the picture',
});
meme('caption on a GIF', 'ball.gif', { top: 'moving' });
meme('no caption', 'small.png', { top: '', bottom: '' }, { error: /Write a caption/ });

hide('covered', 'small.png', { rects: [{ file: 0, ...BOX }] });
hide('large squares', 'small.png', { how: 'pixel', rects: [{ file: 0, ...BOX }] });
hide('blurred', 'small.png', { how: 'blur', rects: [{ file: 0, ...BOX }] });
hide('hidden preview', 'gps.jpg', { rects: [{ x: 0, y: 0, w: 1, h: 1 }] }, { notes: [/GPS/] });
hide(
  'only one of two files has a box',
  ['small.png', 'photo.jpg'],
  { rects: [{ file: 1, ...BOX }] },
  { notes: [/has no box/] },
);
hide('no box', 'small.png', {}, { error: /Draw a box/ });

cutOut('portrait without its wall', 'portrait.jpg', {}, { notes: [/plain backgrounds only/] });
cutOut('portrait before white', 'portrait.jpg', { out: 'color' });
cutOut('no plain background', 'photo.jpg', { tolerance: 3 }, { error: /no plain background/ });
