'use strict';
// Page numbers.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

const STYLES = { n: '{n}', of: '{n} / {total}', page: 'Page {n} of {total}' };

/** Text for one page. {n:6} pads with zeros. */
const fillIn = (t, n, total, f) =>
  t
    .replace(/\{n(?::(\d{1,2}))?\}/g, (_, w) => String(n).padStart(Number(w) || 0, '0'))
    .replace(/\{total\}/g, String(total))
    .replace(/\{file\}/g, f);

const template = o =>
  o.style === 'bates'
    ? `${o.prefix || ''}{n:${DC.clamp(Math.round(Number(o.digits) || 6), 1, 15)}}${o.suffix || ''}`
    : o.style === 'custom'
      ? String(o.template || '')
      : STYLES[o.style] || STYLES.of;

const side = (o, i) =>
  o.facing && i % 2 ? o.pos.replace(/left|right/, x => (x === 'left' ? 'right' : 'left')) : o.pos;

async function number(ov, W, H, text, pos, o) {
  const T = await ov.text();
  const pg = ov.page(W, H);
  const size = Number(o.size);
  const m = Number(o.margin) * P.MM;
  const w = T.measure(text, { size, bold: o.bold }).width;
  const x = /left/.test(pos) ? m : /right/.test(pos) ? W - m : W / 2;
  const y = /top/.test(pos) ? H - m - size * 0.75 : /bottom/.test(pos) ? m : (H - size * 0.7) / 2;
  if (o.box)
    pg.drawRectangle({
      x: (/left/.test(pos) ? x : /right/.test(pos) ? x - w : x - w / 2) - size * 0.3,
      y: y - size * 0.32,
      width: w + size * 0.6,
      height: size * 1.3,
      color: ov.L.rgb(1, 1, 1),
    });
  T.draw(pg, text, {
    x,
    y,
    size,
    bold: o.bold,
    color: o.color,
    align: /left/.test(pos) ? 'left' : /right/.test(pos) ? 'right' : 'center',
  });
}

P.tool({
  id: 'page-numbers',
  name: 'Page numbers',
  icon: 'hash',
  desc: 'Number pages, or stamp Bates numbers',
  keywords: 'add numbering bates header footer pagination facing',
  accept: ['pdf'],
  action: 'Add numbers',
  order: true,
  options: [
    {
      id: 'style',
      type: 'select',
      label: 'Numbers look like',
      def: 'of',
      choices: [
        ['n', '1'],
        ['of', '1 / 10'],
        ['page', 'Page 1 of 10'],
        ['bates', 'Bates: ABC000001'],
        ['custom', 'My own text'],
      ],
    },
    {
      id: 'template',
      type: 'text',
      label: 'Text',
      def: 'Page {n} of {total}',
      show: o => o.style === 'custom',
      help: '{n} is the number, {n:4} makes it 0001, {total} is the last number, {file} is the file name.',
    },
    {
      id: 'prefix',
      type: 'text',
      label: 'Text before',
      def: '',
      placeholder: 'ABC',
      show: o => o.style === 'bates',
    },
    { id: 'suffix', type: 'text', label: 'Text after', def: '', show: o => o.style === 'bates' },
    {
      id: 'digits',
      type: 'number',
      label: 'Digits',
      def: 6,
      min: 1,
      max: 15,
      step: 1,
      show: o => o.style === 'bates',
    },
    { id: 'start', type: 'number', label: 'First number', def: 1, min: 0, step: 1 },
    {
      id: 'pages',
      type: 'text',
      label: 'Pages to number',
      def: '',
      placeholder: 'All pages',
      help: 'To skip a cover, type 2-last.',
    },
    {
      id: 'go',
      type: 'check',
      label: 'Continue through all files',
      def: true,
      help: 'The second file carries on where the first one stops.',
      show: o => o.style === 'bates',
    },
    { id: 'pos', type: 'pos9', label: 'Place', def: 'bottom' },
    {
      id: 'facing',
      type: 'check',
      label: 'Mirror left and right on even pages',
      def: false,
      help: 'For documents printed on both sides.',
      show: o => /left|right/.test(o.pos),
    },
    {
      id: 'size',
      type: 'number',
      label: 'Text size, in points',
      def: 10,
      min: 4,
      max: 96,
      more: true,
    },
    {
      id: 'margin',
      type: 'number',
      label: 'Distance from the edge, in mm',
      def: 10,
      min: 0,
      max: 100,
      more: true,
    },
    { id: 'color', type: 'color', label: 'Colour', def: '#000000', more: true },
    { id: 'bold', type: 'check', label: 'Bold', def: false, more: true },
    {
      id: 'box',
      type: 'check',
      label: 'White box behind the number',
      def: false,
      help: 'Helps on scans and dark pages.',
      more: true,
    },
  ],
  async view(host, files, api) {
    const doc = await P.view(await P.open(files[0], api), { own: true });
    const n = doc.numPages;
    const pv = P.preview(
      host,
      n,
      i => {
        const o = api.opts;
        const l = P.pages(o.pages, n);
        const k = l.indexOf(i);
        if (k < 0) return P.canvas(doc, i, { maxSide: 1100 });
        return P.previewOver(doc, i, (ov, W, H) =>
          number(
            ov,
            W,
            H,
            fillIn(template(o), (o.start ?? 1) + k, (o.start ?? 1) + l.length - 1, files[0].stem),
            side(o, i),
            o,
          ),
        );
      },
      files.length > 1 ? 'Preview of the first file.' : '',
    );
    api.onOpts(pv.later);
    pv.now();
    return {
      destroy() {
        pv.destroy();
        P.close(doc);
      },
    };
  },
  run(files, o, ctx) {
    const t = template(o);
    if (!/\{n(:\d+)?\}/.test(t))
      throw new UserError('The text needs {n} where the page number should go.');
    let next = Number(o.start ?? 1);
    if (!Number.isInteger(next) || next < 0)
      throw new UserError('"First number" must be a whole number.');
    return P.each(files, ctx, async (f, c) => {
      const bytes = await P.openToChange(f, c);
      const info = (await P.info(bytes, c)).pages;
      const l = [...new Set(P.pages(o.pages, info.length))].sort((a, b) => a - b);
      const ov = await P.overlay();
      const items = [];
      const from = o.style === 'bates' && o.go ? next : Number(o.start ?? 1);
      for (let k = 0; k < l.length; k++) {
        const p = info[l[k]];
        await number(
          ov,
          p.w,
          p.h,
          fillIn(t, from + k, from + l.length - 1, f.stem),
          side(o, l[k]),
          o,
        );
        items.push({ page: l[k], from: k });
        if (k % 40 === 39) {
          c.progress(0.1 + (0.6 * k) / l.length, 'Numbering');
          await c.tick();
        }
      }
      next = from + l.length;
      const r = await P.engine(
        'edit',
        { bytes, steps: [{ op: 'stamp', overlay: await ov.bytes(c), items }] },
        null,
        P.job(c, [bytes]),
      );
      const last = from + l.length - 1;
      const ends = [...new Set([from, last])].map(n => fillIn(t, n, last, f.stem));
      const what =
        o.style === 'bates' ? ends.join(' to ') : `${DC.plural(l.length, 'page')} numbered`;
      return P.out(`${f.stem}-numbered`, r.bytes, what);
    });
  },
});
