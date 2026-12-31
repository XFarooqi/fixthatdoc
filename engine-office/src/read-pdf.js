// PDF -> DocModel: text positions + drawing operators from pdf.js, rebuilt into paragraphs, headings, lists, tables, images.
import { Warn } from './warn.js';
import { drawingOf } from './pdf/drawing.js';
import { multiply, place, rotation } from './pdf/matrix.js';
import { arrival, pageWithoutText, pictureFile } from './pdf/pictures.js';
import { levelStairs, turnOf } from './pdf/turn.js';
import { countCharacters, textsOf } from './pdf-check.js';
import { withoutCopies } from './pdf-copies.js';
import { readGlyphs, useActualText } from './pdf-glyphs.js';
import { isCutNumber, lines, median, runsOf, segments, textOf } from './pdf-lines.js';
import { pageNumber, takeRunningLines } from './pdf-running.js';
import { borderlessTables, tableBlock } from './pdf-tables.js';
import { words } from './pdf-words.js';
import { isSymbolFont } from './symbol-fonts.js';
import { hasRTL } from './writing.js';
// on: the document is auto-hyphenated (many line ends with '-'), only then are hyphens removed on re-flow. removed: how many
const HY = { on: false, removed: 0 };
const BUL = /^([•●◦○▪■‣⁃·∙◆◇□◻◼☐☑☒❍❏❐❑❒✓✔✗✘✕✖❖➢➤➔►]|[-–*](?=\s))\s*/u,
  /* "-  1,250.00" is a negative amount and "* 500" has a remark: neither is an item of a list */
  SIGN_OF_AMOUNT = /^[-–*]\s+\(?(?:(?:rs\.?|[a-z]{3}|[$€£¥₨₹﷼])\s*)?\p{Nd}/iu,
  NUM = /^(\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5}|[\u0660-\u0669]{1,3})[.)])\s+/;

/**
 * doc: an open pdf.js document. onProgress may return a promise and may throw to stop. checkCanvas is called before pixels are
 * read from a canvas. It throws when a privacy setting of the browser changes them.
 */
export async function readPdf(
  pdfjs,
  doc,
  {
    pageBreaks = true,
    images = true,
    pages,
    onProgress,
    background = false,
    float = false,
    checkCanvas = () => {},
  } = {},
) {
  const out = [];
  const warnings = new Warn();
  const list = pages || [...Array(doc.numPages)].map((_, i) => i + 1);
  const bgs = [];
  const layers = await doc.getOptionalContentConfig();
  const isShown = layer => layers.isVisible(layer);
  for (const n of list) {
    const pg = await doc.getPage(n);
    const read = await readPage(pdfjs, pg, {
      images,
      warnings,
      covered: float,
      checkCanvas,
      isShown,
    });
    out.push({ ...read, no: n });
    if (background) {
      checkCanvas();
      const b = await pageWithoutText(pdfjs, pg, read.turned).catch(e => {
        if (e?.name === 'AbortException') throw e;
        return false;
      });
      if (b === false) warnings.add('background', 1, n);
      bgs.push(b || null);
    }
    pg.cleanup();
    await onProgress?.(out.length / list.length, n);
  }
  const meta = await doc.getMetadata().catch(() => ({}));
  const m = assemble(out, {
    pageBreaks,
    warnings,
    float,
    background,
    checkCanvas,
    pageCount: doc.numPages,
  });
  m.meta = { title: meta.info?.Title || '', author: meta.info?.Author || '' };
  m.warnings = warnings.list();
  m.pages = out;
  if (background) m.backgrounds = bgs;
  return m;
}
function fontObject(page, id) {
  try {
    return page.commonObjs.get(id);
  } catch {
    return null;
  }
}
async function fontsArrive(page, ops, O) {
  const ids = new Set();
  ops.fnArray.forEach((f, i) => {
    if (f === O.setFont) ids.add(ops.argsArray[i][0]);
    if (f === O.setGState)
      for (const [key, value] of ops.argsArray[i][0]) if (key === 'Font') ids.add(value[0]);
  });
  await Promise.all([...ids].map(id => arrival(page, id).catch(() => null)));
}
/** What the page draws, turned so that most of its text runs level: { ...drawing, width, height, view, rotation }. */
function levelDrawing(page, ops, O, isShown) {
  const helpers = { fontOf: id => fontObject(page, id), useActualText, isShown };
  let viewport = page.getViewport({ scale: 1 });
  let view = viewport.transform;
  let drawing = drawingOf(ops, O, view, helpers);
  const { quarter, tilt } = turnOf(drawing.glyphs);
  if (quarter) {
    viewport = page.getViewport({ scale: 1, rotation: (page.rotate + quarter) % 360 });
    view = viewport.transform;
    drawing = drawingOf(ops, O, view, helpers);
  }
  const { width, height } = viewport;
  if (tilt) {
    view = multiply(rotation(-tilt, width / 2, height / 2), view);
    // Pictures stay where they are: in a crooked scan the page is level, and only the text on it is not.
    drawing = { ...drawingOf(ops, O, view, helpers), pictures: drawing.pictures };
  }
  const back = rotation(tilt, width / 2, height / 2);
  const isOnPage = glyph => {
    const [x, y] = place(back, glyph.x, glyph.y);
    return x + glyph.w > 0 && x < width && y > 0 && y - glyph.size < height;
  };
  const glyphs = drawing.glyphs.filter(isOnPage);
  levelStairs(glyphs, width, height);
  return { ...drawing, glyphs, width, height, view, rotation: viewport.rotation };
}
/** Marks the glyphs that a picture was drawn over. */
function markCovered(glyphs, { x, y, w, h, n, isSolid }) {
  for (const glyph of glyphs) {
    const middle = { x: glyph.x + glyph.w / 2, y: glyph.y - glyph.size * 0.35 };
    if (
      glyph.n < n &&
      glyph.x > x &&
      glyph.x + glyph.w < x + w &&
      glyph.y - glyph.size * 0.7 > y &&
      glyph.y < y + h &&
      isSolid((middle.x - x) / w, (middle.y - y) / h)
    )
      glyph.under = true;
  }
}
const isPicture = ({ w, h }) => w >= 6 && h >= 6; // not a line or a dot
/**
 * Is the page a scan with a text layer? Its pictures show the same words as the text, so they cannot lie behind it once the text
 * is visible. A scan can consist of several pictures, for example strips.
 */
