// Whole-file operations offered to the page. Everything goes in and out as bytes so it can live in the worker.
import { PDFDocument, PDFDict, PDFArray, N } from './doc.js';
import { assemble } from './assemble.js';
import { cropFromScreen, pageView } from './pages.js';
import { isLocked, openPdf, packPdf, unlock, writePdf } from './open.js';
import { newQpdf, qpdfAvailable } from './qpdf.js';
import { facts } from './compress.js';
import * as ov from './overlay.js';
import { resizePages } from './paper.js';
import { sheets } from './sheets.js';
import { rebuildFonts } from './font-rebuild.js';
import * as forms from './forms.js';
import { freshen } from './looks.js';
import { grayscale } from './gray.js';
import { pictures } from './pictures.js';
import { readMeta, writeMeta } from './meta.js';
import { pruneResources } from './prune.js';
import { cutPages, pictureSheet } from './redact.js';
import { singleWords, tellingWords } from './match.js';
import { dropSignatures } from './signatures.js';
import {
  attachmentNames,
  cleanTraces,
  findLeftovers,
  findOutside,
  sheetOfLooks,
  placesOfWords,
} from './traces.js';

const load = async (bytes, password) => (await openPdf(bytes, { password })).doc;
const sources = async files => {
  const r = [];
  for (const f of files) r.push({ doc: await load(f.bytes, f.password), name: f.name });
  return r;
};
const STEPS = {
  rotate: (doc, s, pages) => {
    for (const i of s.pages) {
      const angle = pageView(pages[i]).rotate + s.by;
      pages[i].node.set(N('Rotate'), doc.context.obj(((angle % 360) + 360) % 360));
    }
  },
  crop: (doc, s, pages) => {
    for (const i of s.pages) {
      const b = cropFromScreen(pages[i], s.box);
      pages[i].node.set(N('CropBox'), doc.context.obj(b));
      for (const k of ['TrimBox', 'BleedBox', 'ArtBox', 'Thumb']) pages[i].node.delete(N(k));
    }
  },
  async stamp(doc, s) {
    ov.stampOverlay(doc, await load(s.overlay), s.items);
  },
  resize: (doc, s) => resizePages(doc, s.pages, s),
  async sheets(doc, s) {
    const { undrawn } = await freshen(doc);
    return { ...sheets(doc, s), undrawn };
  },
  async fill(doc, s) {
    return forms.fill(doc, s.values || {}, s.overlay ? await load(s.overlay) : null, s.looks, s);
  },
  /** Returns how many looks could not be baked in, form fields in scripts this worker cannot draw included. */
  async flatten(doc, s, pages) {
    let n = (await freshen(doc)).undrawn.length;
    for (const p of pages) n += ov.flattenAnnots(doc, p, sub => sub !== 'Link');
    doc.catalog.delete(N('AcroForm'));
    return n;
  },
  meta: (doc, s) => writeMeta(doc, s),
  picture: (doc, s, pages) => {
    for (const p of s.items) ov.pictureOnly(doc, pages[p.page], p.jpeg, p);
    forms.dropDeadFields(doc);
  },
  async gray(doc, s, pages, tell) {
    if (!qpdfAvailable()) return { bad: pages.map((_, i) => [i, 'no WebAssembly']), pictures: 0 };
    const r = await grayscale(doc, await newQpdf(), tell);
    return { bad: [...r.bad], pictures: r.pictures };
  },
  /** Copies of removed text in the rest of the file, see traces.js. */
  clean: (doc, s) => cleanTraces(doc, s.needles),
};
export const ops = {
  async info({ bytes, password }) {
    const doc = await load(bytes, password),
      af = doc.catalog.lookup(N('AcroForm')),
      fl = af instanceof PDFDict && af.lookup(N('Fields'));
    return {
      pages: doc.getPages().map(p => {
        const { width, height, unit, rotate } = pageView(p);
        return { w: width * unit, h: height * unit, unit, rotate }; // the size is in points, as seen
      }),
      facts: facts(doc),
      form: fl instanceof PDFArray && fl.size() > 0,
      outline: !!doc.catalog.get(N('Outlines')),
      tagged: !!doc.catalog.get(N('StructTreeRoot')),
      meta: readMeta(doc),
      signedNames: doc.getPages().reduce((n, p) => {
        const a = p.node.lookup(N('Annots'));
        if (a instanceof PDFArray)
          for (let i = 0; i < a.size(); i++) {
            const d = a.lookup(i);
            if (d instanceof PDFDict && d.get(N('T')) && !d.get(N('FT')) && !d.get(N('Parent')))
              n++;
          }
        return n;
      }, 0),
    };
  },
  async build({ files, plan, opts }) {
    const r = await assemble(await sources(files), plan, opts);
    pruneResources(r.doc);
    return { bytes: await packPdf(r.doc), report: r.report };
  },
  /** One output per plan; sources are opened once. */
  async buildMany({ files, plans, opts }, tell) {
    const src = await sources(files),
      parts = [],
      report = { droppedLinks: 0, notes: [], renamedFields: [] };
    for (const plan of plans) {
      const r = await assemble(src, plan, opts);
      pruneResources(r.doc);
      parts.push(await packPdf(r.doc));
      report.droppedLinks += r.report.droppedLinks;
      report.notes.push(...r.report.notes);
      report.renamedFields.push(...r.report.renamedFields);
      tell(parts.length / plans.length);
    }
    report.notes = [...new Set(report.notes)];
    report.renamedFields = [...new Set(report.renamedFields)];
    return { parts, report };
  },
  /** Consecutive pages packed into files of at most `max` bytes. A single page that is larger gets its own file. */
  async splitSize({ file, max }, tell) {
    const src = await sources([file]),
      n = src[0].doc.getPageCount(),
      out = [],
      report = { droppedLinks: 0, notes: [], renamedFields: [] };
    const make = async (a, b) => {
      const r = await assemble(
        src,
        Array.from({ length: b - a }, (_, i) => ({ src: 0, page: a + i })),
      );
      pruneResources(r.doc);
      return { from: a, to: b, bytes: await packPdf(r.doc), report: r.report };
    };
    let guess = n;
    for (let a = 0; a < n;) {
      let good = null,
        lo = a,
        hi = n + 1,
        b = Math.min(n, a + Math.max(1, guess)); // lo fits, hi does not
      while (hi - lo > 1) {
        const r = await make(a, b);
        if (r.bytes.length <= max) {
          good = r;
          lo = b;
          if (b === n) break;
          b =
            hi > n
              ? Math.min(
                  n,
                  a +
                    Math.max(
                      b - a + 1,
                      Math.floor((b - a) * Math.min(4, (max / r.bytes.length) * 0.97)),
                    ),
                )
              : (lo + hi) >> 1;
        } else {
          hi = b;
          if (b === a + 1) {
            good = r;
            good.over = true;
            break;
          }
          b = Math.max(
            a + 1,
            Math.min((lo + hi) >> 1, a + Math.max(1, Math.floor(((b - a) * max) / r.bytes.length))),
          );
          if (b <= lo) b = (lo + hi) >> 1;
        }
      }
      out.push(good);
      report.droppedLinks += good.report.droppedLinks;
      report.notes.push(...good.report.notes);
      guess = good.to - a;
      a = good.to;
      tell(a / n);
    }
    report.notes = [...new Set(report.notes)];
    return {
      parts: out.map(o => ({ from: o.from, to: o.to, bytes: o.bytes, over: !!o.over })),
      report,
    };
  },
  async edit({ bytes, password, steps }, tell) {
    const doc = await load(bytes, password),
      out = [];
    for (const s of steps) {
      if (!STEPS[s.op]) throw new Error('Unknown edit step: ' + s.op);
      out.push((await STEPS[s.op](doc, s, doc.getPages(), tell)) ?? null);
    }
    return { bytes: await packPdf(doc), out };
  },
  async formInfo({ bytes, password }) {
    return forms.formInfo(await load(bytes, password));
  },
  /**
   * Takes everything under marked boxes out of the pages, see redact.js. Some pictures have to be read by PDFium
   * first. Then the answer is { wanted, sheet } instead: their names, and a file with one of them on each page.
   * stamp: { overlay, items } with the black boxes, see STEPS.stamp. Pages that become pictures get theirs later.
   */
  async cut({ bytes, stamp, ...job }) {
    const doc = await load(bytes);
    const { wanted, ...report } = await cutPages(doc, job);
    if (wanted.length)
      return { wanted: wanted.map(ref => ref.tag), sheet: await pictureSheet(doc, wanted) };
    if (stamp) {
      const isCut = ({ page }) =>
        !report.failed.some(failed => failed.page === page) &&
        !job.marks.some(mark => mark.page === page && mark.asPicture);
      ov.stampOverlay(doc, await load(stamp.overlay), stamp.items.filter(isCut));
    }
    return { bytes: await packPdf(doc), report };
  },
  /** Words in comments, fields and hidden parts of a file. */
  findOutside: async ({ bytes, words }) => findOutside(await load(bytes), words),
  /**
   * The last step of a redaction, see font-rebuild.js. except: fonts that stay as they are. When a font is not the
   * same after all, the work starts again without it.
   */
  async fonts({ bytes, except = [] }) {
    for (let exceptions = except; ;) {
      const doc = await load(bytes);
      const { failed, ...report } = rebuildFonts(doc, { except: exceptions });
      if (!failed.length) return { bytes: await packPdf(doc), ...report };
      exceptions = [...exceptions, ...failed];
    }
  },
  /** The drawings of comments and fields, as pages. */
  looks: async ({ bytes }) => sheetOfLooks(await load(bytes)),
  attachmentNames: async ({ bytes }) => attachmentNames(await load(bytes)),
  leftovers: async ({ bytes, needles }) => findLeftovers(await load(bytes), needles),
  /**
   * Words of removed texts that stand somewhere else outside the pages, or in the name of the file. visible: places
   * that the user is told about anyway. Returns [{ key, text, places, told, isInName }], see placesOfWords().
   */
  async echoes({ bytes, texts, visible, name }) {
    const words = tellingWords(texts);
    const places = placesOfWords(
      await load(bytes),
      words.map(({ key }) => key),
    );
    const keysIn = text => singleWords(text).map(({ key }) => key);
    const inName = keysIn(name).join(' ');
    return words.map(({ key, text }, i) => ({
      key,
      text,
      places: places[i],
      told: visible.filter(place => keysIn(place.text).includes(key)),
      isInName: key.length > 4 ? inName.includes(key) : inName.split(' ').includes(key),
    }));
  },
  /** For a redaction: the number of signatures, and the file without them. bytes is null when it stays as it is. */
  async unsign({ bytes }) {
    const doc = await load(bytes);
    const { count, isChanged } = dropSignatures(doc);
    return { count, bytes: isChanged ? await writePdf(doc, { useObjectStreams: false }) : null };
  },
  async pictures({ bytes, password, pages, min }) {
    const r = await pictures(await load(bytes, password), { pages, min });
    return {
      list: r.list,
      small: r.small,
      sheet: r.sheet ? await writePdf(r.sheet) : null,
    };
  },
  /** pages: [{ jpeg | png, w, h (points), left, bottom, width, height }] */
  async imagesToPdf({ pages, meta }) {
    const doc = await PDFDocument.create({ updateMetadata: false });
    for (const p of pages) {
      const im = p.png ? await doc.embedPng(p.png) : await doc.embedJpg(p.jpeg),
        g = doc.addPage([p.ptW ?? p.w, p.ptH ?? p.h]);
      g.drawImage(im, {
        x: p.left || 0,
        y: p.bottom || 0,
        width: p.width || (p.ptW ?? p.w),
        height: p.height || (p.ptH ?? p.h),
      });
    }
    if (meta) writeMeta(doc, { set: meta });
    await doc.flush();
    return { bytes: await packPdf(doc) };
  },
  /**
   * Opens a file for a tool: { bytes, locked, signed, isChanged, damage }, see openPdf(). A file with faults comes back
   * repaired, so that the viewer and the engine see the same pages. isSound: that is known, so only the lock is removed.
   */
  async open({ bytes: input, password, isSound }) {
    const signed = has(input, '/ByteRange'); // such entries are never inside other objects
    if (isSound) {
      const locked = await isLocked(input);
      const bytes = locked ? await unlock(input, password) : input;
      return { bytes, locked, signed, isChanged: false, damage: null };
    }
    const { bytes, wasLocked, isChanged, damage } = await openPdf(input, { password });
    return { bytes, locked: wasLocked, signed, isChanged, damage };
  },
};
const has = (b, s) => {
  const k = [...s].map(c => c.charCodeAt(0));
  outer: for (let i = b.indexOf(k[0]); i >= 0; i = b.indexOf(k[0], i + 1)) {
    for (let j = 1; j < k.length; j++) if (b[i + j] !== k[j]) continue outer;
    return true;
  }
  return false;
};
