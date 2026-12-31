// Pages, forms, patterns and fonts name the things they draw with in dictionaries (Resources). Here every name goes
// that the content does not use. Otherwise a page would keep, for example, a photo that is no longer drawn on it.
import {
  N,
  PDFArray,
  PDFDict,
  PDFStream,
  inherited,
  inheritedEntry,
  nameOf,
  pageContent,
  streamBytes,
} from './doc.js';
import { operands, scan } from './content.js';

/** What an instruction names, and how many operands follow after the name. */
const NAMED_BY = {
  __proto__: null,
  Tf: ['Font', 1],
  Do: ['XObject', 0],
  gs: ['ExtGState', 0],
  sh: ['Shading', 0],
  cs: ['ColorSpace', 0],
  CS: ['ColorSpace', 0],
  scn: ['Pattern', 0],
  SCN: ['Pattern', 0],
  BDC: ['Properties', 0],
  DP: ['Properties', 0],
};
const KINDS = [...new Set(Object.values(NAMED_BY).map(([kind]) => kind))];
/** Colour spaces that count without being named. */
const DEFAULTS = /^Default(Gray|RGB|CMYK)$/;

/** Takes unused names out of all dictionaries. Returns how many there were. */
export function pruneResources(doc) {
  const pruner = new Pruner(doc.context);
  for (const page of doc.getPages()) {
    pruner.prune(page.node, inherited(page.node, 'Resources'), [pageContent(page.node)]);
    for (const look of looksOn(page)) pruner.pruneStream(look);
  }
  dropInherited(doc);
  return pruner.count;
}

/** What the page tree hands down to its pages would stay when they have dictionaries of their own. */
function dropInherited(doc) {
  const parents = new Set();
  for (const { node } of doc.getPages()) {
    const entry = inheritedEntry(node, 'Resources');
    if (entry) node.set(N('Resources'), entry);
    for (let parent = node.lookup(N('Parent')); parent && !parents.has(parent);) {
      parents.add(parent);
      parent = parent.lookup(N('Parent'));
    }
  }
  for (const parent of parents) parent.delete(N('Resources'));
}

/** The looks of comments and fields are drawn like pages. */
function looksOn(page) {
  const comments = page.node.lookup(N('Annots'));
  if (!(comments instanceof PDFArray)) return [];
  return comments.asArray().flatMap((_, i) => {
    const looks = comments.lookup(i)?.lookup?.(N('AP'));
    if (!(looks instanceof PDFDict)) return [];
    return looks.keys().flatMap(key => {
      const look = looks.lookup(key);
      if (look instanceof PDFStream) return [look];
      return look instanceof PDFDict ? look.keys().map(state => look.lookup(state)) : [];
    });
  });
}

class Pruner {
  constructor(context) {
    this.context = context;
    this.done = new Set(); // forms, patterns and fonts with a dictionary of their own
    this.count = 0;
  }

  pruneStream(stream) {
    if (!(stream instanceof PDFStream) || this.done.has(stream)) return;
    this.done.add(stream);
    this.prune(stream.dict, stream.dict.lookup(N('Resources')), [streamBytes(stream)]);
  }

  /** The letters of a Type 3 font are drawings that share a dictionary. */
  pruneFont(font) {
    if (this.done.has(font)) return;
    this.done.add(font);
    this.prune(font, font.lookup(N('Resources')), drawingsIn(font).map(streamBytes));
  }

  /** Gives the holder of a dictionary a copy without the names that none of the contents uses. */
  prune(holder, resources, contents) {
    if (!(resources instanceof PDFDict)) return;
    const used = new Set();
    for (const bytes of contents) {
      if (!bytes) return; // it cannot be read, so nobody knows what it uses
      if (!this.collect(bytes, resources, used, new Set())) return;
    }
    const pruned = resources.clone(this.context);
    let isChanged = false;
    for (const kind of KINDS) {
      const list = resources.lookup(N(kind));
      if (!(list instanceof PDFDict)) continue;
      const unused = list.keys().filter(key => !used.has(kind + '/' + key.decodeText()));
      const doomed = unused.filter(key => !DEFAULTS.test(key.decodeText()));
      if (!doomed.length) continue;
      const shorter = list.clone(this.context);
      for (const key of doomed) shorter.delete(key);
      if (shorter.keys().length) pruned.set(N(kind), shorter);
      else pruned.delete(N(kind));
      this.count += doomed.length;
      isChanged = true;
    }
    if (isChanged) holder.set(N('Resources'), pruned);
  }

  /**
   * Adds all names that some content uses, as 'Font/F1'. A form without a dictionary of its own uses the one of the
   * page. Returns false when a part of the content cannot be read.
   */
  collect(bytes, resources, used, guests) {
    const things = [];
    const add = (kind, name) => {
      const key = kind + '/' + name;
      if (used.has(key)) return;
      used.add(key);
      const list = resources.lookup(N(kind));
      if (list instanceof PDFDict) things.push(list.lookup(N(name)));
    };
    for (const [operator, args, start, end] of scan(bytes)) {
      if (operator === 'BI') {
        for (const name of namesIn(bytes, start, end)) add('ColorSpace', name);
        continue;
      }
      const [kind, after] = NAMED_BY[operator] || [];
      const name = kind && args[args.length - 1 - after];
      if (typeof name === 'string' && name.startsWith('/')) add(kind, name.slice(1));
    }
    return things.every(thing => this.follow(thing, resources, used, guests, add));
  }

  /** Something that is drawn can draw other things. guests: forms that use the dictionary of the page. */
  follow(thing, resources, used, guests, add) {
    if (thing instanceof PDFStream) {
      const space = nameOf(thing.dict.lookup(N('ColorSpace')));
      if (space) add('ColorSpace', space); // not allowed for pictures, but some programs do it
      const isDrawn =
        nameOf(thing.dict.lookup(N('Subtype'))) === 'Form' || thing.dict.get(N('PatternType'));
      if (!isDrawn) return true;
      if (thing.dict.lookup(N('Resources')) instanceof PDFDict) {
        this.pruneStream(thing);
        return true;
      }
      if (guests.has(thing)) return true;
      guests.add(thing);
      const bytes = streamBytes(thing);
      return !!bytes && this.collect(bytes, resources, used, guests);
    }
    if (!(thing instanceof PDFDict)) return true;
    const mask = thing.lookup(N('SMask'));
    if (mask instanceof PDFDict)
      return this.follow(mask.lookup(N('G')), resources, used, guests, add);
    if (nameOf(thing.lookup(N('Subtype'))) !== 'Type3') return true;
    if (thing.lookup(N('Resources')) instanceof PDFDict) {
      this.pruneFont(thing);
      return true;
    }
    return drawingsIn(thing).every(drawing => {
      const bytes = streamBytes(drawing);
      return !!bytes && this.collect(bytes, resources, used, guests);
    });
  }
}

/** The drawings of the letters of a Type 3 font. */
function drawingsIn(font) {
  const letters = font.lookup(N('CharProcs'));
  if (!(letters instanceof PDFDict)) return [];
  return letters
    .keys()
    .map(name => letters.lookup(name))
    .filter(thing => thing instanceof PDFStream);
}

/** The names in the settings of a picture that stands in the content itself. */
function namesIn(bytes, start, end) {
  let at = start + 2;
  while (at < end && !(bytes[at] === 73 && bytes[at + 1] === 68 && bytes[at - 1] <= 32)) at++; // ID
  return operands(bytes, start + 2, at)
    .filter(value => typeof value === 'string' && value.startsWith('/'))
    .map(name => name.slice(1));
}
