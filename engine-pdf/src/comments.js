// The comments, links and fields of a page: what they say, and how to remove them without a trace.
import { around } from './boxes.js';
import {
  N,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFRef,
  PDFStream,
  PDFString,
  nameOf,
  numbers,
} from './doc.js';
import { dropDeadFields, forgetChoices } from './forms.js';
import { textsOf } from './strings.js';

export function commentsOf(page) {
  const list = page.node.lookup(N('Annots'));
  if (!(list instanceof PDFArray)) return [];
  return list.asArray().flatMap((_, i) => {
    const comment = list.lookup(i);
    return comment instanceof PDFDict ? [comment] : [];
  });
}

export function kindOf(comment) {
  const type = nameOf(comment.lookup(N('Subtype')));
  return { Widget: 'field', Link: 'link' }[type] || 'comment';
}

/**
 * What a reader can see of a comment or field: its text, its author, its value. Several boxes of a form can
 * belong to one field and share its value.
 */
export function visibleTexts(comment) {
  const isField = kindOf(comment) === 'field';
  const texts = [];
  const add = value => {
    if (value instanceof PDFString || value instanceof PDFHexString) texts.push(...textsOf(value));
    if (value instanceof PDFArray) value.asArray().forEach((_, i) => add(value.lookup(i)));
  };
  for (const key of isField ? ['V', 'Opt'] : ['Contents', 'T', 'Subj']) {
    let holder = comment;
    for (let depth = 0; isField && depth < 32 && !holder.get(N(key)); depth++) {
      const parent = holder.lookup(N('Parent'));
      if (!(parent instanceof PDFDict)) break;
      holder = parent;
    }
    add(holder.lookup(N(key)));
  }
  const caption = isField ? comment.lookup(N('MK')) : null;
  if (caption instanceof PDFDict) add(caption.lookup(N('CA')));
  return texts;
}

/** Fields and free text show their words on the page. Of all other comments one only sees a sign or a colour. */
export const showsItsText = comment =>
  /^(Widget|FreeText)$/.test(nameOf(comment.lookup(N('Subtype'))));

/** The place of a comment on its page, or null. */
export function rectOf(comment) {
  const corners = numbers(comment.lookup(N('Rect')));
  return corners.length === 4 ? around([corners.slice(0, 2), corners.slice(2)]) : null;
}

/** All drawings that show a comment or field: at rest, under the mouse, for each state of a tick box. */
export function looksOf(comment) {
  const { context } = comment;
  const looks = comment.lookup(N('AP'));
  if (!(looks instanceof PDFDict)) return [];
  return looks
    .values()
    .map(value => context.lookup(value))
    .flatMap(look => (look instanceof PDFDict ? look.values().map(v => context.lookup(v)) : [look]))
    .filter(look => look instanceof PDFStream);
}

/* ---------- removing ---------- */

/**
 * Removes comments with their replies and everything that points to them. links: more references to change, see
 * redirect(). Returns the number of comments that are gone and what they said.
 */
export function dropComments(doc, doomed, links = new Map()) {
  const pages = doc.getPages();
  const gone = new Set(doomed);
  const all = pages.flatMap(commentsOf);
  for (let count = -1; count !== gone.size;) {
    count = gone.size;
    for (const comment of all)
      if (gone.has(comment.lookup(N('IRT'))) || (isPopup(comment) && gone.has(parentOf(comment))))
        gone.add(comment);
  }
  forgetChoices(doc, gone);
  for (const page of pages) {
    const list = page.node.lookup(N('Annots'));
    if (!(list instanceof PDFArray)) continue;
    const stays = PDFArray.withContext(doc.context);
    list.asArray().forEach((ref, i) => {
      if (!gone.has(list.lookup(i))) stays.push(ref);
      else if (ref instanceof PDFRef) links.set(ref.tag, null);
    });
    if (stays.size() < list.size()) page.node.set(N('Annots'), stays);
  }
  redirect(doc.context, links);
  if (gone.size) dropDeadFields(doc, { withSignatures: true });
  return {
    comments: [...gone].filter(comment => !isPopup(comment)).length,
    texts: [...gone].flatMap(textsIn),
  };
}

const isPopup = comment => nameOf(comment.lookup(N('Subtype'))) === 'Popup';
const parentOf = comment => comment.lookup(N('Parent'));

/** What a comment or field says. The address of a link counts as well. */
function textsIn(comment) {
  const action = comment.lookup(N('A'));
  const address = action instanceof PDFDict ? action.lookup(N('URI')) : null;
  return [...visibleTexts(comment), ...(address?.asBytes ? textsOf(address) : [])];
}

/**
 * Changes references in the whole file. links: Map from the tag of an object to the one that takes its place, or
 * to null when it is gone. An object that nothing points to is not written.
 */
function redirect(context, links) {
  if (!links.size) return;
  const isLost = value =>
    (value instanceof PDFRef && links.get(value.tag) === null) ||
    (value instanceof PDFDict && isLostLink(value));
  // The structure of a page points to its comments through small dictionaries of their own.
  const isLostLink = dict => nameOf(dict.get(N('Type'))) === 'OBJR' && isLost(dict.get(N('Obj')));
  for (const [ref, object] of context.enumerateIndirectObjects())
    if (object instanceof PDFDict && isLostLink(object)) links.set(ref.tag, null);
  const waiting = context.enumerateIndirectObjects().map(([, object]) => object);
  while (waiting.length) {
    const object = waiting.pop();
    const holder = object instanceof PDFStream ? object.dict : object;
    if (!(holder instanceof PDFDict) && !(holder instanceof PDFArray)) continue;
    const keys = holder instanceof PDFDict ? holder.keys() : holder.asArray().map((_, i) => i);
    for (const key of keys.reverse()) {
      const value = holder.get(key);
      if (isLost(value)) {
        if (holder instanceof PDFDict) holder.delete(key);
        else holder.remove(key);
      } else if (value instanceof PDFRef) {
        if (links.has(value.tag)) holder.set(key, links.get(value.tag));
      } else waiting.push(value);
    }
  }
}
