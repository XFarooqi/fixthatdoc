'use strict';
// Remove pages.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'remove-pages',
  name: 'Remove pages',
  icon: 'file-x',
  desc: 'Delete pages you do not need',
  keywords: 'delete drop pages',
  accept: ['pdf'],
  max: 1,
  action: 'Remove pages',
  view: P.pagePicker(true),
  options: [
    {
      id: 'pages',
      type: 'text',
      label: 'Pages to remove',
      def: '',
      placeholder: '2, 4-6',
      help: DC.PAGES_HELP,
      required: true,
    },
  ],
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const n = (await P.info(bytes, ctx)).pages.length;
    const gone = new Set(P.pages(o.pages, n, { allowEmpty: false }));
    if (gone.size === n) throw new UserError('That would remove every page. Keep at least one.');
    ctx.progress(0.3, `Removing ${DC.plural(gone.size, 'page')}`);
    const r = await P.engine(
      'build',
      {
        files: [{ bytes }],
        plan: Array.from({ length: n }, (_, i) => i)
          .filter(i => !gone.has(i))
          .map(page => ({ src: 0, page })),
      },
      null,
      P.job(ctx, [bytes]),
    );
    P.report(ctx, r.report);
    return [P.out(`${f.stem}-pages-removed`, r.bytes, `${DC.plural(n - gone.size, 'page')} left`)];
  },
});
