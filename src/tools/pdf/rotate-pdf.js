'use strict';
// Rotate PDF.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

const turned = (o, info) => {
  const l =
    o.which === 'range' ? new Set(P.pages(o.pages, info.length, { allowEmpty: false })) : null;
  const extra = o.extra || {};
  return info.map((p, i) => {
    const hit = l
      ? l.has(i)
      : o.which === 'portrait'
        ? p.h > p.w
        : o.which === 'landscape'
          ? p.w > p.h
          : true;
    return ((hit ? Number(o.by) : 0) + (Number(extra[i]) || 0)) % 360;
  });
};

P.tool({
  id: 'rotate-pdf',
  name: 'Rotate PDF',
  icon: 'rotate-cw',
  desc: 'Turn all pages, or only some',
  keywords: 'turn orientation portrait landscape sideways upside down',
  accept: ['pdf'],
  action: 'Rotate',
  options: [
    {
      id: 'by',
      type: 'seg',
      label: 'Turn',
      def: 90,
      choices: [
        [90, 'Right'],
        [270, 'Left'],
        [180, 'Upside down'],
        [0, 'Only tapped pages'],
      ],
    },
    {
      id: 'which',
      type: 'select',
      label: 'Which pages',
      def: 'all',
      choices: [
        ['all', 'All pages'],
        ['portrait', 'Portrait pages only'],
        ['landscape', 'Landscape pages only'],
        ['range', 'These pages'],
      ],
      show: o => o.by !== 0,
    },
    {
      id: 'pages',
      type: 'text',
      label: 'Pages',
      def: '',
      placeholder: '1-3, 5',
      help: DC.PAGES_HELP,
      show: o => o.which === 'range' && o.by !== 0,
    },
  ],
  async view(host, files, api) {
    if (files.length > 1) {
      host.append(
        el('p', { class: 'pdf-hint' }, `The same settings are used for all ${files.length} files.`),
      );
      return {};
    }
    const docs = P.openViews(api);
    const doc = await docs.get(files[0]);
    const extra = {};
    const info = [];
    for (let i = 0; i < doc.numPages; i++) {
      const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      info.push({ w: v.width, h: v.height });
    }
    let deg = info.map(() => 0);
    const hint = el('p', { class: 'pdf-hint' }, 'Tap a page to turn just that page.');
    host.append(hint);
    const g = P.grid(host, {
      items: info.map((_, i) => ({ i })),
      key: it => String(deg[it.i]),
      paint: async it => P.turned(await P.canvas(doc, it.i, { maxSide: 300 }), deg[it.i]),
      caption: it => [`Page ${it.i + 1}`, deg[it.i] ? `turned ${deg[it.i]}°` : ''],
      state: it => (deg[it.i] ? 'sel' : ''),
      onclick: it => {
        extra[it.i] = ((extra[it.i] || 0) + 90) % 360;
        api.changed();
        calc();
      },
    });
    const calc = () => {
      try {
        deg = turned(Object.assign({}, api.opts, { extra }), info);
        hint.textContent = 'Tap a page to turn just that page.';
      } catch (e) {
        hint.textContent = e.message;
      }
      g.label();
    };
    api.onOpts(calc);
    calc();
    return {
      data: () => ({ extra }),
      destroy() {
        g.destroy();
        docs.close();
      },
    };
  },
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      const bytes = await P.openToChange(f, c);
      const info = (await P.info(bytes, c)).pages;
      const deg = turned(o, info);
      const steps = [90, 180, 270]
        .map(by => ({
          op: 'rotate',
          by,
          pages: deg.flatMap((d, i) => ((d + 360) % 360 === by ? [i] : [])),
        }))
        .filter(s => s.pages.length);
      if (!steps.length)
        throw new UserError(
          files.length > 1
            ? `No page of "${f.name}" matches, so nothing would be turned.`
            : 'No page matches, so nothing would be turned.',
        );
      c.progress(0.4, 'Turning pages');
      return P.out(
        `${f.stem}-rotated`,
        (await P.engine('edit', { bytes, steps }, null, P.job(c, [bytes]))).bytes,
        `${DC.plural(deg.filter(Boolean).length, 'page')} turned`,
      );
    }),
});
