'use strict';
// Pages per sheet, and booklets.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const sheetStep = o => ({
  op: 'sheets',
  per: Number(o.per),
  booklet: o.per === 'booklet',
  paper: P.PAPER[o.paper] || P.PAPER.a4,
  orient: o.orient,
  margin: (o.margin ?? 6) * P.MM,
  gap: (o.gap ?? 3) * P.MM,
  border: !!o.border,
  order: o.order,
  rtl: !!o.rtl,
});

const fewSheets = (i, n, o) => {
  if (o.per === 'booklet') {
    const m = Math.min(n, 40);
    const l = Array.from({ length: m }, (_, k) => k);
    l.at = i;
    return l;
  }
  const p = Number(o.per);
  const l = Array.from({ length: Math.min(p, n - i * p) }, (_, k) => i * p + k);
  l.at = 0;
  return l;
};

fewSheets.total = (n, o) =>
  o.per === 'booklet' ? Math.ceil(Math.min(n, 40) / 4) * 2 : Math.ceil(n / Number(o.per));

P.tool({
  id: 'pages-per-sheet',
  name: 'Pages per sheet',
  icon: 'grid-2x2',
  desc: 'Print 2 to 16 pages on one sheet, or a booklet',
  keywords: 'n-up nup handout booklet imposition save paper print',
  accept: ['pdf'],
  max: 1,
  action: 'Create sheets',
  options: [
    {
      id: 'per',
      type: 'select',
      label: 'Pages on each sheet',
      def: 2,
      choices: [
        ...[2, 3, 4, 6, 8, 9, 12, 16].map(n => [n, `${n} pages`]),
        ['booklet', 'Booklet to fold'],
      ],
    },
    { id: 'paper', type: 'select', label: 'Paper', def: 'a4', choices: P.paperChoices },
    {
      id: 'orient',
      type: 'seg',
      label: 'Sheet direction',
      def: 'auto',
      choices: [
        ['auto', 'Best fit'],
        ['portrait', 'Portrait'],
        ['landscape', 'Landscape'],
      ],
      show: o => o.per !== 'booklet',
    },
    {
      id: 'order',
      type: 'seg',
      label: 'Order',
      def: 'across',
      choices: [
        ['across', 'Across'],
        ['down', 'Down'],
      ],
      more: true,
      show: o => o.per !== 'booklet',
    },
    {
      id: 'rtl',
      type: 'check',
      label: 'Right to left',
      def: false,
      more: true,
      help: 'For Arabic and Urdu documents. A booklet then opens from the right.',
    },
    { id: 'margin', type: 'number', label: 'Margin, in mm', def: 6, min: 0, max: 50, more: true },
    {
      id: 'gap',
      type: 'number',
      label: 'Space between pages, in mm',
      def: 3,
      min: 0,
      max: 50,
      more: true,
    },
    { id: 'border', type: 'check', label: 'Thin line around each page', def: false, more: true },
  ],
  view: (host, files, api) => P.stepPreview(host, files, api, fewSheets, sheetStep),
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const info = await P.info(bytes, ctx);
    ctx.progress(0.3, `Placing ${DC.plural(info.pages.length, 'page')}`);
    let r;
    try {
      r = await P.engine('edit', { bytes, steps: [sheetStep(o)] }, null, P.job(ctx, [bytes]));
    } catch (e) {
      if (/margins leave/.test(e.message))
        throw new UserError('The margins are too large for this paper.');
      throw e;
    }
    const s = r.out[0];
    if (s.undrawn.length)
      ctx.note(
        `The text of ${
          s.undrawn.length === 1 ? 'this form field' : 'these form fields'
        } could not be drawn, so check it on the sheets: ${s.undrawn.slice(0, 8).join(', ')}${
          s.undrawn.length > 8 ? ` and ${s.undrawn.length - 8} more` : ''
        }.`,
      );
    if (s.linksLost)
      ctx.note(
        `${DC.plural(
          s.linksLost,
          'link',
        )} cannot be clicked any more, because pages were placed on sheets.`,
        'fact',
      );
    if (info.form) ctx.note('Form fields look as before, but can no longer be filled in.', 'fact');
    if (o.per === 'booklet')
      ctx.note('Print on both sides, flip on the short edge, then fold the stack.', 'fact');
    return [
      P.out(
        f.stem + (o.per === 'booklet' ? '-booklet' : `-${o.per}-per-sheet`),
        r.bytes,
        DC.plural(s.sheets, o.per === 'booklet' ? 'side' : 'sheet'),
      ),
    ];
  },
});
