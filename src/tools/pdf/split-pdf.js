'use strict';
// Split PDF.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

/** "1-3, 5, 7-9" -> one list per comma part. */
function parts(text, n) {
  const t = String(text || '')
    .split(/[,;\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (!t.length) throw new UserError('Enter the page ranges, for example 1-3, 4-6.');
  return t.map(p => P.pages(p, n));
}

const chunk = (n, k) =>
  Array.from({ length: Math.ceil(n / k) }, (_, i) =>
    Array.from({ length: Math.min(k, n - i * k) }, (_, j) => i * k + j),
  );

function groups(o, n) {
  if (o.mode === 'ranges') return parts(o.ranges, n);
  if (o.mode === 'every') {
    const k = Number(o.every);
    if (!Number.isInteger(k) || k < 1)
      throw new UserError('"Pages per file" must be a whole number of 1 or more.');
    return chunk(n, k);
  }
  if (o.mode === 'each') return chunk(n, 1);
  return null;
}

P.tool({
  id: 'split-pdf',
  name: 'Split PDF',
  icon: 'scissors',
  desc: 'Cut one PDF into several files',
  keywords: 'separate divide burst ranges size cut',
  accept: ['pdf'],
  max: 1,
  action: 'Split',
  options: [
    {
      id: 'mode',
      type: 'seg',
      label: 'How to split',
      def: 'ranges',
      choices: [
        ['ranges', 'Page ranges'],
        ['every', 'Every few pages'],
        ['each', 'Single pages'],
        ['size', 'By file size'],
      ],
    },
    {
      id: 'ranges',
      type: 'text',
      label: 'Ranges',
      def: '',
      placeholder: '1-3, 4-6, 7-last',
      help: 'Each part between commas becomes one file.',
      show: o => o.mode === 'ranges',
    },
    {
      id: 'every',
      type: 'number',
      label: 'Pages per file',
      def: 2,
      min: 1,
      step: 1,
      show: o => o.mode === 'every',
    },
    {
      id: 'max',
      type: 'number',
      label: 'Largest file, in MB',
      def: 5,
      min: 0.02,
      show: o => o.mode === 'size',
      help: 'Pages are packed in order until this size is reached.',
    },
  ],
  async view(host, files, api) {
    const docs = P.openViews(api);
    const doc = await docs.get(files[0]);
    const n = doc.numPages;
    const hint = el('p', { class: 'pdf-hint', 'aria-live': 'polite' });
    host.append(hint);
    let of = new Map();
    const g = P.grid(host, {
      items: Array.from({ length: n }, (_, i) => ({ i })),
      paint: it => P.canvas(doc, it.i, { maxSide: 300 }),
      caption: it => [`Page ${it.i + 1}`, of.has(it.i) ? `File ${of.get(it.i).join(', ')}` : ''],
      state: it => (of.size && !of.has(it.i) ? 'out' : ''),
    });
    const calc = () => {
      of = new Map();
      let t = `${DC.plural(n, 'page')}. `;
      try {
        const l = groups(api.opts, n);
        if (l) {
          l.forEach((p, k) => p.forEach(i => of.set(i, [...(of.get(i) || []), k + 1])));
          t += `Makes ${DC.plural(
            l.length,
            'file',
          )}${of.size < n ? '. Faded pages are not in any file.' : '.'}`;
        } else t += 'The number of files depends on how large the pages are.';
      } catch (e) {
        t += e.message;
      }
      hint.textContent = t;
      g.label();
    };
    api.onOpts(calc);
    calc();
    return {
      destroy() {
        g.destroy();
        docs.close();
      },
    };
  },
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const n = (await P.info(bytes, ctx)).pages.length;
    ctx.progress(0.05, `Splitting ${DC.plural(n, 'page')}`);
    if (o.mode === 'size') {
      const max = Math.floor(o.max * 1e6); // a site that means 1048576 accepts this too
      const r = await P.engine(
        'splitSize',
        { file: { bytes }, max },
        p => ctx.progress(0.05 + p * 0.95),
        P.job(ctx, [bytes]),
      );
      P.report(ctx, r.report);
      const big = r.parts.filter(p => p.over);
      if (big.length)
        ctx.note(
          `${
            P.pageText(big.map(p => p.from)) +
            (big.length === 1 ? ' alone is larger than ' : ' are each larger than ') +
            o.max
          } MB, so ${
            big.length === 1 ? 'that file is' : 'those files are'
          } over the limit. Compress PDF can make it smaller.`,
        );
      return r.parts.map(p => {
        const l = Array.from({ length: p.to - p.from }, (_, i) => p.from + i);
        return P.out(P.pagesFileName(f.stem, l, n), p.bytes, DC.plural(l.length, 'page'));
      });
    }
    const l = groups(o, n);
    if (l.length > 3000)
      throw new UserError(`That would make ${l.length} files. Split in larger steps.`);
    const r = await P.engine(
      'buildMany',
      { files: [{ bytes }], plans: l.map(p => p.map(page => ({ src: 0, page }))) },
      p => ctx.progress(0.05 + p * 0.95, null),
      P.job(ctx, [bytes]),
    );
    P.report(ctx, r.report);
    return r.parts.map((b, i) =>
      P.out(P.pagesFileName(f.stem, l[i], n), b, DC.plural(l[i].length, 'page')),
    );
  },
});