function isReadScan(glyphs, { pictures, width, height }) {
  const letters = glyphs.filter(({ sp }) => !sp);
  const unseen = letters.filter(({ isUnseen }) => isUnseen);
  const area = pictures.filter(isPicture).reduce((sum, { w, h }) => sum + w * h, 0);
  return unseen.length > letters.length / 2 && area >= (width * height) / 2;
}
/** The pictures of a page as files. */
async function filesOf(page, drawing, { warnings, covered, checkCanvas }) {
  const found = [];
  if (drawing.pictures.some(isPicture)) checkCanvas();
  for (const { image, n, matrix, x, y, w, h } of drawing.pictures.filter(isPicture)) {
    try {
      const pixels = typeof image === 'string' ? await arrival(page, image) : image;
      const file = await pictureFile(pixels, matrix);
      if (!file) continue;
      const { data, mime, isSolid } = file;
      found.push({ x, y, w, h, data, mime });
      if (covered && w * h < drawing.width * drawing.height * 0.5)
        markCovered(drawing.glyphs, { x, y, w, h, n, isSolid });
    } catch {
      warnings.add('images');
    }
  }
  return found;
}
async function readPage(P, page, { images, warnings, covered, checkCanvas, isShown }) {
  const O = P.OPS;
  const ops = await page.getOperatorList();
  await fontsArrive(page, ops, O);
  const drawing = levelDrawing(page, ops, O, isShown);
  warnings.add('hidden', drawing.hidden, page.pageNumber);
  const { width, height, view, across: H, down: VL, areas: fills, strokes, dots } = drawing;
  let { other } = drawing;
  const imgs = images ? await filesOf(page, drawing, { warnings, covered, checkCanvas }) : [];
  const big = Math.max(0, ...drawing.pictures.filter(isPicture).map(({ w, h }) => w * h));
  const FAM = [
    [/^(cmtt|cmsltt|cmitt|nimbusmonl|courier|lmmono)/i, 'Courier New'],
    [/^(cmss|nimbussanl|helvetica|lmsans)/i, 'Arial'],
    [/^(cm[a-z]*\d+$|nimbusrom|times|lmroman|sfrm)/i, 'Times New Roman'],
    [/^simsun/i, 'SimSun'],
    [/^simhei/i, 'SimHei'],
    [/^ms-?gothic/i, 'MS Gothic'],
    [/^ms-?mincho/i, 'MS Mincho'],
    [/^p?mingliu/i, 'PMingLiU'],
    [/^pingfangsc/i, 'PingFang SC'],
    [/^symbol/i, 'Arial'],
  ];
  const fonts = {};
  const fontOf = id =>
    (fonts[id] ||= (() => {
      let f;
      try {
        f = page.commonObjs.get(id);
      } catch {
        // The font never arrived. Its name then tells nothing.
      }
      const raw = (f?.name || '').replace(/^[A-Z]{6}\+/, '');
      const fam =
        raw
          .replace(
            /[-,]?(Bold|Italic|Oblique|Regular|Roman|Medium|SemiBold|Semibold|Light|Black|Heavy|BoldMT|ItalicMT|BoldItalicMT|MT|PSMT|PS)+(?=$|-|,)/g,
            '',
          )
          .replace(/[-,]+$/, '')
          .replace(/([a-z])([A-Z])/g, '$1 $2') ||
        (f?.isMonospace ? 'Courier New' : f?.isSerifFont ? 'Times New Roman' : 'Calibri');
      const known = FAM.find(([q]) => q.test(raw))?.[1];
      return {
        b:
          /bold|black|heavy|demi|medi$|medi(ital|obli)|^cm(bx|b\d|ssbx)/i.test(raw) ||
          !!f?.black ||
          !!f?.bold,
        serif: !!f?.isSerifFont,
        mono: !!f?.isMonospace,
        i: /ital|obli|slant|^cm(ti|sl|bxti|bxsl|itt)/i.test(raw) || !!f?.italic,
        name:
          (isSymbolFont(raw) && 'Arial') || // its signs are normal characters by now
          known ||
          {
            Carlito: 'Calibri',
            Arimo: 'Arial',
            'Liberation Sans': 'Arial',
            Tinos: 'Times New Roman',
            'Liberation Serif': 'Times New Roman',
            Cousine: 'Courier New',
            'Liberation Mono': 'Courier New',
            'Times New': 'Times New Roman',
            'Noto Naskh Arabic': 'Arial',
            'Noto Nastaliq Urdu': 'Urdu Typesetting',
          }[fam] ||
          fam,
      };
    })());
  const read = readGlyphs(withoutCopies(drawing.glyphs), id => fontObject(page, id));
  const visible = read.glyphs.filter(g => !g.sp).length;
  const unreadable = read.unknown > visible / 2;
  if (unreadable) warnings.add('nocodes', 1, page.pageNumber);
  else
    for (const kind of ['unknown', 'marks', 'guessed'])
      warnings.add(kind, read[kind], page.pageNumber);
  // From here on every character has to end up in the result, or in what the user is told.
  const shown = unreadable ? [] : read.glyphs;
  warnings.add('rotated', shown.filter(g => g.rot && !g.sp).length, page.pageNumber);
  const leftOut = shown.filter(g => g.rot || g.under); // under: a picture lies on it
  const items = words(
    shown.filter(g => !g.rot && !g.under),
    fontOf,
  );
  const count = glyphs => countCharacters(glyphs.map(g => g.u));
  const lost = count(shown) - count(leftOut) - countCharacters(items.map(i => i.str));
  // LaTeX draws the underscore as a short line between two words
  for (const h of [...H, ...strokes]) {
    const w = h.b - h.a;
    if (w > 9 || h.w > 1.2) continue;
    const near = items.filter(
      i => h.y > i.y - i.size * 0.08 && h.y - i.y < i.size * 0.28 && w < i.size * 0.8,
    );
    const l = near.find(i => Math.abs(i.x + i.w - h.a) < i.size * 0.22),
      q = near.find(i => Math.abs(i.x - h.b) < i.size * 0.22);
    if (l && q && l !== q) {
      items.push({
        str: '_',
        x: l.x + l.w,
        y: l.y,
        w: Math.max(0.1, q.x - l.x - l.w),
        size: l.size,
        f: l.f,
        c: l.c,
      });
      q.spaceAt = undefined;
    }
  }
  for (const d of dots) {
    const cy = (d.y0 + d.y1) / 2,
      on = items.filter(i => cy < i.y + 1 && cy > i.y - i.size * 0.85);
    const r = on.filter(i => i.x > d.x1).sort((a, b) => a.x - b.x)[0];
    if (
      r &&
      r.x - d.x1 > 2 &&
      r.x - d.x1 < 34 &&
      d.x1 - d.x0 < r.size * 0.7 &&
      !on.some(i => i.x < d.x1 && i.x + i.w > d.x0 - 50)
    ) {
      items.push({
        str: '•',
        x: d.x0,
        y: r.y,
        w: d.x1 - d.x0,
        size: r.size,
        f: { ...r.f, b: false, i: false },
        c: r.c,
      });
      d.used = true;
    } else other++;
  }
  for (const it of items)
    it.u = H.some(
      h =>
        h.w < 2 &&
        h.y > it.y &&
        h.y - it.y < it.size * 0.28 &&
        h.a < it.x + 1 + it.w * 0.2 &&
        h.b > it.x + it.w * 0.8 &&
        h.b - h.a < it.w * 9 + 60 &&
        !VL.some(v => Math.abs(v.x - h.a) < 2 && v.b > h.y - 3 && v.a < h.y + 3),
    );
  // highlighting: a coloured box that ends exactly where some words of one line start and end
  for (const f of fills) {
    const h = f.y1 - f.y0;
    if (f.c === 'FFFFFF') continue;
    const on = items.filter(
      i =>
        i.x + i.w / 2 > f.x0 &&
        i.x + i.w / 2 < f.x1 &&
        i.y - i.size * 0.3 > f.y0 &&
        i.y - i.size * 0.3 < f.y1,
    );
    if (
      on.length &&
      on.every(i => h > i.size * 0.8 && h < i.size * 1.7) &&
      Math.abs(Math.min(...on.map(i => i.x)) - f.x0) < 1.5 &&
      Math.abs(Math.max(...on.map(i => i.x + i.w)) - f.x1) < on[0].size * 0.35
    )
      for (const i of on) i.hl = f.c;
  }
  const ann = await page.getAnnotations().catch(() => []);
  for (const a of ann)
    if (a.subtype === 'Link' && a.url) {
      const [p, q] = [place(view, a.rect[0], a.rect[1]), place(view, a.rect[2], a.rect[3])];
      for (const it of items) {
        const cx = it.x + it.w / 2,
          cy = it.y - it.size * 0.3;
        if (
          cx > Math.min(p[0], q[0]) &&
          cx < Math.max(p[0], q[0]) &&
          cy > Math.min(p[1], q[1]) - 1 &&
          cy < Math.max(p[1], q[1]) + 1
        )
          it.href = a.url;
      }
    }
  if (other > 60) warnings.add('vector', 1, page.pageNumber);
  const { rotation: turned } = drawing;
  const isScan = isReadScan(shown, drawing);
  return {
    w: width,
    h: height,
    turned,
    items,
    H,
    VL,
    fills,
    imgs: isScan ? [] : imgs,
    scans: isScan ? imgs.sort((a, b) => a.y - b.y) : [],
    isReadScan: isScan,
    big,
    lost,
    unreadable,
  };
}
// ---- ruled tables
function ruled(pg) {
  const tol = 2.5;
  const seen1 = (l, x, y) =>
    l.c !== 'FFFFFF' ||
    pg.fills.some(
      f => f.c !== 'FFFFFF' && f.x0 - 1 <= x && f.x1 + 1 >= x && f.y0 - 1 <= y && f.y1 + 1 >= y,
    );
  /* white lines only count on a coloured area */ const mergeL = (a, k) => {
    const o = [];
    for (const l of [...a].sort((p, q) => p[k] - q[k] || p.a - q.a)) {
      const m = o.find(q => Math.abs(q[k] - l[k]) < 1.6 && l.a <= q.b + 3 && l.b >= q.a - 3);
      if (m) {
        m.a = Math.min(m.a, l.a);
        m.b = Math.max(m.b, l.b);
      } else o.push({ ...l });
    }
    return o;
  };
  const h = mergeL(
      pg.H.filter(l => l.y > 1 && l.y < pg.h - 1 && seen1(l, (l.a + l.b) / 2, l.y)),
      'y',
    ),
    v = mergeL(
      pg.VL.filter(l => l.x > 1 && l.x < pg.w - 1 && seen1(l, l.x, (l.a + l.b) / 2)),
      'x',
    );
  const all = [...h.map(l => ({ h: 1, l })), ...v.map(l => ({ h: 0, l }))];
  const par = all.map((_, i) => i);
  const find = i => (par[i] === i ? i : (par[i] = find(par[i])));
  for (let i = 0; i < h.length; i++)
    for (let j = 0; j < v.length; j++)
      if (
        v[j].x >= h[i].a - tol &&
        v[j].x <= h[i].b + tol &&
        h[i].y >= v[j].a - tol &&
        h[i].y <= v[j].b + tol
      )
        par[find(i)] = find(h.length + j);
  const comp = {};
  all.forEach((x, i) => (comp[find(i)] ||= []).push(x));
  const uniq = a => {
    const o = [];
    for (const x of a.sort((p, q) => p - q)) if (!o.length || x - o[o.length - 1] > 3) o.push(x);
    return o;
  };
  const tabs = [];
  for (const c of Object.values(comp)) {
    const hs = c.filter(x => x.h).map(x => x.l),
      vs = c.filter(x => !x.h).map(x => x.l);
    if (hs.length < 2 || vs.length < 2) continue;
    const X = uniq(vs.map(l => l.x)),
      Y = uniq(hs.map(l => l.y));
    const nc = X.length - 1,
      nr = Y.length - 1;
    if (nc < 1 || nr < 1 || nc * nr < 2) continue;
    const hasV = (x, a, b) =>
        vs.some(
          l => Math.abs(l.x - x) < tol && Math.min(l.b, b) - Math.max(l.a, a) > (b - a) * 0.6,
        ),
      hasH = (y, a, b) =>
        hs.some(
          l => Math.abs(l.y - y) < tol && Math.min(l.b, b) - Math.max(l.a, a) > (b - a) * 0.6,
        );
    const seen = {},
      rows = [];
    for (let r = 0; r < nr; r++) {
      const cells = [];
      for (let k = 0; k < nc; k++) {
        if (seen[r + ',' + k]) continue;
        let cs = 1,
          rs = 1;
        while (k + cs < nc && !hasV(X[k + cs], Y[r], Y[r + 1])) cs++;
        while (r + rs < nr && !hasH(Y[r + rs], X[k], X[k + cs])) rs++;
        for (let a = 0; a < rs; a++) for (let b = 0; b < cs; b++) seen[r + a + ',' + (k + b)] = 1;
        const box = { x0: X[k], x1: X[k + cs], y0: Y[r], y1: Y[r + rs] };
        const mx = (box.x0 + box.x1) / 2,
          my = (box.y0 + box.y1) / 2;
        const f = pg.fills
          .filter(
            f =>
              f.x0 <= mx &&
              f.x1 >= mx &&
              f.y0 <= my &&
              f.y1 >= my &&
              f.c !== 'FFFFFF' &&
              f.x1 - f.x0 < (box.x1 - box.x0) * 12,
          )
          .pop();
        cells.push({ box, colspan: cs, rowspan: rs, shade: f?.c, items: [] });
      }
      rows.push({ cells });
    }
    {
      const inside = pg.items.filter(
        it =>
          it.x + it.w / 2 > X[0] &&
          it.x + it.w / 2 < X[nc] &&
          it.y - it.size * 0.3 > Y[0] &&
          it.y - it.size * 0.3 < Y[nr],
      );
      let cut = 0,
        all = 0;
      for (const l of lines(inside))
        for (const s of segments(l, 0.6)) {
          all++;
          const y = s.y - s.size * 0.3;
          if (
            vs.some(
              q => q.a < y && q.b > y && q.x > s.x0 + s.size * 0.4 && q.x < s.x1 - s.size * 0.4,
            )
          )
            cut++;
        }
      if (cut > 1 && cut > all * 0.08) continue;
    }
    const b = { w: Math.max(0.5, median(hs.map(l => l.w)) || 0.5), color: hs[0].c || '000000' };
    tabs.push({
      x0: X[0],
      x1: X[nc],
      y0: Y[0],
      y1: Y[nr],
      cols: X.slice(1).map((x, i) => x - X[i]),
      rows,
      border: b,
    });
  }
  tabs.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
  return tabs.filter(
    (t, i) =>
      !tabs
        .slice(0, i)
        .some(o => t.x0 >= o.x0 - 2 && t.x1 <= o.x1 + 2 && t.y0 >= o.y0 - 2 && t.y1 <= o.y1 + 2),
  );
}

