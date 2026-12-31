'use strict';
// Puts items into a PDF.
const DC = window.DC;
const P = (DC.pdf ||= {});
const E = (DC.pdfEdit ||= {});

const picIds = new WeakMap();

let picCount = 0;

const picKey = p => {
  if (!picIds.has(p)) picIds.set(p, `p${++picCount}`);
  return picIds.get(p);
};

/** A picture source as { bytes, kind, width, height }. Prepared ones pass through. */
E.picture = async v =>
  v && v.bytes && v.kind && v.width
    ? v
    : P.picture(
        await P.src(v instanceof Blob && !(v instanceof File) ? new File([v], 'picture') : v),
      );

/** Draw one checked item on an overlay page. Returns the text layout, when there is text. */
E.paint = async (ov, pg, it, pic) => {
  const W = pg.getWidth();
  const H = pg.getHeight();
  const x = it.x * W;
  const y = it.y * H;
  const w = it.w * W;
  const h = it.h * H;
  if (it.type === 'image') {
    pg.drawImage(await ov.image(picKey(pic), pic), {
      x,
      y: H - y - h,
      width: w,
      height: h,
      opacity: it.opacity,
    });
    return null;
  }
  if (it.type !== 'text')
    E.drawShape(ov.L, pg, E.shape(it, w, h), x, y, {
      opacity: it.opacity,
      multiply: it.type === 'highlight',
    });
  if (!E.isText(it)) return null;
  P.color(ov.L, it.color);
  const T = await ov.text();
  const l = E.layout(T, it, w, h);
  E.write(T, pg, l, x, y);
  return l;
};

/** Form fields and comments that are drawn above the page content, as fractions of the page as displayed. */
E.above = async (doc, i) => {
  const page = await doc.getPage(i + 1);
  const vp = page.getViewport({ scale: 1 });
  const out = [];
  for (const a of await page.getAnnotations({ intent: 'display' })) {
    if (
      a.subtype === 'Link' ||
      a.subtype === 'Popup' ||
      !a.hasAppearance ||
      a.annotationFlags & 2 ||
      a.annotationFlags & 32 ||
      !a.rect
    )
      continue;
    const t = vp.transform;
    const at = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
    const r = [...at(a.rect[0], a.rect[1]), ...at(a.rect[2], a.rect[3])];
    const x = Math.min(r[0], r[2]) / vp.width;
    const y = Math.min(r[1], r[3]) / vp.height;
    out.push({
      x,
      y,
      w: Math.abs(r[2] - r[0]) / vp.width,
      h: Math.abs(r[3] - r[1]) / vp.height,
      field: a.subtype === 'Widget',
    });
  }
  return out;
};

const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Stamp items on a copy of the file. The page's own drawing instructions, text and pictures are not touched. -> { bytes, items } */
E.put = async (file, items, ctx) => {
  const bytes = await P.openToChange(file, ctx);
  const info = (await P.info(bytes, ctx)).pages;
  const list = E.check(items, info);
  const ov = await P.overlay();
  const pages = new Map();
  const marks = [];
  const same = new Map();
  const pics = new Map();
  const off = new Set();
  for (const it of list) {
    if (it.type === 'image' && !pics.has(it.image)) pics.set(it.image, await E.picture(it.image));
    (pages.get(it.page) || pages.set(it.page, []).get(it.page)).push(it);
  }
  let k = 0;
  for (const [page, l] of [...pages].sort((a, b) => a[0] - b[0])) {
    const { w: W, h: H } = info[page];
    const key = `${W.toFixed(2)}x${H.toFixed(2)}${JSON.stringify(
      l.map(it =>
        Object.assign({}, it, {
          page: 0,
          id: 0,
          image: it.image ? picKey(pics.get(it.image)) : 0,
        }),
      ),
    )}`; // equal pages share one drawing, so a signature on 300 pages is stored once
    if (!same.has(key)) {
      same.set(key, ov.count);
      const pg = ov.page(W, H);
      for (const it of l) {
        const t = await E.paint(ov, pg, it, pics.get(it.image));
        if (
          t &&
          (it.y * H + t.bottom > H + 1 ||
            it.y * H + t.top < -1 ||
            it.x * W + t.right > W + 1 ||
            it.x * W + t.left < -1)
        )
          off.add(page);
      }
    }
    marks.push({ page, from: same.get(key) });
    if (++k % 10 === 0) {
      ctx.progress(0.1 + (0.5 * k) / pages.size, 'Drawing');
      await ctx.tick();
    }
  }
  const T = list.some(E.isText) ? await ov.text() : null;
  if (T) E.refuse(T.missing);
  const overlay = await ov.bytes();
  if (T) E.refuse(T.missing);
  const doc = await P.view(bytes);
  try {
    const hit = [];
    for (const page of pages.keys()) {
      const top = await E.above(doc, page);
      if (
        top.some(a =>
          pages.get(page).some(it => meet(a, it.h ? it : Object.assign({}, it, { h: 0.01 }))),
        )
      )
        hit.push(page);
    }
    if (hit.length)
      ctx.note(
        `${
          P.pageText(hit) + (hit.length === 1 ? ' has' : ' have')
        } a form field or a comment in the same place as something you added. Fields and comments always show on top, so check that nothing is hidden.`,
      );
  } finally {
    P.close(doc);
  }
  if (off.size)
    ctx.note(`Some text runs over the edge of ${P.pageText(off, 'page')} and is cut off there.`);
  ctx.progress(0.7, 'Saving');
  const r = await P.engine(
    'edit',
    { bytes, steps: [{ op: 'stamp', overlay, items: marks }] },
    null,
    P.job(ctx, [bytes]),
  );
  return { bytes: r.bytes, items: list };
};
