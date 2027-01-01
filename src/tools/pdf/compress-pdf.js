'use strict';
// Compress PDF.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const LEVEL = {
  light: { dpi: 225, quality: 85 },
  recommended: { dpi: 150, quality: 75 },
  strong: { dpi: 96, quality: 52 },
};

/** Upper limits count in thousands. A form that means 1024 accepts such a file too, the reverse is not true. */
const LIMIT_UNITS = { KB: 1e3, MB: 1e6 };

/** A size counted like a limit and rounded up, so that both can stand in one sentence. */
const inThousands = bytes =>
  bytes < 1e6 ? `${Math.ceil(bytes / 100) / 10} KB` : `${Math.ceil(bytes / 1e4) / 100} MB`;

P.tool({
  id: 'compress-pdf',
  name: 'Compress PDF',
  forSize: true, // the result tells how much was saved
  icon: 'minimize-2',
  desc: 'Make a PDF smaller and keep its text',
  keywords: 'reduce shrink size smaller email upload kb mb optimise',
  accept: ['pdf'],
  action: 'Compress',
  long: 'Pictures are made smaller. Text, drawings, links and forms stay as they are, unless you choose "Pages as pictures".',
  options: [
    {
      id: 'level',
      type: 'select',
      label: 'How',
      def: 'recommended',
      choices: [
        ['recommended', 'Recommended'],
        ['light', 'Best looking'],
        ['strong', 'Smallest with text kept'],
        ['target', 'Reach a file size'],
        ['lossless', 'No quality loss'],
        ['raster', 'Pages as pictures (text is lost)'],
      ],
    },
    {
      id: 'target',
      type: 'number',
      label: 'Largest size',
      def: 500,
      min: 1,
      show: o => o.level === 'target',
    },
    {
      id: 'unit',
      type: 'seg',
      label: 'Unit',
      def: 'KB',
      choices: [
        ['KB', 'KB'],
        ['MB', 'MB'],
      ],
      show: o => o.level === 'target',
    },
    {
      id: 'dpi',
      type: 'select',
      label: 'Sharpness',
      def: 120,
      choices: [
        [90, '90 dpi, small'],
        [120, '120 dpi'],
        [150, '150 dpi, clear'],
        [200, '200 dpi, sharp'],
      ],
      show: o => o.level === 'raster',
      help: 'Every page becomes a picture. Text can no longer be selected, and form fields are gone.',
    },
    {
      id: 'gray',
      type: 'check',
      label: 'Greyscale',
      def: false,
      show: o => o.level === 'raster',
    },
    { id: 'strip', type: 'check', label: 'Remove title, author and other details', def: false },
  ],
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      const who = files.length > 1 ? `"${f.name}": ` : '';
      const bytes = await P.open(f, c);
      let out;
      let r = null;
      if (o.level === 'raster') {
        const n = (await P.info(bytes, c)).pages.length;
        out = await P.rasterise(
          bytes,
          Array.from({ length: n }, (_, i) => i),
          { dpi: Number(o.dpi) || 120, quality: 0.72, gray: !!o.gray },
          c,
          p => c.progress(p * 0.95, 'Drawing pages'),
        );
        if (o.strip)
          out = (
            await P.engine(
              'edit',
              { bytes: out, steps: [{ op: 'meta', clear: true }] },
              null,
              P.job(c, [out]),
            )
          ).bytes;
      } else {
        const targetBytes =
          o.level === 'target' ? Math.floor(Number(o.target) * LIMIT_UNITS[o.unit]) : 0;
        const typedLimit = `${o.target} ${o.unit}`;
        if (o.level === 'target' && !(targetBytes > 0))
          throw new UserError('Enter the size you need.');
        if (targetBytes && f.size <= targetBytes && !o.strip) {
          ctx.note(
            `${who}This file is already below ${typedLimit}, so it was not changed.`,
            'fact',
          );
          return { name: f.name, blob: DC.blob(f.file, 'pdf'), note: 'Unchanged' };
        }
        c.progress(0.02, 'Looking at pictures');
        r = await P.engine(
          'compress',
          { bytes, opts: { level: LEVEL[o.level] || null, targetBytes, strip: !!o.strip } },
          p => c.progress(0.05 + p * 0.9, 'Making pictures smaller'),
          { signal: c.signal },
        );
        out = r.bytes;
        if (targetBytes && !r.reached)
          ctx.note(
            `${who}Could not get below ${typedLimit}. ${inThousands(
              Math.min(r.after, f.size),
            )} is the smallest version that keeps the text` +
              `. "Pages as pictures" may go lower, but the text is lost.`,
          );
        if (r.warnings.includes('no-wasm'))
          ctx.note(
            'This browser has WebAssembly turned off, so only the lossless steps were possible.',
          );
      }
      const same = r && r.unchanged && !o.strip;
      if (same || out.length >= f.size) {
        ctx.note(
          `${who}Already as small as it can get this way, so you have the original back.${
            o.strip ? ' Its details were not removed. Use PDF properties for that.' : ''
          }`,
          o.strip ? undefined : 'fact',
        );
        return { name: f.name, blob: DC.blob(f.file, 'pdf'), note: 'Unchanged' };
      }
      P.changeNotes(f, ctx);
      if (r && r.warnings.includes('pdfa'))
        ctx.note(
          `${
            who
          }It was marked as PDF/A for archiving. The smaller file may no longer meet that standard.`,
        );
      if (o.level === 'raster')
        ctx.note(
          'Every page is now a picture. Its text can no longer be selected, searched or read aloud.',
          'fact',
        );
      // The sizes of a single file stand above the results already.
      const sizes = files.length > 1 ? `before ${DC.size(f.size)}` : '';
      return P.out(`${f.stem}-compressed`, out, sizes);
    }),
});