// ---- lines -> paragraphs
function paragraphs(segs, x0, x1, body, own, near) {
  const ob = s => (near || []).filter(q => s.y > q.y - 2 && s.y - s.size * 0.8 < q.y + q.h + 6);
  const LX = (s, a) =>
      Math.max(
        a,
        ...ob(s)
          .filter(q => q.x + q.w <= s.x0 + 2 && q.x + q.w > a)
          .map(q => (s.x0 - q.x - q.w < 30 ? s.x0 : q.x + q.w)),
      ),
    RX = (s, a) =>
      Math.min(
        a,
        ...ob(s)
          .filter(q => q.x >= s.x1 - 2)
          .map(q => q.x),
      );
  const ex = own || [x0, x1],
    W0 = ex[1] - ex[0];
  /* own: where the text of this page really ends */ const out = [];
  let cur = null;
  const lh =
    median(
      segs
        .slice(1)
        .map((s, i) => s.y - segs[i].y)
        .filter((d, i) => d > 0 && d < segs[i + 1].size * 2.2),
    ) || body * 1.3;
  for (const s of segs) {
    const r = runsOf(s);
    const t = textOf(s);
    const sign = BUL.exec(t)?.[0],
      bul = Boolean(sign),
      num = !bul && NUM.test(t);
    let join = false;
    if (cur) {
      const p = cur.last;
      const d = s.y - p.y;
      const full = cur.rtl
        ? p.x0 - LX(p, ex[0]) < Math.max(40, W0 * 0.18)
        : RX(p, ex[1]) - p.x1 < Math.max(40, W0 * 0.18);
      const sameSize = Math.abs(s.size - p.size) < 0.6;
      const styl =
        !!r[0].b === !!cur.runs[cur.runs.length - 1].b ||
        cur.lines.length > 1 ||
        !cur.runs.every(q => q.b);
      const cent = Math.abs((s.x0 + s.x1) / 2 - (p.x0 + p.x1) / 2) < 3 && s.x0 - x0 > 20;
      const eg = q => (cur.rtl ? RX(q, x1) - q.x1 : q.x0 - LX(q, x0));
      const edge = eg(s),
        first = eg(cur.lines[0]),
        hang = cur.lines.length > 1 ? eg(p) : null;
      const indentOk =
        cent ||
        (hang === null
          ? edge <= first + 1.5 || (cur.li && edge > first)
          : Math.abs(edge - hang) < 4);
      const tall = /nast|urdu|noori/i.test(r[0].font || '');
      join =
        d > 0 &&
        d < (tall ? s.size * 3.3 : Math.min(lh * 1.28, s.size * (cent && !full ? 1.65 : 2.1))) &&
        sameSize &&
        styl &&
        (full || cent) &&
        !bul &&
        !(num && (cur.li || !full || edge <= first + 1)) &&
        indentOk &&
        s.rtl === cur.rtl;
    }
    if (join) {
      const l = cur.runs[cur.runs.length - 1];
      if (/[A-Za-z]-$/.test(l.x) && /^[a-z]/.test(t)) {
        if (HY.on) {
          l.x = l.x.slice(0, -1);
          HY.removed++;
        }
      } else if (!/\s$/.test(l.x) && !isCutNumber(l.x, t)) l.x += ' ';
      for (const q of r) {
        const z = cur.runs[cur.runs.length - 1];
        if (
          ['font', 'b', 'i', 'u', 'color', 'href', 'sup', 'sub'].every(k => z[k] === q[k]) &&
          Math.abs(z.size - q.size) < 0.3
        )
          z.x += q.x;
        else cur.runs.push({ ...q });
      }
      cur.lines.push(s);
      cur.last = s;
    } else {
      if (cur) out.push(cur);
      cur = {
        runs: r.map(q => ({ ...q })),
        lines: [s],
        last: s,
        rtl: s.rtl,
        li: bul ? 'b' : num ? 'n' : null,
        isText: SIGN_OF_AMOUNT.test(t) || sign === t, // a cell that holds only a tick
        y0: s.y - s.size,
        size: s.size,
      };
    }
    cur.y1 = s.y + s.size * 0.25;
  }
  if (cur) out.push(cur);
  return out.map(p => {
    const L = p.lines;
    const l = Math.min(...L.map(s => s.x0)) - x0,
      r = x1 - Math.max(...L.map(s => s.x1));
    const W = x1 - x0;
    let align = 'start';
    const cent =
      L.every(s => Math.abs(s.x0 - x0 - (x1 - s.x1)) < Math.max(4, W * 0.015)) && l > W * 0.04;
    if (cent) align = 'center';
    else if (!p.rtl && r < 3 && l > W * 0.3 && L.every(s => x1 - s.x1 < 3)) align = 'end';
    else if (p.rtl && l < 3 && r > W * 0.3) align = 'end';
    else if (
      L.length > 2 &&
      L.slice(0, -1).every(s => s.x0 - x0 - l < 6 + (s === L[0] ? 40 : 0) && x1 - s.x1 - r < 2.5) &&
      L.slice(0, -1).some(s => x1 - s.x1 < 2.5)
    )
      align = 'justify';
    const b = {
      t: 'p',
      runs: p.runs,
      rtl: p.rtl,
      align,
      _box: { x0: x0 + l, x1: x1 - r, y0: p.y0, y1: p.y1 + 2, n: L.length },
      _y0: p.y0,
      _y1: p.y1,
      _size: p.size,
      _x0: x0,
      _lh: L.length > 1 ? median(L.slice(1).map((s, i) => s.y - L[i].y)) : 0,
    };
    const e = i => (p.rtl ? RX(L[i], x1) - L[i].x1 : L[i].x0 - LX(L[i], x0));
    if (align === 'start' || align === 'justify') {
      const m = L.length > 1 ? Math.min(...L.slice(1).map((_, i) => e(i + 1))) : e(0);
      b.indS = Math.max(0, m);
      b.first = L.length > 1 ? e(0) - m : 0;
      if (Math.abs(b.first) < 2) b.first = 0;
      if (b.indS < 2) b.indS = 0;
    }
    if (p.li && !p.isText) b._li = p.li;
    return b;
  });
}
const listValue = v => {
  const n = parseInt(
    v.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)),
    10,
  );
  if (n) return n;
  const t = v.toLowerCase();
  if (/^[ivx]+$/.test(v)) {
    const R = { i: 1, v: 5, x: 10 };
    return [...t].reduce((a, c, i) => a + (R[t[i + 1]] > R[c] ? -R[c] : R[c]), 0);
  }
  return /^[a-z]$/.test(t) ? t.charCodeAt(0) - 96 : 1;
};
function listify(p) {
  const full = p.runs.map(r => r.x).join('');
  const m = (p._li === 'b' ? BUL : NUM).exec(full);
  if (!m) return;
  let n = m[0].length;
  const st = { ...p.runs[0] };
  delete st.x;
  while (n > 0 && p.runs.length) {
    const r = p.runs[0];
    if (r.x.length <= n) {
      n -= r.x.length;
      p.runs.shift();
    } else {
      r.x = r.x.slice(n);
      n = 0;
    }
  }
  if (!p.runs.length) p.runs.push({ ...st, x: '' });
  const bullet = p._li === 'b';
  const v = m[1].replace(/[().]/g, '');
  p.list = {
    text: m[1],
    bullet,
    value: listValue(v),
    fmt: bullet
      ? 'bullet'
      : /^\d|[٠-٩]/.test(v)
        ? 'decimal'
        : /^[ivx]+$/.test(v)
          ? 'lowerRoman'
          : /^[a-z]/.test(v)
            ? 'lowerLetter'
            : 'upperLetter',
    style: { size: st.size, color: st.color },
    level: 0,
  };
  p._ind = p.first < 0 ? p.indS + p.first : p.indS;
}

