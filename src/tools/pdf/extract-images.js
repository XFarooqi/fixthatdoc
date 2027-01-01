'use strict';
// Extract images: the pictures that are inside of a PDF.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'extract-images',
  name: 'Extract images',
  icon: 'images',
  desc: 'Pull the original pictures out of a PDF',
  keywords: 'get photos pictures save embedded',
  accept: ['pdf'],
  action: 'Extract',
  long: 'JPG pictures come out in their original quality, without being saved again. Other kinds are saved as PNG. Drawings made of lines and text are not pictures; use PDF to image for those.',
  options: [
    {
      id: 'min',
      type: 'number',
      label: 'Skip pictures smaller than, in pixels',
      def: 32,
      min: 1,
      max: 5000,
      step: 1,
      help: 'Leaves out dots, lines and icons.',
    },
    DC.pagesOption,
  ],
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      const bytes = await P.open(f, c);
      const n = (await P.info(bytes, c)).pages.length;
      const r = await P.engine(
        'pictures',
        { bytes, pages: [...new Set(P.pages(o.pages, n))], min: Number(o.min) || 1 },
        null,
        P.job(c, [bytes]),
      );
      const who = files.length > 1 ? `"${f.name}": ` : '';
      const out = [];
      const per = new Map();
      const w = String(n).length;
      if (r.small)
        ctx.note(
          `${who + DC.plural(r.small, 'picture')} smaller than ${o.min} pixels ${
            r.small === 1 ? 'was' : 'were'
          } left out.`,
        );
      if (!r.list.length) {
        if (files.length > 1) {
          ctx.note(`${who}No pictures found.`);
          return [];
        }
        throw new UserError(
          `No pictures were found${
            r.small ? ' above that size' : ''
          }. Drawings made of lines and text are not pictures. Use PDF to image to save whole pages.`,
        );
      }
      const doc = r.sheet ? await P.view(r.sheet, { own: true }) : null;
      try {
        for (const p of r.list) {
          c.progress(out.length / r.list.length, `Picture ${out.length + 1} of ${r.list.length}`);
          const k = (per.get(p.page) || 0) + 1;
          per.set(p.page, k);
          const name = `${f.stem}-p${String(p.page + 1).padStart(w, '0')}-${k}`;
          let blob;
          let kind = 'jpeg';
          let note = `${p.w} x ${p.h}`;
          if (p.jpeg) {
            blob = DC.blob(p.jpeg, 'jpeg');
            note += ', original';
          } else {
            const cv = await P.canvas(doc, p.sheet, {
              dpi: 72,
              background: p.photo ? '#ffffff' : 'transparent',
              forms: false,
              signal: c.signal,
            });
            if (cv.width < p.w * 0.98) {
              note = `${cv.width} x ${cv.height}`;
              ctx.note(`A very large picture was made smaller to fit this device: ${name}.`);
            }
            kind = p.photo ? 'jpeg' : 'png';
            blob = await P.encodePage(cv, kind, 95);
            P.free(cv);
          }
          out.push({ name: `${name}.${DC.ext(kind)}`, blob, note });
          await c.tick();
        }
      } finally {
        P.close(doc);
      }
      return out;
    }).then(l => {
      if (!l.length) throw new UserError('No pictures were found in these files.');
      return l;
    }),
});
