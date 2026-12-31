'use strict';
// The editor for choosing pages by clicking on them.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});

const setText = (api, id, v) => {
  api.opts[id] = v;
  const i = document.getElementById(`o-${id}`);
  if (i) i.value = v;
};

/** Documents opened for a view, closed together. */
P.openViews = api => {
  const m = new Map();
  return {
    get: f => {
      if (!m.has(f.id))
        m.set(
          f.id,
          P.open(f, api).then(b => P.view(b, { own: true })),
        );
      return m.get(f.id);
    },
    close() {
      for (const p of m.values()) p.then(P.close, () => {});
    },
  };
};

P.pagesFileName = (stem, l, n) => {
  const w = String(n).length;
  const a = String(l[0] + 1).padStart(w, '0');
  const b = String(l[l.length - 1] + 1).padStart(w, '0');
  const run = l.every((v, i) => !i || v === l[i - 1] + 1);
  return (
    stem +
    (l.length === 1
      ? `-page-${a}`
      : run
        ? `-pages-${a}-${b}`
        : `-pages-${P.listText(l).replace(/, /g, '_').slice(0, 60)}`)
  );
};

P.pagePicker = remove => async (host, files, api) => {
  const docs = P.openViews(api);
  const doc = await docs.get(files[0]);
  const n = doc.numPages;
  const sel = new Set();
  let last = 0;
  const hint = el('p', { class: 'pdf-hint', 'aria-live': 'polite' });
  const push = () => {
    setText(api, 'pages', P.listText([...sel]));
    api.changed();
    show();
  };
  const all = f => {
    sel.clear();
    for (let i = 0; i < n; i++) if (f(i)) sel.add(i);
    push();
  };
  host.append(
    el(
      'div',
      { class: 'pdf-bar' },
      P.btn('Odd', null, () => all(i => i % 2 === 0)),
      P.btn('Even', null, () => all(i => i % 2 === 1)),
      P.btn('All', null, () => all(() => true)),
      P.btn('None', null, () => all(() => false)),
      P.btn('Invert', null, () => {
        const s = new Set(sel);
        all(i => !s.has(i));
      }),
    ),
    hint,
  );
  const g = P.grid(host, {
    items: Array.from({ length: n }, (_, i) => ({ i })),
    pick: true,
    paint: it => P.canvas(doc, it.i, { maxSide: 300 }),
    caption: it => [`Page ${it.i + 1}`],
    name: it =>
      `Page ${it.i + 1}${sel.has(it.i) ? (remove ? ', will be removed' : ', selected') : ''}`,
    state: it => (sel.has(it.i) ? (remove ? 'out' : 'sel') : ''),
    onclick(it, i, e) {
      const on = !sel.has(it.i);
      if (e.shiftKey && e.type === 'click')
        for (let k = Math.min(last, i); k <= Math.max(last, i); k++) {
          if (on) sel.add(k);
          else sel.delete(k);
        }
      else if (on) sel.add(it.i);
      else sel.delete(it.i);
      last = i;
      push();
    },
  });
  const show = () => {
    hint.textContent = sel.size
      ? `${(remove ? 'Removes ' : 'Takes ') + sel.size} of ${DC.plural(n, 'page')}.`
      : `Tap the pages to ${
          remove ? 'remove' : 'take out'
        }, or type them. Hold Shift to select a row of pages.`;
    g.label();
  };
  const read = () => {
    sel.clear();
    if (String(api.opts.pages || '').trim())
      try {
        P.pages(api.opts.pages, n).forEach(i => sel.add(i));
      } catch {
        // Still being typed. If it stays wrong, the run says so.
      }
    show();
  };
  api.onOpts(id => {
    if (id === 'pages') read();
  });
  read();
  return {
    destroy() {
      g.destroy();
      docs.close();
    },
  };
};
