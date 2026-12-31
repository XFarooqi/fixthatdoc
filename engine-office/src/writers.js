// Writes a document as Word and PowerPoint file. The other formats have files of their own in write/.
import { Warn } from './warn.js';
import { hasRTL } from './writing.js';
import { layoutPage } from './read-pdf.js';
import { toBase64 } from './write/base64.js';
export { toHtml } from './write/html.js';
export { toMarkdown } from './write/markdown.js';
export { toText } from './write/text.js';
export { toXlsx } from './write/xlsx.js';

const txt = b => b.runs.map(r => (r.br ? '\n' : r.tab ? '\t' : r.x || '')).join('');
const flat = m =>
  m.sections.flatMap(s =>
    s.slide
      ? s.shapes
          .flatMap(
            h =>
              h.blocks ||
              (h.img && h.w < s.page.w * 0.95
                ? [{ t: 'p', runs: [{ img: { ...h.img, w: h.w, h: h.h } }] }]
                : []),
          )
          .concat({ t: 'hr' })
      : s.blocks,
  );
/** Without the characters that no XML file may hold. One of them, and Office does not open the file. */
const cleanXml = s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
/** The name of a font also stands in attributes, which PptxGenJS does not protect. */
const cleanFont = name => cleanXml(name || '').replace(/["<>&]/g, '');

export async function toDocx(D, m, { toPng } = {}) {
  const tw = v => Math.round((v || 0) * 20);
  const nums = [];
  const AL = {
    left: 'left',
    right: 'right',
    center: 'center',
    justify: 'both',
    start: 'start',
    end: 'end',
  };
  let missingPictures = 0;
  const imgRun = async (im, max) => {
    const { mime, w, h } = im;
    let { data } = im;
    let type = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp' }[
      mime
    ];
    if (!type || im.crop) {
      try {
        data = await toPng(im);
        type = 'png';
      } catch (error) {
        if (error?.name === 'UserError') throw error; // it says what the user can do
        missingPictures++;
        return new D.TextRun({ text: '[image]' });
      }
    }
    const k = im.float ? 1 : Math.min(1, max / w);
    return new D.ImageRun({
      type,
      data,
      ...(im.float
        ? {
            floating: {
              horizontalPosition: { relative: 'page', offset: Math.round(im.x * 12700) },
              verticalPosition:
                im.rel != null
                  ? { relative: 'paragraph', offset: Math.round(im.rel * 12700) }
                  : { relative: 'page', offset: Math.round(im.y * 12700) },
              behindDocument: !!im.behind,
              allowOverlap: true,
              wrap: im.behind
                ? { type: D.TextWrappingType.NONE }
                : { type: D.TextWrappingType.SQUARE, side: D.TextWrappingSide.LARGEST },
              ...(im.behind ? {} : { margins: { left: 101600, right: 101600, top: 0, bottom: 0 } }),
            },
          }
        : {}),
      transformation: { width: (w * k) / 0.75, height: (h * k) / 0.75 },
      altText: im.alt ? { title: '', description: cleanXml(im.alt), name: 'image' } : undefined,
    });
  };
  const run = r => {
    if (r.br)
      return new D.TextRun(r.br === 'page' ? { children: [new D.PageBreak()] } : { break: 1 });
    if (r.tab) return new D.TextRun({ children: [new D.Tab()] });
    const rtl = hasRTL(r.x || '');
    const f = cleanFont(r.font);
    const o = {
      bold: r.b,
      boldComplexScript: r.b,
      italics: r.i,
      italicsComplexScript: r.i,
      underline: r.u ? {} : undefined,
      strike: r.s,
      color: r.color,
      size: r.size ? Math.round(r.size * 2) : undefined,
      sizeComplexScript: r.size ? Math.round(r.size * 2) : undefined,
      font: f
        ? {
            ascii: f,
            hAnsi: f,
            eastAsia: f,
            cs: rtl ? r.csFont || (/nastal|urdu/i.test(f) ? 'Urdu Typesetting' : 'Arial') : f,
          }
        : undefined,
      superScript: r.sup,
      subScript: r.sub,
      allCaps: r.caps,
      rightToLeft: rtl || undefined,
      shading: r.hl ? { type: 'clear', color: 'auto', fill: r.hl } : undefined,
    };
    const counter = {
      PAGE: D.PageNumber.CURRENT,
      NUMPAGES: D.PageNumber.TOTAL_PAGES,
      SECTIONPAGES: D.PageNumber.TOTAL_PAGES_IN_SECTION,
    }[r.field];
    if (counter) o.children = [counter];
    else o.text = cleanXml(r.x || '');
    return new D.TextRun(o);
  };
  // Numbering. Word counts by itself, so every number is worked out here as Word would print it. If that is not exactly the original label, a new list starts,
  // and a label Word cannot print (1.1, Arabic-Indic digits, mixed signs) is written as plain text. A printed number is never changed.
  const roman = v => {
    let o = '';
    for (const [n, r] of [
      [100, 'c'],
      [90, 'xc'],
      [50, 'l'],
      [40, 'xl'],
      [10, 'x'],
      [9, 'ix'],
      [5, 'v'],
      [4, 'iv'],
      [1, 'i'],
    ])
      while (v >= n) {
        o += r;
        v -= n;
      }
    return o;
  };
  const numText = (fmt, v) =>
    fmt === 'lowerLetter'
      ? v <= 26
        ? String.fromCharCode(96 + v)
        : ''
      : fmt === 'upperLetter'
        ? v <= 26
          ? String.fromCharCode(64 + v)
          : ''
        : fmt === 'lowerRoman'
          ? roman(v)
          : fmt === 'upperRoman'
            ? roman(v).toUpperCase()
            : String(v);
  const lists = [];
  const listOf = l => {
    const lv = Math.min(8, l.level || 0),
      text = l.text || '';
    let fmt = 'bullet',
      pat = l.isSign ? text : '', // a bullet that says something, such as a tick
      v = 1;
    if (!l.bullet) {
      v = l.value || 1;
      fmt = ['lowerRoman', 'lowerLetter', 'upperLetter', 'upperRoman'].includes(l.fmt)
        ? l.fmt
        : 'decimal';
      const m = /^(\(?)(.*?)([.)]?)$/.exec(text);
      if (l.fmt === 'lowerRoman' && m[2] === m[2].toUpperCase()) fmt = 'upperRoman';
      if (m[2] !== numText(fmt, v)) return null;
      pat = m[1] + '%' + (lv + 1) + m[3];
    }
    // each level is a list of its own, so the counting of one level can never disturb another
    let u = lists[lv];
    if (!u || u.fmt !== fmt || u.pat !== pat || (fmt !== 'bullet' && u.next !== v)) {
      const levels = [...Array(9)].map((_, i) => ({
        level: i,
        format: 'bullet',
        text: ['•', '○', '▪'][i % 3],
        start: 1,
        alignment: 'start',
        style: { paragraph: { indent: { left: 360 * (i + 1), hanging: 360 } } },
      }));
      if (fmt !== 'bullet' || pat) Object.assign(levels[lv], { format: fmt, text: pat, start: v });
      u = lists[lv] = { ref: 'n' + (nums.length + 1), fmt, pat };
      nums.push({ reference: u.ref, levels });
    }
    u.next = v + 1;
    lists.length = lv + 1;
    return { reference: u.ref, level: lv };
  };
  const para = async (b, max, extra = {}) => {
    const kids = [];
    for (const r of b.runs) {
      const c = r.img ? await imgRun(r.img, max) : run(r);
      if (r.href && /^(https?|mailto|tel):/i.test(r.href)) {
        const l = kids[kids.length - 1];
        if (l && l._h === r.href) {
          l._c.push(c);
          continue;
        }
        kids.push({ _h: r.href, _c: [c] });
      } else kids.push(c);
    }
    const children = kids.map(k =>
      k._h ? new D.ExternalHyperlink({ link: k._h, children: k._c }) : k,
    );
    let numbering;
    if (b.list) {
      numbering = listOf(b.list) || undefined;
      if (!numbering) {
        const l = b.list,
          ind = 18 * ((l.level || 0) + 1);
        b = {
          ...b,
          runs: [
            {
              x: l.text,
              size: l.style?.size || b.runs[0]?.size,
              font: cleanFont(b.runs[0]?.font) || undefined,
              color: l.style?.color,
            },
            { tab: 1 },
            ...b.runs,
          ],
          indS: ind + 6,
          first: -24,
          tabs: [{ pos: ind + 6, align: 'left' }],
        };
      }
    }
    const rtl = b.rtl ?? hasRTL(txt(b));
    const line = b.line;
    const h = b.heading;
    const bd = x =>
      x && x.w
        ? { style: 'single', size: Math.max(2, Math.round(x.w * 8)), color: x.color, space: 1 }
        : undefined;
    return new D.Paragraph({
      children,
      heading: h ? 'Heading' + h : undefined,
      bidirectional: rtl || undefined,
      alignment: b.align && b.align !== 'start' ? AL[b.align] : undefined,
      spacing: {
        before: tw(b.before),
        after: tw(b.after),
        ...(line?.mult
          ? { line: Math.round(line.mult * 240), lineRule: 'auto' }
          : line?.exact
            ? { line: tw(line.exact), lineRule: 'exact' }
            : {}),
      },
      indent: numbering
        ? undefined
        : b.indS || b.first || b.indE
          ? {
              start: tw(b.indS),
              end: tw(b.indE),
              ...(b.first > 0
                ? { firstLine: tw(b.first) }
                : b.first < 0
                  ? { hanging: tw(-b.first) }
                  : {}),
            }
          : undefined,
      numbering,
      keepNext: b.keepNext || !!h || undefined,
      tabStops: b.tabs?.length
        ? b.tabs
            .filter(t => t.pos > 0)
            .map(t => ({
              type: t.align === 'right' ? 'right' : t.align === 'center' ? 'center' : 'left',
              position: tw(t.pos),
            }))
        : undefined,
      shading: b.shade ? { type: 'clear', color: 'auto', fill: b.shade } : undefined,
      border: b.borders
        ? {
            top: bd(b.borders.t),
            bottom: bd(b.borders.b),
            left: bd(b.borders.l),
            right: bd(b.borders.r),
          }
        : undefined,
      ...extra,
    });
  };
  const blocks = async (bl, max) => {
    const out = [];
    let brk = false;
    for (const b of bl) {
      const pb = brk ? { pageBreakBefore: true } : {};
      if (b.t === 'p') {
        out.push(await para(b, max, b.pageBreakBefore ? { pageBreakBefore: true } : pb));
        brk = false;
      } else if (b.t === 'pagebreak') brk = true;
      else if (b.t === 'hr')
        out.push(
          new D.Paragraph({
            border: { bottom: { style: 'single', size: 6, color: 'BFBFBF', space: 1 } },
          }),
        );
      else if (b.t === 'table' && b.box) {
        const c = b.rows[0].cells[0];
        for (const [i, q] of c.blocks.entries())
          out.push(
            q.t === 'p'
              ? await para(
                  {
                    ...q,
                    shade: q.shade || c.shade,
                    borders: c.borders,
                    indS: (q.indS || 0) + (b.indent || 0) + 6,
                    after: i === c.blocks.length - 1 ? 8 : q.after,
                  },
                  max,
                  i ? {} : pb,
                )
              : await table(q, max),
          );
        brk = false;
      } else if (b.t === 'table') {
        if (out[out.length - 1] instanceof D.Table)
          out.push(
            new D.Paragraph({ spacing: { before: 0, after: 0, line: 120, lineRule: 'exact' } }),
          );
        if (brk) {
          out.push(
            new D.Paragraph({
              pageBreakBefore: true,
              spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' },
            }),
          );
          brk = false;
        }
        out.push(await table(b, max));
      }
    }
    return out;
  };
  const table = async (T, max) => {
    const n = Math.max(...T.rows.map(r => r.cells.reduce((a, c) => a + (c.colspan || 1), 0)));
    let cols = T.cols?.length === n ? T.cols : Array(n).fill(max / n);
    const tot = cols.reduce((a, b) => a + b, 0);
    if (tot > max * 1.05 || T.full) cols = cols.map(c => (c * max) / tot);
    const none = { style: 'none', size: 0, color: 'auto' };
    const bd = x =>
      x && x.w
        ? { style: 'single', size: Math.max(2, Math.round(x.w * 8)), color: x.color || '000000' }
        : none;
    const rows = [];
    const open = Array(n).fill(0);
    for (const r of T.rows) {
      let ci = 0;
      const cells = [];
      for (const c of r.cells) {
        while (open[ci] > 0) {
          open[ci]--;
          ci++;
        }
        const w = cols.slice(ci, ci + (c.colspan || 1)).reduce((a, b) => a + b, 0);
        const ch = await blocks(c.blocks, w - 8);
        if (!ch.length || !(ch[ch.length - 1] instanceof D.Paragraph)) ch.push(new D.Paragraph({}));
        const B = c.borders || T.borders || {};
        cells.push(
          new D.TableCell({
            children: ch,
            columnSpan: c.colspan > 1 ? c.colspan : undefined,
            rowSpan: c.rowspan > 1 ? c.rowspan : undefined,
            width: { size: tw(w), type: 'dxa' },
            shading: c.shade ? { type: 'clear', color: 'auto', fill: c.shade } : undefined,
            verticalAlign: { middle: 'center', bottom: 'bottom' }[c.valign],
            borders: { top: bd(B.t), bottom: bd(B.b), left: bd(B.l), right: bd(B.r) },
          }),
        );
        for (let k = 0; k < (c.colspan || 1); k++) open[ci + k] = (c.rowspan || 1) - 1;
        ci += c.colspan || 1;
      }
      for (; ci < n; ci++) if (open[ci] > 0) open[ci]--;
      if (cells.length)
        rows.push(
          new D.TableRow({ children: cells, tableHeader: r.header || undefined, cantSplit: true }),
        );
    }
    const tb = T.borders || T.rows[0]?.cells[0]?.borders;
    return new D.Table({
      rows,
      ...(T.left > 8
        ? {
            indent: {
              size: tw(Math.min(T.left, Math.max(0, max - cols.reduce((a, b) => a + b, 0)))),
              type: 'dxa',
            },
          }
        : {}),
      columnWidths: cols.map(tw),
      width: { size: tw(cols.reduce((a, b) => a + b, 0)), type: 'dxa' },
      layout: 'fixed',
      visuallyRightToLeft: T.rtl || undefined,
      borders: tb
        ? undefined
        : {
            top: none,
            bottom: none,
            left: none,
            right: none,
            insideHorizontal: none,
            insideVertical: none,
          },
    });
  };
  const secs = [];
  for (const s of m.sections) {
    const P = { w: 595.3, h: 841.9, mt: 72, mr: 72, mb: 72, ml: 72, hd: 36, fd: 36, ...s.page };
    const max = s.slide ? 451 : P.w - P.ml - P.mr;
    const src = s.slide ? flat({ sections: [s] }) : s.blocks;
    const children = await blocks(src, max);
    const hf = async (x, C) => {
      if (!x) return undefined;
      const o = {};
      for (const k of ['default', 'first', 'even'])
        if (x[k]) o[k] = new C({ children: await blocks(x[k], max) });
      return Object.keys(o).length ? o : undefined;
    };
    const land = !s.slide && P.w > P.h;
    secs.push({
      properties: {
        titlePage: s.titlePg || undefined,
        page: s.slide
          ? {}
          : {
              size: {
                width: tw(land ? P.h : P.w),
                height: tw(land ? P.w : P.h),
                orientation: land ? 'landscape' : 'portrait',
              },
              margin: {
                top: tw(P.mt),
                right: tw(P.mr),
                bottom: tw(P.mb),
                left: tw(P.ml),
                header: tw(P.hd),
                footer: tw(P.fd),
              },
              ...(P.start != null ? { pageNumbers: { start: P.start } } : {}),
            },
      },
      headers: await hf(s.header, D.Header),
      footers: await hf(s.footer, D.Footer),
      children,
    });
  }
  const hs = i => ({
    run: { bold: true, color: '1F3864', size: [32, 28, 26, 24, 22, 22][i], font: 'Calibri' },
    paragraph: { spacing: { before: 240, after: 80 }, outlineLevel: i },
  });
  const doc = new D.Document({
    title: cleanXml(m.meta?.title || '') || undefined,
    creator: cleanXml(m.meta?.author || '') || 'FixThatDoc',
    numbering: { config: nums },
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 } },
        heading1: hs(0),
        heading2: hs(1),
        heading3: hs(2),
        heading4: hs(3),
        heading5: hs(4),
        heading6: hs(5),
      },
    },
    sections: secs,
  });
  m.warnings = new Warn().take(m.warnings).add('images', missingPictures).list();
  return new Uint8Array(await (await D.Packer.toBlob(doc)).arrayBuffer());
}

