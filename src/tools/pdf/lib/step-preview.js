'use strict';
// The preview of tools that give a file other pages.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.paperChoices = [
  ['a4', 'A4'],
  ['letter', 'Letter'],
  ['legal', 'Legal'],
  ['a3', 'A3'],
  ['a5', 'A5'],
];

/** Live preview: apply the real step to a few pages. */
P.stepPreview = (host, files, api, few, step, note) =>
  (async () => {
    const bytes = await P.open(files[0], api);
    const doc = await P.view(bytes);
    const n = doc.numPages;
    P.close(doc);
    const cache = new Map();
    const part = async l => {
      const k = l.join();
      if (!cache.has(k)) cache.set(k, l.length === n ? Promise.resolve(bytes) : P.sub(bytes, l));
      return cache.get(k);
    };
    const pv = P.preview(
      host,
      1,
      async i => {
        const l = few(i, n, api.opts);
        const b = await part(l);
        const r = await P.engine('edit', { bytes: b.slice(), steps: [step(api.opts, l)] });
        const d = await P.view(r.bytes, { own: true });
        try {
          return await P.canvas(d, Math.min(l.at || 0, d.numPages - 1), { maxSide: 1100 });
        } finally {
          P.close(d);
        }
      },
      note,
    );
    const total = () => pv.setTotal(few.total(n, api.opts));
    api.onOpts(() => {
      total();
      pv.later();
    });
    total();
    pv.now();
    return { destroy: () => pv.destroy() };
  })();
