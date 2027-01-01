'use strict';
// Resize pages: another paper size.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const sizeStep = (o, l) => {
  const paper = o.paper === 'custom' ? [Number(o.w) * P.MM, Number(o.h) * P.MM] : P.PAPER[o.paper];
  return {
    op: 'resize',
    pages: l.map((_, i) => i),
    paper,
    orient:
      o.paper === 'custom' && o.orient === 'auto'
        ? paper[0] > paper[1]
          ? 'landscape'
          : 'portrait'
        : o.orient,
    margin: (o.margin || 0) * P.MM,
    scale: o.scale,
  };
};

const fewOne = i => {
  const l = [i];
  l.at = 0;
  return l;
};

fewOne.total = n => n;

P.tool({
  id: 'resize-pages',
  name: 'Resize pages',
  icon: 'scaling',
  desc: 'Put pages on A4, Letter or any paper size',
  keywords: 'paper size a4 letter legal scale page dimensions',
  accept: ['pdf'],
  max: 1,
  action: 'Resize pages',
  options: [
    {
      id: 'paper',
      type: 'select',
      label: 'New paper size',
      def: 'a4',
      choices: [...P.paperChoices, ['custom', 'Custom size']],
    },
    {
      id: 'w',
      type: 'number',
      label: 'Width, in mm',
      def: 210,
      min: 10,
      max: 5000,
      show: o => o.paper === 'custom',
    },
    {
      id: 'h',
      type: 'number',
      label: 'Height, in mm',
      def: 297,
      min: 10,
      max: 5000,
      show: o => o.paper === 'custom',
    },
    {
      id: 'orient',
      type: 'seg',
      label: 'Direction',
      def: 'auto',
      choices: [
        ['auto', 'Like each page'],
        ['portrait', 'Portrait'],
        ['landscape', 'Landscape'],
      ],
    },
    {
      id: 'scale',
      type: 'seg',
      label: 'Content',
      def: 'fit',
      choices: [
        ['fit', 'Scale to fit'],
        ['none', 'Keep its size'],
      ],
      help: 'Text and drawings stay sharp. Nothing is turned into a picture.',
    },
    {
      id: 'margin',
      type: 'number',
      label: 'Margin, in mm',
      def: 0,
      min: 0,
      max: 100,
      show: o => o.scale === 'fit',
    },
    DC.pagesOption,
  ],
  view: (host, files, api) => P.stepPreview(host, files, api, fewOne, sizeStep),
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const info = await P.info(bytes, ctx);
    const l = P.pages(o.pages, info.pages.length);
    const step = Object.assign(sizeStep(o, l), { pages: [...new Set(l)] });
    ctx.progress(0.3, 'Resizing');
    if (
      o.scale !== 'fit' &&
      step.pages.some(i => {
        const p = info.pages[i];
        const q = step.paper;
        const land = step.orient === 'auto' ? p.w > p.h : step.orient === 'landscape';
        const W = land ? Math.max(...q) : Math.min(...q);
        const H = land ? Math.min(...q) : Math.max(...q);
        return p.w > W + 1 || p.h > H + 1;
      })
    )
      ctx.note(
        'Some pages are larger than the new paper, so their edges are cut off. Choose "Scale to fit" to keep everything visible.',
      );
    let r;
    try {
      r = await P.engine('edit', { bytes, steps: [step] }, null, P.job(ctx, [bytes]));
    } catch (e) {
      if (/margin is larger/.test(e.message))
        throw new UserError('The margin is larger than the paper.');
      throw e;
    }
    return [
      P.out(
        `${f.stem}-${o.paper === 'custom' ? 'resized' : o.paper}`,
        r.bytes,
        `${DC.plural(step.pages.length, 'page')} resized`,
      ),
    ];
  },
});
