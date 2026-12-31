// Puts pages of one or more files into a new file without changing them: merge, split, reorder, delete, duplicate.
import {
  inheritedEntry,
  N,
  nameOf,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFNull,
  PDFNumber,
  PDFRef,
} from './doc.js';
import { carryBookmarks } from './carry-bookmarks.js';
import { carryForms } from './carry-forms.js';
import { carryRest } from './carry-rest.js';
import { Copier, isGoTo, namedDests } from './copier.js';
import { readPdf, writePdf } from './open.js';

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const LEFT_OUT = ['Parent', 'Annots', 'B', 'Tabs', 'Thumb', ...INHERITED];
const LETTER_PAPER = [0, 0, 612, 792]; // what viewers assume for a page without a size

/**
 * files: [{ doc, name }]. plan: [{ src, page, rotate } | { blank: [width, height] }], where src is the number of the
 * file. A page can come several times. Returns { doc, report }.
 */
export async function assemble(files, plan, { bookmarksPerFile = false } = {}) {
  const out = await PDFDocument.create({ updateMetadata: false });
  const { context, catalog } = out;
  const report = { droppedLinks: 0, renamedFields: [], notes: [] };
  const sources = files.map((file, number) => new Source(file, number));
  const slots = plan.map(step => {
    const ref = context.nextRef();
    return { step, ref, ...sources[step.src]?.place(step.page, ref) };
  });
  for (const source of sources) source.openCopiers(out);
  for (const slot of slots) context.assign(slot.ref, newPage(slot, out, report));
  const tree = catalog.lookup(N('Pages'));
  tree.set(N('Kids'), context.obj(slots.map(({ ref }) => ref)));
  tree.set(N('Count'), PDFNumber.of(slots.length));
  carryBookmarks(out, sources, bookmarksPerFile);
  carryForms(out, sources, report);
  carryRest(out, sources, report);
  const bytes = await writePdf(out, { useObjectStreams: false });
  return { doc: await readPdf(bytes), report };
}

/**
 * One of the files that pages come from. When a page comes a second time, that is a new round: its notes and fields
 * are copied anew, everything else is shared. So both copies of a form can be filled in, each for itself.
 */
class Source {
  constructor({ doc, name }, number) {
    this.doc = doc;
    this.name = name;
    this.number = number;
    this.pages = doc.getPages();
    this.rounds = [{ places: new Map() }]; // places: from the tag of a page to its reference in the new file
  }

  /** The first copy of every page. */
  get places() {
    return this.rounds[0].places;
  }

  get copier() {
    return this.rounds[0].copier;
  }

  place(number, ref) {
    const page = this.pages[number];
    const { tag } = page.ref;
    let round = this.rounds.find(({ places }) => !places.has(tag));
    if (!round) {
      round = { places: new Map() };
      this.rounds.push(round);
    }
    round.places.set(tag, ref);
    return { source: this, round, page };
  }

  openCopiers(out) {
    const first = new Copier(this.doc, out, this.places, namedDests(this.doc));
    for (const round of this.rounds)
      round.copier =
        round === this.rounds[0] ? first : first.again(new Map([...this.places, ...round.places]));
  }

  /** The tag of the page on which a box of a field stands. What the page says counts more than what the box says. */
  pageOfBox({ ref, field }) {
    this.pagesOfBoxes ??= new Map(
      this.pages.flatMap(page => {
        const list = page.node.lookup(N('Annots'));
        const refs = list instanceof PDFArray ? list.asArray() : [];
        return refs.map(({ tag }) => [tag, page.ref.tag]);
      }),
    );
    return this.pagesOfBoxes.get(ref.tag) ?? field.get(N('P'))?.tag;
  }
}

function newPage({ step, ref, source, round, page }, out, report) {
  const { context, catalog } = out;
  const copy = page
    ? copyPage(page.node, source.copier)
    : context.obj({ MediaBox: [0, 0, ...step.blank] });
  copy.set(N('Type'), N('Page'));
  copy.set(N('Parent'), catalog.get(N('Pages')));
  if (!copy.has(N('MediaBox'))) copy.set(N('MediaBox'), context.obj(LETTER_PAPER));
  if (!copy.has(N('Resources'))) copy.set(N('Resources'), context.obj({}));
  if (step.rotate) {
    const angle = (copy.lookup(N('Rotate'))?.asNumber?.() || 0) + step.rotate;
    copy.set(N('Rotate'), PDFNumber.of(((angle % 360) + 360) % 360));
  }
  if (!page) return copy;
  const annotations = copyAnnotations(page.node, source.doc.context, round.copier, report);
  for (const annotation of annotations) {
    const dict = context.lookup(annotation);
    dict.set(N('P'), ref);
  }
  if (annotations.length) copy.set(N('Annots'), context.obj(annotations));
  return copy;
}

function copyPage(leaf, copier) {
  const copy = copier.dict(leaf, LEFT_OUT);
  for (const key of INHERITED) {
    const value = inheritedEntry(leaf, key);
    if (value !== undefined) copy.set(N(key), copier.copy(value));
  }
  return copy;
}

/** Notes, links and boxes of fields. Links to pages that stay behind are left out and counted. */
function copyAnnotations(leaf, context, copier, report) {
  const list = leaf.lookup(N('Annots'));
  const copies = [];
  if (!(list instanceof PDFArray)) return copies;
  for (const entry of list.asArray()) {
    const annotation = context.lookup(entry);
    if (!(annotation instanceof PDFDict)) continue;
    if (isLinkToMissingPage(annotation, copier)) report.droppedLinks++;
    else copies.push(copier.copy(entry));
  }
  return copies.filter(copy => copy !== PDFNull);
}

function isLinkToMissingPage(annotation, copier) {
  if (nameOf(annotation.lookup(N('Subtype'))) !== 'Link') return false;
  const action = annotation.lookup(N('A'));
  const dest = annotation.lookup(N('Dest')) || (isGoTo(action) ? action.lookup(N('D')) : null);
  const page = dest && copier.pageOf(dest);
  return page instanceof PDFRef && !copier.pages.has(page.tag);
}
