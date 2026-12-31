// Black and grey text must stay without colour. Some browsers smooth small text with coloured edges (made for
// screens), which must not end up in a picture that people save, print or read with OCR.
//   node tests/image/black-text.mjs <browser> <app.html> "" "" [part of a name]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { png } from '../lib/samples.mjs';

const WHITE = [...png(600, 400, () => [255, 255, 255])];
const GREY = '#707070';

/** An object of the photo editor with small text in it. */
const writing = more => ({
  type: 'text',
  text: 'Reference 1234567890, office copy',
  ...{ x: 0.1, y: 0.4, w: 0.8, h: 0.06, color: '#000000', bold: false },
  ...more,
});
const mark = more => ({ text: 'OFFICE COPY 2026', color: '#000000', opacity: 100, ...more });

const CASES = {
  'watermark, once': ['watermark-image', mark({ look: 'single', size: 30 })],
  'watermark, grey and repeated': [
    'watermark-image',
    mark({ look: 'tile', size: 20, color: GREY, opacity: 60 }),
  ],
  'watermark, two diagonal lines': ['watermark-image', mark({ look: 'lines' })],
  'photo editor, text': ['photo-editor', { items: [writing()] }],
  'photo editor, text on a dark strip': [
    'photo-editor',
    { items: [writing({ color: '#ffffff', back: '#000000' })] },
  ],
  'meme, text on the picture': ['meme-maker', { style: 'on', top: 'on time' }],
  'meme, text above the picture': [
    'meme-maker',
    { style: 'above', top: 'a longer caption that needs more than one line to fit over it' },
  ],
  'ID card, watermark, JPG': [
    'id-card-merge',
    { mark: true, format: 'jpeg', pattern: 'tile', size: 6, color: '#000000', opacity: 100 },
  ],
  'ID card, watermark, PDF': [
    'id-card-merge',
    { mark: true, format: 'pdf', pattern: 'tile', size: 6, color: GREY, opacity: 100 },
  ],
};

/** Runs in the page: the share of tinted pixels among those with ink, for each result of a tool or for a canvas. */
async function tintedShares({ tool, options, bytes }) {
  const share = canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let ink = 0;
    let tinted = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [red, green, blue] = data.subarray(i, i + 3);
      const darkest = Math.min(red, green, blue);
      if (darkest > 200) continue;
      ink++;
      if (Math.max(red, green, blue) - darkest > 16) tinted++;
    }
    if (ink < 100) throw new Error('no text in the picture');
    return tinted / ink;
  };
  const canvasOf = async blob => {
    if (blob.type === 'application/pdf') {
      const document = await DC.pdf.view(new Uint8Array(await blob.arrayBuffer()));
      const canvas = await DC.pdf.canvas(document, 0, { dpi: 200 });
      DC.pdf.close(document);
      return canvas;
    }
    const picture = await createImageBitmap(blob);
    const canvas = DC.el('canvas', { width: picture.width, height: picture.height });
    canvas.getContext('2d').drawImage(picture, 0, 0);
    return canvas;
  };
  if (!tool) {
    const canvas = DC.el('canvas', { width: 600, height: 60 });
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, 600, 60);
    pen.fillStyle = 'rgb(140, 60, 60)'; // what a coloured edge looks like
    pen.font = '20px sans-serif';
    pen.fillText('Reference 1234567890, office copy', 10, 40);
    return [share(canvas)];
  }
  const file = new File([Uint8Array.from(bytes)], 'white.png');
  const files = tool === 'id-card-merge' ? [file, file] : [file];
  const shares = [];
  for (const { blob } of await DC.run(tool, files, options))
    shares.push(share(await canvasOf(blob)));
  return shares;
}

suite(check => {
  check('this test sees text with a tint', async ({ page }) => {
    const [tinted] = await page.evaluate(tintedShares, {});
    assert.ok(tinted > 0.5, 'only ' + tinted);
  });

  for (const [name, [tool, options]] of Object.entries(CASES))
    check(name, async ({ page }) => {
      const shares = await page.evaluate(tintedShares, { tool, options, bytes: WHITE });
      assert.ok(shares.length > 0);
      for (const share of shares)
        assert.ok(share < 0.01, Math.round(share * 100) + '% of the text is tinted');
    });
});
