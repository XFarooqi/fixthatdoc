// Black text must stay black. Some browsers smooth small text with coloured edges (made for screens),
// which must not end up in a picture that people save, print or read with OCR.
//   node tests/pdf/black-text.mjs [chromium|firefox|webkit] [page.html]
import assert from 'node:assert/strict';
import { suite } from '../lib/browser.mjs';
import { pdfWith } from '../lib/samples.mjs';

const sample = [...pdfWith({ size: 11 }, 'The quick brown fox jumps over 1234567890', 'Page two')];

/** Runs in the page: the share of tinted pixels among those that carry ink, for each result. */
async function tintedShare({ tool, options, bytes }) {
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
    if (!ink) throw new Error('no text in the picture');
    return tinted / ink;
  };
  const results = await DC.run(tool, [new File([Uint8Array.from(bytes)], 'text.pdf')], options);
  const shares = [];
  for (const { blob } of results) {
    if (blob.type === 'application/pdf') {
      const document = await DC.pdf.view(new Uint8Array(await blob.arrayBuffer()));
      shares.push(share(await DC.pdf.canvas(document, 0, { dpi: 150 })));
      DC.pdf.close(document);
      continue;
    }
    const picture = await createImageBitmap(blob);
    const canvas = DC.el('canvas', { width: picture.width, height: picture.height });
    canvas.getContext('2d').drawImage(picture, 0, 0);
    shares.push(share(canvas));
  }
  return shares;
}

suite(check => {
  for (const [name, tool, options] of [
    ['PDF to image, PNG, 96 dpi', 'pdf-to-image', { format: 'png', dpi: 96 }],
    ['PDF to image, PNG, 200 dpi', 'pdf-to-image', { format: 'png', dpi: 200 }],
    ['compress PDF, pages as pictures', 'compress-pdf', { level: 'raster' }],
    [
      'watermark that is hard to remove',
      'watermark-pdf',
      { preset: 'custom', text: 'COPY', color: '#000000', hard: true },
    ],
  ])
    check(name, async ({ page }) => {
      for (const share of await page.evaluate(tintedShare, { tool, options, bytes: sample }))
        assert.ok(share < 0.01, Math.round(share * 100) + '% of the text is tinted');
    });
});
