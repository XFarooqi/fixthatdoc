'use strict';
// PDF to images: a picture of every page.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'pdf-to-image',
  name: 'PDF to image',
  icon: 'image',
  desc: 'Save pages as JPG, PNG or WebP',
  keywords: 'pdf to jpg jpeg png webp picture convert export screenshot',
  accept: ['pdf'],
  action: 'Convert to image',
  options: [
    {
      id: 'format',
      type: 'seg',
      label: 'Format',
      def: 'jpeg',
      choices: [
        ['jpeg', 'JPG'],
        ['png', 'PNG'],
        ['webp', 'WebP'],
      ],
    },
    {
      id: 'dpi',
      type: 'select',
      label: 'Resolution',
      def: 150,
      choices: [
        [72, '72 dpi, smallest'],
        [96, '96 dpi, screen'],
        [150, '150 dpi, good'],
        [200, '200 dpi, sharp'],
        [300, '300 dpi, print'],
      ],
    },
    {
      id: 'quality',
      type: 'range',
      label: 'Quality',
      def: 88,
      min: 40,
      max: 100,
      unit: '%',
      show: o => o.format !== 'png',
    },
    DC.pagesOption,
  ],
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      const doc = await P.view(await P.open(f, c), { own: true });
      const out = [];
      const dpi = DC.clamp(Number(o.dpi) || 150, 36, 600);
      const kind = ['png', 'webp'].includes(o.format) ? o.format : 'jpeg';
      let low = 0;
      try {
        const n = doc.numPages;
        const l = P.pages(o.pages, n);
        const w = String(n).length;
        for (const i of l) {
          c.progress(out.length / l.length, `Page ${i + 1}`);
          const cv = await P.canvas(doc, i, { dpi, signal: c.signal });
          if (cv.dpi < dpi * 0.98) low = low ? Math.min(low, cv.dpi) : cv.dpi;
          const size = `${cv.width} x ${cv.height} pixels`;
          out.push({
            name: `${f.stem}-${String(i + 1).padStart(w, '0')}.${DC.ext(kind)}`,
            blob: await P.encodePage(cv, kind, Number(o.quality) || 88, Math.round(cv.dpi)),
            note: size,
          });
          P.free(cv);
          await c.tick();
        }
      } finally {
        P.close(doc);
      }
      if (low)
        ctx.note(
          `Some pages are too large for ${dpi} dpi on this device and were drawn at ${
            Math.round(low) || 'less than 1'
          } dpi.`,
        );
      return out;
    }),
});