/** The bullets that every list can have. All others, such as a tick or an empty box, say something. */
const PLAIN_BULLET = /^[•●◦○▪■◼◆◇‣⁃·∙*–-]$/;
const FILLED = /[●•■▪◼◆]/;
const EMPTY = /[○◦❍□◻☐❏❐❑❒◇]/;
/** Decides which signs stay in the lists of one level. ● beside ○ is no bullet either: one is chosen and the other is not. */
function keepSigns(lists) {
  const bullets = lists.filter(list => list.bullet);
  const signs = bullets.map(({ text }) => text).join('');
  const isChoice = FILLED.test(signs) && EMPTY.test(signs);
  for (const list of bullets)
    if (isChoice || !PLAIN_BULLET.test(list.text)) list.isSign = true;
    else list.text = '•';
}

function splitRow(row, bd) {
  const C = row.cells.map(c => lines(c.items).sort((a, b) => a.y - b.y));
  if (
    row.cells.length < 2 ||
    row.cells.some(c => c.rowspan > 1) ||
    C.filter(l => l.length > 2).length < 2
  )
    return [row];
  const sz = median(C.flat().map(l => l.size)),
    ys = [];
  for (const y of C.flat()
    .map(l => l.y)
    .sort((a, b) => a - b))
    if (!ys.length || y - ys[ys.length - 1] > sz * 0.45) ys.push(y);
  const at = y => ys.findIndex(q => Math.abs(q - y) <= sz * 0.45);
  const n = ys.map((_, i) => C.filter(L => L.some(l => at(l.y) === i)).length);
  // the key column: short entries (not running text), each with something beside it
  const wd = l => {
    const s = segments(l, 1e3)[0];
    return s.x1 - s.x0;
  };
  const key = C.findIndex(L => {
    if (L.length < 3) return false;
    const w = L.map(wd),
      m = Math.max(...w);
    return (
      L.filter(l => n[at(l.y)] > 1).length >= L.length * 0.8 &&
      w.slice(0, -1).filter(q => q > m * 0.82).length < (w.length - 1) * 0.55
    );
  });
  if (key < 0) return [row];
  const starts = C[key].map(l => at(l.y));
  if (starts[0] > 0) starts[0] = 0;
  const of = i => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1] <= i) k++;
    return k;
  };
  return starts.map((_, k) => ({
    cells: row.cells.map((c, ci) => ({
      ...c,
      items: C[ci].filter(l => of(at(l.y)) === k).flatMap(l => l.items),
      borders: { l: bd, r: bd, t: k ? null : bd, b: k === starts.length - 1 ? bd : null },
    })),
  }));
}
const light = c => {
  if (!c) return false;
  const v = parseInt(c, 16);
  return (v >> 16) * 0.3 + ((v >> 8) & 255) * 0.59 + (v & 255) * 0.11 > 190;
};
const segBox = s => ({
  runs: runsOf(s),
  rtl: s.rtl,
  x0: s.x0,
  x1: s.x1,
  y0: s.y - s.size,
  y1: s.y + s.size * 0.3,
});
/** The places of the columns of a ruled table, from left to right. */
function columnsOf({ x0, cols }) {
  let left = x0;
  return cols.map(width => ({ x0: left, x1: (left += width) }));
}
export function layoutPage(pg, body, frame) {
  // -> ordered blocks with _y0/_y1
  const tabs = ruled(pg);
  let free = pg.items.slice();
  for (const t of tabs) {
    free = free.filter(it => {
      const cx = it.x + it.w / 2,
        cy = it.y - it.size * 0.3;
      if (cx < t.x0 - 1 || cx > t.x1 + 1 || cy < t.y0 - 1 || cy > t.y1 + 1) return true;
      const c = t.rows
        .flatMap(r => r.cells)
        .find(
          c => cx >= c.box.x0 - 1 && cx <= c.box.x1 + 1 && cy >= c.box.y0 - 1 && cy <= c.box.y1 + 1,
        );
      if (!c) return true;
      c.items.push(it);
      return false;
    });
  }
  const els = [];
  const bd = b => ({ t: b, b, l: b, r: b });
  for (const t of tabs) {
    if (!t.rows.some(r => r.cells.some(c => c.items.length))) continue;
    t.rows = t.rows.flatMap(r => splitRow(r, t.border));
    const rows = t.rows.map(r => ({
      cells: r.cells.map(c => {
        const pad = Math.min(5.4, (c.box.x1 - c.box.x0) * 0.1);
        const sg = lines(c.items).flatMap(l => {
          const s = segments(l, 1e3)[0];
          return s ? [s] : [];
        });
        let ps = paragraphs(sg, c.box.x0 + pad, c.box.x1 - pad, body);
        ps.forEach(p => {
          if (p._li) listify(p);
          p.before = 0;
          p.after = 0;
          if (p.align !== 'center' && p.align !== 'end') p.indS = p.list ? p.indS : 0;
          if (!p.list) p.first = 0;
        });
        keepSigns(ps.flatMap(p => p.list ?? []));
        if (!ps.length) ps = [{ t: 'p', runs: [], markSize: body }];
        return {
          blocks: ps,
          colspan: c.colspan,
          rowspan: c.rowspan,
          shade: c.shade,
          borders: c.borders,
          valign: c.borders ? undefined : 'middle',
        };
      }),
      minH: undefined,
    }));
    const rt =
      rows.flatMap(r => r.cells).filter(c => c.blocks.some(b => b.rtl)).length >
      rows.flatMap(r => r.cells).length / 2;
    if (rt) rows.forEach(r => r.cells.reverse());
    els.push({
      t: 'table',
      _cells: t.rows.flatMap(r =>
        r.cells.flatMap(c => lines(c.items).map(l => segBox(segments(l, 1e3)[0]))),
      ),
      cols: rt ? [...t.cols].reverse() : t.cols,
      rows,
      rtl: rt,
      borders: bd(t.border),
      columns: columnsOf(t),
      _y0: t.y0,
      _y1: t.y1,
      _x0: t.x0,
      _x1: t.x1,
    });
    if (
      rows.length > 1 &&
      rows[0].cells.every(c => c.blocks.every(b => b.runs.every(r => r.b || !r.x.trim())))
    )
      rows[0].header = true;
  }
  const over = q =>
    pg.items.filter(
      it =>
        it.x + it.w / 2 > q.x &&
        it.x + it.w / 2 < q.x + q.w &&
        it.y - it.size * 0.3 > q.y &&
        it.y - it.size * 0.3 < q.y + q.h,
    );
  pg.behind = pg.imgs.filter(im => over(im).length > 2);
  for (const f of pg.fills) {
    const q = { x: f.x0, y: f.y0, w: f.x1 - f.x0, h: f.y1 - f.y0 };
    if (
      f.c !== 'FFFFFF' &&
      !tabs.some(
        t => f.x0 >= t.x0 - 3 && f.x1 <= t.x1 + 3 && f.y0 >= t.y0 - 3 && f.y1 <= t.y1 + 3,
      ) &&
      over(q).some(it => light(it.c) && !light(f.c))
    )
      pg.behind.push({ ...q, plain: f.c });
  }
  for (const it of pg.items)
    if (light(it.c)) {
      const cx = it.x + it.w / 2,
        cy = it.y - it.size * 0.3;
      if (
        !pg.imgs.some(q => cx > q.x && cx < q.x + q.w && cy > q.y && cy < q.y + q.h) &&
        !pg.fills.some(f => !light(f.c) && cx > f.x0 && cx < f.x1 && cy > f.y0 && cy < f.y1)
      )
        delete it.c;
    } // white text whose dark ground is not carried over must not vanish
  pg.beside = pg.imgs.filter(
    im =>
      !pg.behind.includes(im) &&
      im.h > 40 &&
      im.w < pg.w * 0.7 &&
      lines(
        pg.items.filter(
          it =>
            it.y > im.y + 2 &&
            it.y - it.size * 0.7 < im.y + im.h &&
            (it.x > im.x + im.w - 2 || it.x + it.w < im.x + 2) &&
            !tabs.some(t => it.y > t.y0 && it.y < t.y1),
        ),
      ).filter(l => l.items.reduce((a, i) => a + i.str.length, 0) > 18).length > 3,
  );
  if (pg.floats) {
    pg.behind.push(...pg.beside.map(q => ({ ...q, beside: true })));
  }
  pg.icons = pg.imgs.filter(im => {
    if (im.h > 34 || im.w > 90 || pg.behind.includes(im)) return false;
    const it = free.find(
      it =>
        !it.img &&
        im.h < it.size * 2.6 &&
        it.y - it.size * 0.35 > im.y &&
        it.y - it.size * 0.35 < im.y + im.h &&
        Math.min(Math.abs(it.x - im.x - im.w), Math.abs(im.x - it.x - it.w)) < it.size,
    );
    if (it) free.push({ str: '', x: im.x, y: it.y, w: im.w, size: it.size, f: it.f, img: im });
    return !!it;
  });
  for (const im of pg.imgs)
    if (!pg.behind.includes(im) && !pg.icons.includes(im) && !(pg.floats && pg.beside.includes(im)))
      els.push({
        t: 'p',
        runs: [{ img: { data: im.data, mime: im.mime, w: im.w, h: im.h } }],
        align: Math.abs(im.x - (pg.w - im.x - im.w)) < 6 && im.x > 80 ? 'center' : 'start',
        _y0: im.y,
        _y1: im.y + im.h,
        _x0: im.x,
        _x1: im.x + im.w,
        _img: true,
        _beside: pg.beside.includes(im),
      });
  {
    const row = els.filter(e => e._img && !e._beside).sort((a, b) => a._x0 - b._x0);
    for (let i = 0; i < row.length; i++) {
      const a = row[i];
      if (a._gone) continue;
      for (let j = i + 1; j < row.length; j++) {
        const b = row[j];
        if (
          !b._gone &&
          b._x0 > a._x1 - 2 &&
          Math.min(a._y1, b._y1) - Math.max(a._y0, b._y0) >
            0.6 * Math.max(a._y1 - a._y0, b._y1 - b._y0)
        ) {
          a.runs.push({ x: ' ', size: 6 }, ...b.runs);
          a._x1 = b._x1;
          a._y0 = Math.min(a._y0, b._y0);
          a._y1 = Math.max(a._y1, b._y1);
          b._gone = true;
        }
      }
    }
    for (let i = els.length - 1; i >= 0; i--) if (els[i]._gone) els.splice(i, 1);
  }
  const L = lines(free)
    .map(l => ({ ...l, segs: segments(l) }))
    .sort((a, b) => a.y - b.y);
  const mxs = free.length
    ? [Math.min(...free.map(i => i.x)), Math.max(...free.map(i => i.x + i.w))]
    : [56, pg.w - 56];
  const bx = els.reduce(
    (a, e) => [Math.min(a[0], e._x0 ?? a[0]), Math.max(a[1], e._x1 ?? a[1])],
    frame ? [Math.min(frame[0], mxs[0]), Math.max(frame[1], mxs[1])] : mxs,
  );
  // two-column prose: a gutter that at least 5 consecutive line pairs respect
  const used = new Set();
  const mid = pg.w / 2;
  for (let i = 0; i < L.length; i++) {
    if (used.has(L[i])) continue;
    let j = i,
      ga = -1e9,
      gb = 1e9,
      both = 0;
    const run = [];
    for (; j < L.length; j++) {
      const l = L[j];
      const lf = l.segs.filter(s => s.x1 < mid + pg.w * 0.12 && (s.x0 + s.x1) / 2 < mid),
        rt = l.segs.filter(s => s.x0 > mid - pg.w * 0.12 && (s.x0 + s.x1) / 2 > mid);
      if (lf.length + rt.length !== l.segs.length || lf.length > 1 || rt.length > 1) break;
      const a = Math.max(ga, ...lf.map(s => s.x1)),
        b = Math.min(gb, ...rt.map(s => s.x0));
      if (b - a < 8) break;
      ga = a;
      gb = b;
      if (lf.length && rt.length) both++;
      run.push(l);
    }
    const chars = median(run.flatMap(l => l.segs.map(s => textOf(s).length)));
    if (both >= 5 && chars > 22) {
      run.forEach(l => used.add(l));
      const Lf = run.flatMap(l => l.segs.filter(s => s.x1 <= ga + 0.1)),
        Rt = run.flatMap(l => l.segs.filter(s => s.x0 >= gb - 0.1));
      const rtlc = Lf.concat(Rt).filter(s => s.rtl).length > (Lf.length + Rt.length) / 2;
      const pair = rtlc ? [Rt, Lf] : [Lf, Rt];
      const y0 = run[0].y - run[0].size;
      let off = 0;
      for (const c of pair) {
        const ps = paragraphs(
          c,
          Math.min(...c.map(s => s.x0)),
          Math.max(...c.map(s => s.x1)),
          body,
        );
        ps.forEach((p, k) => {
          p._sort = y0 + off + k * 1e-4;
          p._col = true;
        });
        els.push(...ps);
        off += 0.05;
      }
      i = j - 1;
    }
  }
  const rest = L.filter(l => !used.has(l));
  const inT = new Set();
  for (const table of borderlessTables(rest)) {
    table.lines.forEach(line => inT.add(line));
    els.push({ ...tableBlock(table), _cells: table.lines.flatMap(line => line.segs.map(segBox)) });
  }
  const breaks = els.filter(e => !e._col && !e._beside).map(e => e._y0);
  let grp = [];
  const flushG = () => {
    if (grp.length) els.push(...paragraphs(grp, bx[0], bx[1], body, mxs, pg.beside));
    grp = [];
  };
  for (const l of rest) {
    if (inT.has(l)) {
      flushG();
      continue;
    }
    if (grp.length && breaks.some(b => b > grp[grp.length - 1].y - 2 && b < l.y)) flushG();
    if (l.segs.length === 1) grp.push(l.segs[0]);
    else {
      const s0 = {
        x0: l.segs[0].x0,
        x1: l.segs[l.segs.length - 1].x1,
        y: l.y,
        size: l.size,
        items: l.items.slice().sort((a, b) => a.x - b.x),
      };
      textOf(l.segs[0]);
      const rt =
        l.segs.filter(s => {
          textOf(s);
          return s.rtl;
        }).length *
          2 >
        l.segs.length;
      if (
        BUL.test(textOf(rt ? l.segs[l.segs.length - 1] : l.segs[0]) + ' ') ||
        NUM.test(textOf(rt ? l.segs[l.segs.length - 1] : l.segs[0]) + ' ')
      ) {
        grp.push(s0);
        continue;
      }
      flushG();
      const ss = rt ? [...l.segs].reverse() : l.segs;
      const runs = ss.flatMap((s, k) => (k ? [{ tab: 1, size: s.size }, ...runsOf(s)] : runsOf(s)));
      const tabsS = ss.slice(1).map(s => {
        const right = Math.abs(rt ? s.x0 - bx[0] : bx[1] - s.x1) < 6;
        return {
          pos: Math.max(1, rt ? bx[1] - (right ? s.x0 : s.x1) : (right ? s.x1 : s.x0) - bx[0]),
          align: right ? 'right' : 'left',
        };
      });
      els.push({
        t: 'p',
        runs,
        rtl: rt,
        align: 'start',
        indS: Math.max(0, rt ? bx[1] - l.segs[l.segs.length - 1].x1 : l.segs[0].x0 - bx[0]),
        tabs: tabsS,
        _segs: l.segs.map(segBox),
        _y0: l.y - l.size,
        _y1: l.y + l.size * 0.25,
        _size: l.size,
      });
    }
  }
  flushG();
  els.sort((a, b) => (a._sort ?? a._y0) - (b._sort ?? b._y0));
  return { blocks: els, x0: bx[0], x1: bx[1] };
}

