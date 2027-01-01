'use strict';
// Crop PDF.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

/** Bounding box of everything that is not background, as fractions. Background = the most common edge colour. */
P.content = c => {
  const w = c.width;
  const h = c.height;
  const d = c.getContext('2d').getImageData(0, 0, w, h).data;
  const at = (x, y) => (y * w + x) * 4;
  const votes = new Map();
  for (let i = 0; i < 400; i++) {
    const t = i / 400;
    const p = i % 4;
    const k = at(
      p === 0 ? (t * w) | 0 : p === 1 ? w - 1 : p === 2 ? (t * w) | 0 : 0,
      p === 0 ? 0 : p === 1 ? (t * h) | 0 : p === 2 ? h - 1 : (t * h) | 0,
    );
    const key = (d[k] << 16) | (d[k + 1] << 8) | d[k + 2];
    votes.set(key, (votes.get(key) || 0) + 1);
  }
  const bg = [...votes].sort((a, b) => b[1] - a[1])[0][0];
  const B = [bg >> 16, (bg >> 8) & 255, bg & 255];
  const ink = k =>
    Math.abs(d[k] - B[0]) + Math.abs(d[k + 1] - B[1]) + Math.abs(d[k + 2] - B[2]) > 36;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (ink(at(x, y))) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? null : { x: x0 / w, y: y0 / h, w: (x1 + 1 - x0) / w, h: (y1 + 1 - y0) / h };
};

const pad = (b, mx, my) => {
  const x = Math.max(0, b.x - mx);
  const y = Math.max(0, b.y - my);
  return { x, y, w: Math.min(1, b.x + b.w + mx) - x, h: Math.min(1, b.y + b.h + my) - y };
};

