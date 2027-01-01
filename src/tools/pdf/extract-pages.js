'use strict';
// Extract pages.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'extract-pages',
  name: 'Extract pages',
  icon: 'file-output',
  desc: 'Save chosen pages as a new PDF',
  keywords: 'take out select copy pages',
  accept: ['pdf'],
  max: 1,
  action: 'Extract pages',
  view: P.pagePicker(false),
  options: [
    {
      id: 'pages',
      type: 'text',
      label: 'Pages',
      def: '',
      placeholder: '1-3, 5',
      help: `${DC.PAGES_HELP} The order you type is the order in the result.`,
      required: true,
    },
    { id: 'each', type: 'check', label: 'One file for each page', def: false },
  ],
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const n = (await P.info(bytes, ctx)).pages.length;
    const l = P.pages(o.pages, n, { allowEmpty: false });
    const plans = o.each ? l.map(p => [p]) : [l];
    ctx.progress(0.2, `Taking out ${DC.plural(l.length, 'page')}`);
    const r = await P.engine(
      'buildMany',
      { files: [{ bytes }], plans: plans.map(p => p.map(page => ({ src: 0, page }))) },
      p => ctx.progress(0.2 + p * 0.8),
      P.job(ctx, [bytes]),
    );
    P.report(ctx, r.report);
    return r.parts.map((b, i) =>
      P.out(P.pagesFileName(f.stem, plans[i], n), b, DC.plural(plans[i].length, 'page')),
    );
  },
});
