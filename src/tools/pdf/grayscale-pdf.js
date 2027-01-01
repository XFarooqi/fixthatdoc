'use strict';
// Greyscale PDF.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'grayscale-pdf',
  name: 'Greyscale PDF',
  icon: 'contrast',
  desc: 'Turn colours to grey, text stays text',
  keywords: 'grayscale black and white bw print ink monochrome',
  accept: ['pdf'],
  action: 'Convert to grey',
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      const bytes = await P.openToChange(f, c);
      const who = files.length > 1 ? `"${f.name}": ` : '';
      c.progress(0.05, 'Converting colours');
      const result = await P.engine(
        'edit',
        { bytes, steps: [{ op: 'gray' }] },
        p => c.progress(0.05 + p * 0.6),
        P.job(c, [bytes]),
      );
      const [{ bad }] = result.out;
      let out = result.bytes;
      if (bad.length) {
        const l = bad.map(b => b[0]);
        console.info('greyscale fallback', bad);
        out = await P.rasterise(out, l, { dpi: 200, quality: 0.85, gray: true }, c, p =>
          c.progress(0.65 + p * 0.35, 'Drawing special pages'),
        );
        ctx.note(
          `${
            who +
            P.pageText(l) +
            (l.length === 1
              ? ' uses colour effects that cannot be converted exactly, so it is now a grey picture'
              : ' use colour effects that cannot be converted exactly, so they are now grey pictures')
          } at 200 dpi. The text there can no longer be selected.`,
        );
      }
      return P.out(
        `${f.stem}-grey`,
        out,
        bad.length ? 'Text kept on the other pages' : 'Text can still be selected',
      );
    }),
});