P.tool({
  id: 'crop-pdf',
  name: 'Crop PDF',
  icon: 'crop',
  desc: 'Trim margins or keep one area of the page',
  keywords: 'trim margins cut white space',
  accept: ['pdf'],
  max: 1,
  action: 'Crop',
  long: 'Cropping hides what is outside the frame, it does not delete it. Anyone can bring it back with a PDF editor. To remove something for good, use Redact PDF.',
  options: [
    {
      id: 'mode',
      type: 'seg',
      label: 'Crop',
      def: 'same',
      choices: [
        ['same', 'Same frame on every page'],
        ['auto', 'Trim white margins'],
      ],
    },
    {
      id: 'margin',
      type: 'number',
      label: 'Space to leave, in mm',
      def: 5,
      min: 0,
      max: 100,
      show: o => o.mode === 'auto',
      help: 'Each page is trimmed to its own content.',
    },
    {
      id: 'shape',
      type: 'select',
      label: 'Shape',
      def: 0,
      choices: [
        [0, 'Free'],
        [0.7071, 'A4 portrait'],
        [1.4142, 'A4 landscape'],
        [1, 'Square'],
      ],
      show: o => o.mode === 'same',
    },
    {
      id: 'which',
      type: 'seg',
      label: 'Pages',
      def: 'all',
      choices: [
        ['all', 'All'],
        ['odd', 'Odd'],
        ['even', 'Even'],
        ['range', 'Some'],
      ],
    },
    {
      id: 'pages',
      type: 'text',
      label: 'These pages',
      def: '',
      placeholder: '1-3, 5',
      help: DC.PAGES_HELP,
      show: o => o.which === 'range',
    },
  ],
  async view(host, files, api) {
    const doc = await P.view(await P.open(files[0], api), { own: true });
    let box = { x: 0.06, y: 0.06, w: 0.88, h: 0.88, cls: 'crop' };
    const size = el('p', { class: 'pdf-hint', 'aria-live': 'polite' });
    let vp = null;
    const mm = () => {
      const w = (box.w * vp.width) / P.MM;
      const h = (box.h * vp.height) / P.MM;
      size.textContent = `Frame: ${w.toFixed(0)} x ${h.toFixed(
        0,
      )} mm. Drag it, pull the handles, or use the arrow keys.`;
    };
    let S = null;
    S = await P.pageStage(host, doc, {
      max: 1,
      draw: false,
      label: () => 'Crop frame',
      onchange: () => {
        box = S.stage.items[0];
        api.changed();
        mm();
      },
      onpage: async i => {
        vp = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
        if (S) {
          S.boxes[i] = [box];
          S.stage.setItems(S.boxes[i]);
          mm();
        }
      },
    });
    const put = b => {
      box = Object.assign({ cls: 'crop' }, b);
      S.boxes[S.page] = [box];
      S.refresh();
      mm();
    };
    const choose = b => {
      put(b);
      api.changed();
    };
    const tools = el(
      'div',
      { class: 'pdf-bar under' },
      P.btn('Fit to content', 'scaling', () => {
        try {
          DC.checkCanvas();
        } catch (error) {
          api.say(error.message);
          return;
        }
        const b = P.content(S.picture);
        if (!b) return DC.toast('This page is empty.');
        choose(pad(b, (5 * P.MM) / vp.width, (5 * P.MM) / vp.height));
      }),
      P.btn('Whole page', 'square', () => choose({ x: 0, y: 0, w: 1, h: 1 })),
    );
    host.append(tools, size);
    put(box);
    const mode = () => {
      S.stage.root.style.opacity = api.opts.mode === 'auto' ? 0.55 : 1;
      S.stage.layer.hidden = api.opts.mode === 'auto';
      tools.hidden = api.opts.mode === 'auto';
      size.hidden = api.opts.mode === 'auto';
    };
    api.onOpts(id => {
      mode();
      if (id === 'shape') {
        const a = Number(api.opts.shape);
        S.stage.setAspect(a || null);
        if (a) put(DC.Stage.fit(vp.width, vp.height, a, 0.9));
        else S.refresh();
      }
    });
    mode();
    return { data: () => ({ box: P.box(box) }), destroy: () => S.destroy() };
  },
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const info = (await P.info(bytes, ctx)).pages;
    const l =
      o.which === 'range'
        ? P.pages(o.pages, info.length, { allowEmpty: false })
        : P.pages(o.which === 'all' ? '' : o.which, info.length);
    const blank = [];
    let steps;
    if (o.mode === 'auto') {
      const doc = await P.view(bytes);
      steps = [];
      try {
        for (const i of l) {
          ctx.progress((steps.length / l.length) * 0.8, `Looking at page ${i + 1}`);
          const c = await P.canvas(doc, i, { maxSide: 900, signal: ctx.signal });
          const b = P.content(c);
          P.free(c);
          if (!b) {
            blank.push(i);
            continue;
          }
          const m = (o.margin ?? 5) * P.MM;
          steps.push({ op: 'crop', pages: [i], box: edges(pad(b, m / info[i].w, m / info[i].h)) });
          await ctx.tick();
        }
      } finally {
        P.close(doc);
      }
      if (blank.length)
        ctx.note(
          P.pageText(blank) +
            (blank.length === 1
              ? ' is empty and was left as it is.'
              : ' are empty and were left as they are.'),
        );
      if (!steps.length) throw new UserError('These pages are empty, there is nothing to trim to.');
    } else {
      const b = o.box;
      if (!b || !(b.w > 0) || !(b.h > 0)) throw new UserError('Draw the frame to keep first.');
      if (b.w > 0.999 && b.h > 0.999)
        throw new UserError('The frame covers the whole page, so there is nothing to crop.');
      steps = [{ op: 'crop', pages: l, box: edges(b) }];
    }
    ctx.progress(0.85, 'Cropping');
    const r = await P.engine('edit', { bytes, steps }, null, P.job(ctx, [bytes]));
    ctx.note(
      'The parts outside the frame are hidden, not deleted. They are still inside the file. Use Redact PDF if they must be gone.',
    );
    return [
      P.out(`${f.stem}-cropped`, r.bytes, `${DC.plural(l.length - blank.length, 'page')} cropped`),
    ];
  },
});

const edges = b => ({ left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h });
