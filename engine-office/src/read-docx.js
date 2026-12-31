// Reads Word files (DOCX): page setup, headers and footers, styles, lists, tables, footnotes, pictures.
import { readableContent } from './docx-drawings.js';
import { namedBookmarks, unclosedFields } from './docx-fields.js';
import { Lists } from './docx-lists.js';
import { LookReader, isOn } from './docx-looks.js';
import { readParagraph } from './docx-paragraph.js';
import { readSections } from './docx-sections.js';
import { Styles } from './docx-styles.js';
import { readTable } from './docx-table.js';
import { noteBookmark } from './docx-text.js';
import { Warn } from './warn.js';
import { FileError, all, at, kid, kids, openZip, parseXml, path, rels } from './xmlzip.js';

const WORD_2007 = 12; // the version that a file belongs to when it does not name one
const NOTE_SIZE = 9; // points

const isDeleted = element => Boolean(element.closest('del, moveFrom'));

/** Whether the mark at the end of a paragraph was deleted. What the paragraph still holds then begins the next one. */
function isJoinedToNext(paragraph) {
  const mark = path(paragraph, 'pPr', 'rPr');
  return Boolean(kid(mark, 'del') ?? kid(mark, 'moveFrom'));
}

/** Writes a paragraph and forgets what was waiting for it. */
function writeParagraph(paragraph, place) {
  const { out, context, joined, bookmarks } = place;
  out.push(...readParagraph(paragraph, context, { joined, bookmarks }));
  place.joined = [];
  place.bookmarks = [];
}

/** Writes joined paragraphs that no other paragraph follows. Without text, nothing is left of them. */
function endJoined(place) {
  const { joined } = place;
  const hasText = joined.some(each => all(each, 'r').some(run => !isDeleted(run)));
  const last = joined.pop();
  if (hasText) writeParagraph(last, place);
  place.joined = [];
}

function addParagraph(paragraph, place) {
  if (isJoinedToNext(paragraph)) {
    place.joined.push(paragraph);
    return;
  }
  writeParagraph(paragraph, place);
  const settings = path(paragraph, 'pPr', 'sectPr');
  if (settings) place.sections?.push({ settings, blocks: place.out.splice(0) });
}

function addTable(element, place) {
  endJoined(place);
  const table = readTable(element, place.context);
  if (table.rows.length) place.out.push(table);
}

const warningOf = code => (element, place) => place.context.file.warnings.add(code);

const BLOCK_PARTS = {
  p: addParagraph,
  tbl: addTable,
  sdt: (part, place) => readBlocks(kid(part, 'sdtContent'), place),
  AlternateContent: (part, place) => readBlocks(readableContent(part), place),
  ins: readBlocks,
  moveTo: readBlocks,
  customXml: readBlocks,
  altChunk: warningOf('imported'),
  subDoc: warningOf('subdocs'),
  bookmarkStart: noteBookmark,
};

function readBlocks(element, place) {
  for (const part of kids(element)) BLOCK_PARTS[part.localName]?.(part, place);
}

/** Reads paragraphs and tables. sections: a list that gets the sections that end between them. */
function blocksOf(element, context, sections) {
  const place = {
    out: [],
    context,
    sections,
    joined: [], // paragraphs that belong to the next one
    bookmarks: [], // names that wait for the next paragraph
  };
  readBlocks(element, place);
  endJoined(place);
  return place.out;
}

/**
 * What everything in one part of the file has in common, for example in the text, a header or a footnote:
 * file: what openDocument gives, links: the files that the part names
 * fields: the fields that are open, unclosed: marks of fields that never end, namedBookmarks: those whose page is needed
 * cell: in a table, the look that it gives to its text: { paragraph, text, shade }.
 */
const contextOf = (file, element, links, isRunningHead = false) => ({
  file,
  links,
  fields: [],
  unclosed: unclosedFields(element),
  namedBookmarks: namedBookmarks(element),
  isRunningHead,
});