function dot(c) {
  const k = document.createElement('canvas');
  k.width = k.height = 2;
  const g = k.getContext('2d');
  g.fillStyle = '#' + c;
  g.fillRect(0, 0, 2, 2);
  return Uint8Array.from(atob(k.toDataURL('image/png').split(',')[1]), x => x.charCodeAt(0));
}
const COMMON =
  /^(arial|calibri|cambria|candara|consolas|constantia|corbel|courier|georgia|garamond|book antiqua|bookman|century|comic|franklin|gill|helvetica|impact|lucida|palatino|segoe|tahoma|times|trebuchet|verdana|aptos|aharoni|david|simsun|simhei|ms |pmingliu|browallia|angsana|cordia|leelawadee|sakkal|traditional arabic|simplified arabic|urdu|jameel|dubai|symbol|wingdings)/i;
const ROOM_FOR_A_LINE = 20; // points, so that a picture and its line fit on one page
function assemble(pages, { pageBreaks, warnings, float, background, checkCanvas, pageCount }) {
  const kinds = {};
  for (const p of pages) for (const it of p.items) if (it.f) kinds[it.f.name] ||= it.f;
  const w = {};
  for (const p of pages)
    for (const it of p.items) {
      const k = Math.round(it.size * 2) / 2;
      w[k] = (w[k] || 0) + it.str.length;
    }
  const body = +(Object.entries(w).sort((a, b) => b[1] - a[1])[0]?.[0] || 11);
  {
    let n = 0,
      h = 0;
    for (const p of pages)
      for (const l of lines(p.items)) {
        n++;
        const it = l.items.reduce((a, b) => (a.x + a.w > b.x + b.w ? a : b));
        if (/[a-z]-$/.test(it.str)) h++;
      }
    HY.on = h > 3 && h / n > 0.03;
  }
  const PL = pages.map(p => lines(p.items));
  const TB = pages.map(p => ruled(p));
  const inTable = (i, l) => {
    const nx = PL[i]
      .map(q => q.y)
      .filter(y => y > l.y + 1)
      .sort((a, b) => a - b)[0];
    return (
      TB[i].some(t => l.y > t.y0 - 2 && l.y < t.y1 + 2) ||
      (segments(l).length > 2 && nx - l.y < l.size * 2)
    );
  };
  // On slides every line stays on its page.
  const running =
    pages.length > 1 && !background ? takeRunningLines(pages, PL, { inTable, pageCount }) : {};
  const spot = q => [q.x, q.y, q.w, q.h].map(v => Math.round(v / 2)).join();
  const marks = {};
  if (pages.length > 2)
    for (const p of pages)
      for (const k of new Set(
        p.imgs.filter(q => q.y + q.h < p.h * 0.14 || q.y > p.h * 0.86).map(spot),
      ))
        marks[k] = (marks[k] || 0) + 1;
  const logos = { header: {}, footer: {} };
  for (const p of pages)
    p.imgs = p.imgs.filter(q => {
      const k = spot(q);
      if (!(marks[k] >= Math.max(3, pages.length * 0.5))) return true;
      logos[q.y < p.h / 2 ? 'header' : 'footer'][k] ||= q;
      return false;
    });
  const frames = {},
    edges = {};
  const sections = [];
  let prevKey = null;
  const sizes = new Set();
  pages.forEach((p, i) => {
    const okey = q => Math.round(q.w) + 'x' + Math.round(q.h);
    const mates = pages.filter(q => okey(q) === okey(p) && q.items.length);
    const frame =
      mates.length > 1
        ? (frames[okey(p)] ||= [
            Math.min(...mates.map(q => Math.min(...q.items.map(i => i.x)))),
            (a => a[Math.floor((a.length - 1) * 0.6)])(
              mates.map(q => Math.max(...q.items.map(i => i.x + i.w))).sort((a, b) => a - b),
            ),
          ])
        : null;
    p.floats = float;
    HY.removed = 0;
    const r = layoutPage(p, body, frame);
    const had = countCharacters(p.items.map(it => it.str)) - HY.removed;
    const missing = Math.max(0, p.lost) + Math.max(0, had - countCharacters(textsOf(r.blocks)));
    warnings.add('lost', missing, p.no || i + 1);
    const orient = Math.round(p.w) + 'x' + Math.round(p.h);
    const mg = {
      ml: Math.max(18, r.x0),
      mr: Math.max(18, p.w - (frame ? frame[1] : r.x1)),
      mt: 0,
      mb: 36,
    };
    const top = r.blocks[0]?._y0 ?? 72;
    const mg0 = (edges[okey(p)] ||= (() => {
      const T = mates.length ? mates : [p];
      const ys = q => [
        ...q.items.map(i => [i.y - i.size, i.y + i.size * 0.3]),
        ...q.imgs.filter(i => i.h < q.h * 0.8).map(i => [i.y, i.y + i.h]),
      ];
      const Y = T.map(ys).filter(a => a.length);
      return Y.length
        ? {
            mt: Math.max(20, Math.min(108, ...Y.map(a => Math.min(...a.map(v => v[0]))))),
            mb: Math.max(
              18,
              Math.min(72, p.h - Math.max(...Y.map(a => Math.max(...a.map(v => v[1])))) - 18),
            ),
          }
        : { mt: 56, mb: 36 };
    })());
    if (!p.items.length && !p.unreadable)
      warnings.add(p.big > p.w * p.h * 0.5 ? 'scan' : 'notext', 1, p.no || i + 1);
    let S = sections[sections.length - 1];
    if (!S || prevKey !== orient) {
      S = {
        page: { w: p.w, h: p.h, ...mg, mt: mg0.mt, mb: mg0.mb },
        blocks: [],
        header: {},
        footer: {},
      };
      sections.push(S);
      prevKey = orient;
    } else {
      if (pageBreaks && S.blocks.length) S.blocks.push({ t: 'pagebreak' });
      S.page.ml = Math.min(S.page.ml, mg.ml);
      S.page.mr = Math.min(S.page.mr, mg.mr);
    }
    const deco = (p.behind || []).map(q => ({ img: { ...q, behind: !q.beside, float: true } }));
    if (deco.length && float) {
      const ps = r.blocks.filter(b => b.t === 'p' && !b._img && !b._col);
      if (ps.length)
        for (const q of deco) {
          const im = q.img,
            whole = !im.beside;
          const f = whole
            ? ps[0]
            : ps.find(b => b._y1 > im.y + Math.min(8, im.h / 2)) || ps[ps.length - 1];
          if (!whole) im.rel = im.y - f._y0;
          (f._deco ||= []).push(q);
        }
      else r.blocks.unshift({ t: 'p', runs: [], markSize: 2, _deco: deco, _y0: top, _y1: top });
    } else if (deco.length) {
      for (const q of deco)
        if (!q.img.plain)
          r.blocks.push({
            t: 'p',
            runs: [{ img: { data: q.img.data, mime: q.img.mime, w: q.img.w, h: q.img.h } }],
            _img: true,
            _y0: q.img.y + q.img.h,
            _y1: q.img.y + q.img.h,
          });
    }
    if (!float) {
      const dark = b => {
        for (const x of b.runs || []) if (light(x.color)) delete x.color;
        for (const w of b.rows || [])
          for (const c of w.cells) if (!c.shade || light(c.shade)) c.blocks.forEach(dark);
      };
      r.blocks.forEach(dark);
    }
    let prev = null;
    const onPage = { index: i, height: p.h };
    for (const b of r.blocks) {
      b.page = onPage;
      const g = prev ? b._y0 - prev._y1 : 0;
      if (b.t === 'p') {
        b.before = prev
          ? Math.max(0, Math.min(float ? 160 : 40, Math.round(g)))
          : float
            ? Math.max(0, Math.round(b._y0 - mg0.mt))
            : 0;
        b.after = 0;
        if (b._lh && b._size)
          b.line = { mult: Math.max(0.9, Math.min(2, b._lh / (b._size * 1.22))) };
      } else b.before = Math.min(20, Math.max(0, g));
      if (b.t === 'table' && prev?.t === 'p' && !prev._img)
        prev.after = Math.min(20, Math.max(0, g));
      if (b.t === 'table')
        b.left = Math.max(
          0,
          (b._x0 ?? b._cells?.reduce((a, c) => Math.min(a, c.x0), 1e9) ?? r.x0) - r.x0,
        );
      if (b.t === 'table' && prev?.t === 'table') S.blocks.push({ t: 'p', runs: [], markSize: 4 });
      if (b.t === 'p' && !b._img && !b.tabs) {
        const txt = b.runs
          .map(q => q.x)
          .join('')
          .trim();
        const bold = b.runs.every(q => q.b || !q.x.trim());
        if (
          txt.length < 160 &&
          /\p{L}/u.test(txt) &&
          (b._size > body * 1.12 ||
            (bold &&
              b._size >= body - 0.3 &&
              txt.length < 90 &&
              (b.align === 'center' || (b.indS || 0) + Math.max(0, b.first || 0) < 14) &&
              !/[.:،,;]$/.test(txt) &&
              b._li !== 'b'))
        ) {
          b._h = b._size + (bold ? 0.4 : 0);
          sizes.add(Math.round(b._h * 2) / 2);
        }
      }
      if (b._li && !b._h) listify(b);
      S.blocks.push(b);
      prev = b;
    }
    if (p.isReadScan && (float || background)) warnings.add('scantext', 1, p.no || i + 1);
    const { ml, mr, mt, mb } = S.page;
    const scale = Math.min((p.w - ml - mr) / p.w, (p.h - mt - mb - ROOM_FOR_A_LINE) / p.h);
    if (float && p.scans.length) S.blocks.push({ t: 'pagebreak' });
    for (const { data, mime, w, h } of p.scans) {
      const img = { data, mime, w: w * scale, h: h * scale };
      S.blocks.push({ t: 'p', runs: [{ img }], _img: true, page: onPage });
    }
  });
  const rank = [...sizes].sort((a, b) => b - a);
  for (const s of sections) {
    const inds = [];
    for (const b of s.blocks) {
      if (b._h) {
        if (float)
          for (const q of b.runs) {
            q.b = !!q.b;
            q.color ||= '000000';
          }
        b.heading = Math.min(6, rank.indexOf(Math.round(b._h * 2) / 2) + 1);
        b.keepNext = true;
      }
      if (b.list) {
        const k = inds.findIndex(v => Math.abs(v - b._ind) < 6);
        if (k < 0) {
          inds.push(b._ind);
          inds.sort((p, q) => p - q);
        }
      }
    }
    for (const b of s.blocks)
      if (b.list) {
        b.list.level = Math.max(
          0,
          Math.min(
            8,
            inds.findIndex(v => Math.abs(v - b._ind) < 6),
          ),
        );
      }
    for (let level = 0; level <= 8; level++)
      keepSigns(s.blocks.flatMap(({ list }) => (list?.level === level ? list : [])));
  }
  for (const z of ['header', 'footer'])
    if (running[z]) {
      const { lines: ls, page, counters } = running[z];
      const p = pages[page];
      const x0 = Math.min(...p.items.map(i => i.x), ...ls.flatMap(l => l.items.map(i => i.x))),
        x1 = Math.max(
          ...p.items.map(i => i.x + i.w),
          ...ls.flatMap(l => l.items.map(i => i.x + i.w)),
        );
      const bl = ls.map((l, li) => {
        const no = counters[li];
        const start = no ? pageNumber(no) - page : 1;
        if (start > 0 && start !== 1) sections[0].page.start = start;
        let ss = segments(l);
        if (ss.length > 1 && ss[0].x0 - x0 > (x1 - x0) * 0.4) ss = segments(l, 1e3);
        const cent = ss.length === 1 && Math.abs((ss[0].x0 + ss[0].x1) / 2 - p.w / 2) < 8;
        const runs = ss.flatMap((s, k) => (k ? [{ tab: 1 }, ...runsOf(s)] : runsOf(s)));
        const rr = [];
        for (const r of runs) {
          const m =
            no &&
            r.x &&
            !rr.some(q => q.field) &&
            new RegExp(`^(.*${z === 'header' ? '' : '?'})(?<!\\d)${no}(?!\\d)(.*)$`).exec(r.x);
          if (m) {
            if (m[1]) rr.push({ ...r, x: m[1] });
            rr.push({ ...r, x: String(no), field: 'PAGE' });
            const n = new RegExp(`^(\\D*)${pages.length}(\\D*)$`).exec(m[2]);
            if (n) {
              if (n[1]) rr.push({ ...r, x: n[1] });
              rr.push({ ...r, x: String(pages.length), field: 'NUMPAGES' });
              if (n[2]) rr.push({ ...r, x: n[2] });
            } else if (m[2]) rr.push({ ...r, x: m[2] });
          } else rr.push(r);
        }
        const end =
          ss.length === 1 &&
          !cent &&
          x1 - ss[0].x1 < (x1 - x0) * 0.12 &&
          ss[0].x0 - x0 > (x1 - x0) * 0.3;
        return {
          t: 'p',
          runs: rr,
          align: cent ? 'center' : end ? 'end' : 'start',
          rtl: ss[0].rtl,
          tabs: ss.slice(1).map(s => {
            const right = x1 - s.x1 < 8;
            return { pos: (right ? s.x1 : s.x0) - x0, align: right ? 'right' : 'left' };
          }),
        };
      });
      const ys = ls.flatMap(l => l.items);
      const dist =
        z === 'header'
          ? Math.min(...ys.map(i => i.y - i.size))
          : p.h - Math.max(...ys.map(i => i.y + i.size * 0.3));
      for (const s of sections) {
        s[z] = { default: bl };
        s.page[z === 'header' ? 'hd' : 'fd'] = Math.max(10, Math.min(60, dist));
      }
    }
  if (sections[0] && ['header', 'footer'].some(z => running[z] && !running[z].on.has(0))) {
    const s = sections[0];
    s.titlePg = true;
    for (const z of ['header', 'footer']) if (running[z]?.on.has(0)) s[z].first = s[z].default;
  }
  for (const z of ['header', 'footer']) {
    const L = Object.values(logos[z]);
    if (!L.length) continue;
    for (const s of sections) {
      if (!s[z].default) s[z].default = [{ t: 'p', runs: [], markSize: 6 }];
      const bl = s[z].default;
      bl[0] = {
        ...bl[0],
        runs: [...L.map(q => ({ img: { ...q, behind: true, float: true } })), ...bl[0].runs],
      };
      if (s[z].first) s[z].first = bl;
    }
  }
  if (sections.some(s => s.blocks.some(b => b._deco?.some(q => q.img.plain)))) checkCanvas();
  for (const s of sections)
    for (const b of s.blocks)
      if (b._deco)
        b.runs = [
          ...b._deco.map(q => ({
            img: q.img.plain ? { ...q.img, mime: 'image/png', data: dot(q.img.plain) } : q.img,
          })),
          ...b.runs,
        ];
  if (float) {
    const LH = f =>
      /arial|times|helvetica/i.test(f)
        ? 1.15
        : /courier/i.test(f)
          ? 1.133
          : /cambria/i.test(f)
            ? 1.172
            : 1.22;
    for (const s of sections)
      for (const b of s.blocks)
        if (b._lh && b._size && b.runs?.length) {
          const q = b.runs.find(x => x.x);
          if (q) {
            const f = COMMON.test(q.font || '')
              ? q.font
              : kinds[q.font]?.serif || kinds[q.font]?.mono
                ? 'Times New Roman'
                : 'Calibri';
            if (!hasRTL(q.x))
              b.line = { mult: Math.max(0.8, Math.min(2, b._lh / (b._size * LH(f)))) };
          }
        }
    const seen = new Set();
    const fix = b => {
      for (const q of b.runs || []) {
        const f = q.font;
        if (!f || COMMON.test(f) || !/[A-Za-z]/.test(q.x || '') || hasRTL(q.x || '')) continue;
        const k = kinds[f] || {};
        if (/[\u0e00-\u0e7f\u3040-\u9fff\uac00-\ud7af]/.test(q.x)) continue;
        seen.add(f);
        q.font = k.mono ? 'Courier New' : k.serif ? 'Times New Roman' : 'Calibri';
      }
      for (const w of b.rows || []) for (const c of w.cells) c.blocks.forEach(fix);
    };
    for (const s of sections) {
      s.blocks.forEach(fix);
      for (const z of ['header', 'footer']) for (const l of Object.values(s[z])) l.forEach(fix);
    }
    for (const f of seen) warnings.add('swapped', 1, f);
  }
  return { sections, body };
}