export async function toPptx(P, m, { toPng } = {}) {
  // PDF: one slide per page with positioned text boxes; other documents: a slide per heading
  const p = new P();
  const col = c => c || '000000';
  const R = (r, sc = 1) => ({
    text: r.br ? '\n' : r.tab ? '\t' : cleanXml(r.x || ''),
    options: {
      bold: !!r.b,
      italic: !!r.i,
      underline: r.u ? { style: 'sng' } : undefined,
      fontSize: Math.max(5, Math.round((r.size || 14) * sc * 10) / 10),
      color: col(r.color),
      fontFace: cleanFont(r.font) || 'Calibri',
      superscript: r.sup,
      subscript: r.sub,
      ...(r.href && /^https?:/i.test(r.href) ? { hyperlink: { url: r.href } } : {}),
    },
  });
  const I = v => v / 72;
  const pic = async im => {
    let d = im;
    if (!/png|jpe?g|gif/.test(im.mime)) d = { data: await toPng(im), mime: 'image/png' };
    return `data:${d.mime};base64,${toBase64(d.data)}`;
  };
  const tab = T =>
    T.rows.map(r =>
      r.cells.map(c => ({
        text: c.blocks
          .filter(b => b.t === 'p')
          .flatMap(b => b.runs.filter(x => !x.img).map(x => R(x))),
        options: {
          colspan: c.colspan || 1,
          rowspan: c.rowspan || 1,
          fill: c.shade ? { color: c.shade } : undefined,
          align:
            { center: 'center', end: 'right', right: 'right' }[c.blocks[0]?.align] ||
            (c.blocks[0]?.rtl ? 'right' : 'left'),
          margin: 3,
        },
      })),
    );
  if (m.pages && m.backgrounds) {
    const pg = m.pages,
      w = Math.max(...pg.map(q => q.w)),
      h = Math.max(...pg.map(q => q.h));
    p.defineLayout({ name: 'P', width: I(w), height: I(h) });
    p.layout = 'P';
    for (const [i, q] of pg.entries()) {
      const s = p.addSlide();
      const bg = m.backgrounds[i];
      const ground = bg && q.isReadScan ? p.addSlide() : s; // a scan shows the same words as the text
      if (bg) ground.addImage({ data: await pic(bg), x: 0, y: 0, w: I(q.w), h: I(q.h) });
      const { blocks } = layoutPage(q, 11);
      const box = (rs, x, y, w, h, al, rtl, extra = {}) => {
        const o = { align: al, rtlMode: !!rtl, ...extra };
        if (!extra.lineSpacing && al !== 'justify') {
          const g = Math.max(10, w * 0.18);
          w += al === 'center' ? 2 * g : g;
          if (al === 'center') x -= g;
          else if (al === 'right') x -= g;
        }
        /* fallback fonts are often wider: keep single lines on one line */ const L = rs
          .filter(r => !r.img)
          .map(r => {
            const t = R(r);
            Object.assign(t.options, o);
            return t;
          });
        if (L.length)
          s.addText(L, {
            x: I(x),
            y: I(y),
            w: I(w),
            h: I(h),
            margin: 0,
            valign: 'top',
            wrap: true,
            ...o,
          });
      };
      for (const b of blocks) {
        if (b._img) continue;
        if (b.t === 'table') {
          for (const t of b._cells)
            box(
              t.runs,
              t.x0 - (t.rtl ? 6 : 0),
              t.y0,
              t.x1 - t.x0 + 6,
              t.y1 - t.y0,
              t.rtl ? 'right' : 'left',
              t.rtl,
            );
          continue;
        }
        if (b.tabs?.length) {
          for (const t of b._segs)
            box(
              t.runs,
              t.x0 - (t.rtl ? 6 : 0),
              t.y0,
              t.x1 - t.x0 + 6,
              t.y1 - t.y0,
              t.rtl ? 'right' : 'left',
              t.rtl,
            );
          continue;
        }
        const c = b._box;
        const al =
          { center: 'center', end: b.rtl ? 'left' : 'right', justify: 'justify' }[b.align] ||
          (b.rtl ? 'right' : 'left');
        const pad = al === 'center' ? 8 : 0;
        box(
          b.runs,
          c.x0 - pad - (b.rtl ? 8 : 0),
          c.y0,
          c.x1 - c.x0 + 2 * pad + 8,
          c.y1 - c.y0,
          al,
          b.rtl,
          b._lh && c.n > 1 ? { lineSpacing: Math.round(b._lh * 10) / 10 } : {},
        );
      }
    }
  } else if (m.pages) {
    const pg = m.pages,
      w = Math.max(...pg.map(q => q.w)),
      h = Math.max(...pg.map(q => q.h));
    p.defineLayout({ name: 'P', width: I(w), height: I(h) });
    p.layout = 'P';
    for (const q of pg) {
      const s = p.addSlide();
      for (const f of q.fills)
        if (f.c !== 'FFFFFF')
          s.addShape('rect', {
            x: I(f.x0),
            y: I(f.y0),
            w: I(f.x1 - f.x0),
            h: I(f.y1 - f.y0),
            fill: { color: f.c },
          });
      for (const im of q.imgs)
        s.addImage({ data: await pic(im), x: I(im.x), y: I(im.y), w: I(im.w), h: I(im.h) });
      const { blocks, x0, x1 } = layoutPage(q, 11);
      for (const b of blocks) {
        if (b._img) continue;
        if (b.t === 'table') {
          s.addTable(tab(b), {
            x: I(b._x0 ?? x0),
            y: I(b._y0),
            w: I(b.cols.reduce((a, c) => a + c, 0)),
            colW: b.cols.map(I),
            border: b.borders
              ? { type: 'solid', pt: b.borders.t.w, color: col(b.borders.t.color) }
              : { type: 'none' },
          });
          continue;
        }
        const rs = b.runs;
        if (b.tabs?.length || !rs.length) {
          s.addText(
            rs.map(r => R(r)),
            {
              x: I(x0),
              y: I(b._y0),
              w: I(x1 - x0 + 6),
              h: I(b._y1 - b._y0 + 2),
              margin: 0,
              valign: 'top',
            },
          );
          continue;
        }
        const X0 = b._x0 ?? x0,
          ind = Math.min(b.indS || 0, 300);
        s.addText(
          rs.map(r => R(r, 0.98)),
          {
            x: I(b.rtl ? X0 : X0 + ind + Math.min(0, b.first || 0)),
            y: I(b._y0),
            w: I((b._col ? (x1 - x0) / 2 : x1 - X0) - ind + 8),
            h: I(b._y1 - b._y0 + 3),
            margin: 0,
            valign: 'top',
            align:
              { center: 'center', end: b.rtl ? 'left' : 'right', justify: 'justify' }[b.align] ||
              (b.rtl ? 'right' : 'left'),
            rtlMode: !!b.rtl,
            lineSpacingMultiple: b._lh
              ? Math.min(1.6, Math.max(0.8, b._lh / (b._size * 1.2)))
              : undefined,
            fit: 'shrink',
          },
        );
      }
    }
  } else {
    p.layout = 'LAYOUT_WIDE';
    let s = null,
      y = 0;
    const next = t => {
      s = p.addSlide();
      y = 1.3;
      if (t)
        s.addText(
          t.map(r => ({ ...R(r), options: { ...R(r).options, fontSize: 28, bold: true } })),
          {
            x: 0.5,
            y: 0.35,
            w: 12.3,
            h: 0.8,
            align: t.some(r => hasRTL(r.x || '')) ? 'right' : 'left',
            rtlMode: t.some(r => hasRTL(r.x || '')),
          },
        );
    };
    let acc = [];
    const flush = () => {
      if (acc.length) {
        if (!s) next();
        s.addText(
          acc.flatMap(b => {
            const rs = b.runs
              .filter(r => !r.img)
              .map(r => {
                const o = R(r);
                o.options.fontSize = 16;
                return o;
              });
            if (!rs.length) return [];
            rs[rs.length - 1].options.breakLine = true;
            Object.assign(
              rs[0].options,
              b.list
                ? { bullet: b.list.bullet ? true : { type: 'number' }, indentLevel: b.list.level }
                : {},
            );
            return rs;
          }),
          {
            x: 0.5,
            y,
            w: 12.3,
            h: Math.max(0.5, 7.1 - y),
            valign: 'top',
            fit: 'shrink',
            rtlMode: acc.some(b => b.rtl),
          },
        );
        acc = [];
      }
    };
    let chars = 0;
    for (const b of flat(m)) {
      if (b.t === 'p' && b.heading && b.heading <= 2) {
        flush();
        next(b.runs);
        chars = 0;
      } else if (b.t === 'table' && !b.box) {
        flush();
        if (!s || chars) next();
        s.addTable(tab(b), {
          x: 0.5,
          y,
          w: 12.3,
          border: { type: 'solid', pt: 0.5, color: 'BBBBBB' },
          autoPage: true,
        });
        chars = 1;
      } else if (b.t === 'p') {
        const im = b.runs.find(r => r.img);
        if (im) {
          flush();
          if (!s || chars) next();
          const k = Math.min(1, 11 / I(im.img.w), 5.5 / I(im.img.h));
          s.addImage({
            data: await pic(im.img),
            x: 0.5,
            y,
            w: I(im.img.w) * k,
            h: I(im.img.h) * k,
          });
          chars = 1;
        }
        if (b.runs.some(r => r.x?.trim())) {
          const n = txt(b).length;
          if (chars + n > 900) {
            flush();
            next();
            chars = 0;
          }
          acc.push(b);
          chars += n;
        }
      }
    }
    flush();
    if (!s) next();
  }
  return new Uint8Array(await p.write({ outputType: 'arraybuffer' }));
}