function openDocument(bytes) {
  const zip = openZip(bytes);
  const xml = name => parseXml(zip.text(name));
  const targetOf = (links, type) => Object.values(links).find(link => link.type === type)?.target;
  const about = rels(zip, '');
  const main = targetOf(about, 'officeDocument') || 'word/document.xml';
  const document = xml(main);
  if (document?.localName !== 'document') throw new FileError('damaged', 'no document part');
  const links = rels(zip, main);
  const folder = main.slice(0, main.lastIndexOf('/') + 1);
  const part = type => xml(targetOf(links, type) || `${folder}${type}.xml`);
  const warnings = new Warn();
  const looks = new LookReader(xml(targetOf(links, 'theme') || folder + 'theme/theme1.xml'));
  const styles = new Styles(part('styles'), looks);
  const settings = part('settings');
  const version = kids(kid(settings, 'compat'), 'compatSetting').find(
    setting => at(setting, 'w:name') === 'compatibilityMode',
  );
  return {
    zip,
    xml,
    warnings,
    looks,
    styles,
    settings,
    links,
    blocksOf,
    targetOf,
    body: kid(document, 'body'),
    properties: xml(targetOf(about, 'core-properties') || 'docProps/core.xml'),
    lists: new Lists(part('numbering'), looks, styles, warnings),
    compatibility: Number(at(version, 'w:val') || WORD_2007),
    pictures: new Map(),
    notes: [], // the footnotes and endnotes in the order of their marks: { kind, id }
  };
}

/** Gives the blocks of a header or footer by its id. Sections can share them. */
function headReader(file) {
  const heads = new Map();
  return id => {
    const name = file.links[id]?.target;
    if (!name) return null;
    if (!heads.has(name)) {
      const element = file.xml(name);
      heads.set(name, blocksOf(element, contextOf(file, element, rels(file.zip, name), true)));
    }
    return heads.get(name);
  };
}

/** The footnotes and endnotes with their numbers. A note can hold another one, so the list can grow meanwhile. */
function readNotes(file) {
  const parts = new Map();
  const partOf = kind => {
    if (!parts.has(kind)) {
      const name = file.targetOf(file.links, kind);
      parts.set(kind, name ? { root: file.xml(name), links: rels(file.zip, name) } : {});
    }
    return parts.get(kind);
  };
  const blocks = [];
  for (const [index, { kind, id }] of file.notes.entries()) {
    const { root, links } = partOf(kind);
    const note = kids(root).find(element => at(element, 'w:id') === id);
    if (!note) continue;
    const found = blocksOf(note, contextOf(file, note, links));
    const runs = found.find(block => block.t === 'p')?.runs;
    runs?.unshift({ x: `${index + 1}. `, size: runs.find(run => run.size)?.size || NOTE_SIZE });
    blocks.push(...found);
  }
  return blocks;
}

function warnOfTheRest({ body, warnings, notes }) {
  const count = (...names) => names.reduce((sum, name) => sum + all(body, name).length, 0);
  warnings.add('tracked', count('ins', 'del', 'moveFrom', 'moveTo'));
  warnings.add('comments', count('commentReference'));
  warnings.add('pageborders', count('pgBorders'));
  warnings.add('footnotes', notes.length);
}

/** Reads a Word file into the model { meta, sections, warnings }. */
export function readDocx(bytes) {
  const file = openDocument(bytes);
  const { body, properties, settings, warnings } = file;
  const parts = [];
  const rest = blocksOf(body, contextOf(file, body, file.links), parts);
  parts.push({ settings: kid(body, 'sectPr'), blocks: rest });
  const hasEvenHeads = isOn(kid(settings, 'evenAndOddHeaders'));
  const sections = readSections(parts, { headOf: headReader(file), hasEvenHeads, warnings });
  warnOfTheRest(file);
  const notes = readNotes(file);
  if (notes.length) sections.at(-1).blocks.push({ t: 'hr' }, ...notes);
  const property = name => kid(properties, name)?.textContent || '';
  return {
    meta: { title: property('title'), author: property('creator') },
    sections,
    warnings: warnings.list(),
  };
}
