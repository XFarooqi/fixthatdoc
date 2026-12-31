// The text of a paragraph in a Word file: letters, fields, links, notes, formulas and pictures, as runs of the model.
import { readableContent } from './docx-drawings.js';
import {
  hasStoredText,
  isAutomaticDate,
  linkOfField,
  pageField,
  resultOfField,
} from './docx-fields.js';
import { over, textRun } from './docx-looks.js';
import { addDrawing } from './docx-pictures.js';
import { formulaPieces } from './formula.js';
import { isSymbolFont, readSigns } from './symbol-fonts.js';
import { all, at, kid, kids } from './xmlzip.js';

const isShown = fields => fields.every(field => field.hasResult); // the instructions of a field are not
const textOf = runs => runs.map(run => run.x ?? '').join('');

/** Text in the look of its run. In a symbol font, letters stand for signs. */
function addText(text, look, line) {
  const { out, base, fields, context } = line;
  const { warnings } = context.file;
  if (!isShown(fields)) return;
  if (look.vanish) {
    if (text.trim()) warnings.add('hidden');
    return;
  }
  const signs = readSigns(text, look.font);
  warnings.add('signs', signs.unknown, look.font);
  const font = isSymbolFont(look.font) ? base.font : look.font;
  const href = fields.at(-1)?.href ?? look.href;
  out.push(textRun({ ...look, font, href }, signs.text));
}

/* ---------- fields: see docx-fields.js ---------- */

/** Shows a field for which the file holds no text. */
function addFieldWithoutText({ code, form, hasResult }, look, line) {
  const { warnings } = line.context.file;
  const { text, isFormula, missing } = resultOfField(code, form);
  if (text) addText(text, look, line);
  if (isFormula) warnings.add('equations');
  if (missing && !hasResult) warnings.add('fields', 1, missing);
}

const beginField = ({ fields }, field) => fields.push({ code: '', ...field });

/** From here on, the text is what Word last showed for the innermost open field. */
function beginResult({ fields, out }) {
  const field = fields.at(-1);
  if (!field) return;
  field.hasResult = true;
  field.href = linkOfField(field.code);
  field.out = out;
  field.runsBefore = out.length;
}

function endField(look, line) {
  const { out, fields, context } = line;
  const field = fields.pop();
  if (!field || look.vanish || !isShown(fields)) return;
  // The result of some fields has several paragraphs, for example a table of contents.
  if (field.hasResult && field.out !== out) return;
  const stored = field.hasResult ? out.slice(field.runsBefore) : [];
  const page = pageField(field.code);
  // In the text, the page is only known after the lines are broken, so there the stored number has to do.
  const isLaidOut = page && (page.field !== 'PAGE' || context.isRunningHead);
  if (isLaidOut) {
    out.length -= stored.length;
    out.push({ ...(stored[0] ?? textRun(look, '')), x: textOf(stored) || '1', ...page });
  } else if (!stored.length) addFieldWithoutText(field, look, line);
  else if (isAutomaticDate(field.code)) context.file.warnings.add('autodate', 1, textOf(stored));
}

function readFieldMark(mark, look, line) {
  if (line.context.unclosed.has(mark)) return;
  const type = at(mark, 'w:fldCharType');
  if (type === 'begin') beginField(line, { form: kid(mark, 'ffData') });
  if (type === 'separate') beginResult(line);
  if (type === 'end') endField(look, line);
}

function addInstruction(part, look, { fields }) {
  if (fields.length) fields.at(-1).code += part.textContent;
}

/* ---------- what stands in a run (w:r) ---------- */

function addBreak(part, look, { out, fields }) {
  if (!isShown(fields)) return;
  const isPageBreak = at(part, 'w:type') === 'page';
  out.push(isPageBreak ? { br: 'page' } : { br: 'line', size: look.size });
}

function addTab(part, look, { out, fields }) {
  if (!isShown(fields)) return;
  const color = look.color === 'auto' ? undefined : look.color;
  out.push({ tab: 1, size: look.size, font: look.font, color });
}

/** A sign by its code in a font, mostly a symbol font. */
function addSign(part, look, line) {
  const sign = String.fromCharCode(parseInt(at(part, 'w:char'), 16));
  addText(sign, { ...look, font: at(part, 'w:font') ?? 'Symbol' }, line);
}

/** Small letters above a word that say how it is read. They follow in brackets here. */
function addWordWithReading(part, look, line) {
  readInline(kid(part, 'rubyBase'), line);
  const texts = all(kid(part, 'rt'), 't').map(text => text.textContent);
  const reading = texts.join('');
  if (reading) addText(` (${reading})`, look, line);
}

function addNoteMark(part, look, { out, context }) {
  const { notes } = context.file;
  const kind = part.localName === 'footnoteReference' ? 'footnotes' : 'endnotes';
  notes.push({ kind, id: at(part, 'w:id') });
  out.push(textRun({ ...look, sup: true }, String(notes.length)));
}

function addObject(part, look, line) {
  line.context.file.warnings.add('objects');
  addDrawing(part, look, line);
}

const RUN_PARTS = {
  t: (part, look, line) => addText(part.textContent, look, line),
  noBreakHyphen: (part, look, line) => addText('\u2011', look, line),
  sym: addSign,
  tab: addTab,
  ptab: addTab,
  br: addBreak,
  cr: addBreak,
  pgNum: (part, look, { out }) => out.push({ ...textRun(look, '1'), field: 'PAGE' }),
  fldChar: readFieldMark,
  instrText: addInstruction,
  drawing: addDrawing,
  pict: addDrawing,
  object: addObject,
  ruby: addWordWithReading,
  footnoteReference: addNoteMark,
  endnoteReference: addNoteMark,
  AlternateContent: (part, look, line) => readRunParts(readableContent(part), look, line),
};

function readRunParts(run, look, line) {
  for (const part of kids(run)) RUN_PARTS[part.localName]?.(part, look, line);
}

function readRun(run, line) {
  const { looks, styles } = line.context.file;
  const own = looks.text(kid(run, 'rPr'));
  const style = own.rStyle ? styles.textLook(own.rStyle) : {};
  const look = over(over(line.base, style), own);
  readRunParts(run, line.href ? { ...look, href: line.href } : look, line);
}

/* ---------- what stands in a paragraph ---------- */

function readLink(part, line) {
  const href = line.context.links[at(part, 'r:id')]?.target;
  readInline(part, href ? { ...line, href } : line);
}

/** A field written in one element, with its text inside. */
function readSimpleField(part, line) {
  const { looks } = line.context.file;
  const look = over(line.base, looks.text(kid(kid(part, 'r'), 'rPr')));
  beginField(line, { code: at(part, 'w:instr') ?? '' });
  if (hasStoredText(part)) beginResult(line);
  readInline(part, line);
  endField(look, line);
}

function readFormula(formula, line) {
  line.context.file.warnings.add('equations');
  for (const { x, sup, sub } of formulaPieces(formula))
    addText(x, { ...line.base, i: true, sup, sub }, line);
}

/** Every formula of the group has a line of its own. */
function readFormulas(group, line) {
  for (const [place, formula] of kids(group, 'oMath').entries()) {
    if (place) line.out.push({ br: 'line', size: line.base.size });
    readFormula(formula, line);
  }
}

/** Keeps the place of a bookmark when a table of contents names its page. place: a line, or the place of a block. */
export function noteBookmark(part, { context, bookmarks }) {
  const name = at(part, 'w:name');
  if (context.namedBookmarks.has(name)) bookmarks.push(name);
}

const INLINE_PARTS = {
  r: readRun,
  hyperlink: readLink,
  fldSimple: readSimpleField,
  sdt: (part, line) => readInline(kid(part, 'sdtContent'), line),
  AlternateContent: (part, line) => readInline(readableContent(part), line),
  oMath: readFormula,
  oMathPara: readFormulas,
  subDoc: (part, line) => line.context.file.warnings.add('subdocs'),
  bookmarkStart: noteBookmark,
  ins: readInline,
  moveTo: readInline,
  smartTag: readInline,
  customXml: readInline,
  dir: readInline,
  bdo: readInline,
};

/**
 * Reads what stands in a paragraph into a line:
 * out: the runs found, floats: the pictures beside them, boxes: the text boxes
 * base: the look of the paragraph, href: the address of the link around the text
 * fields: the fields that are open, bookmarks: the names found
 * context: the part of the file, see read-docx.js.
 */
export function readInline(element, line) {
  for (const part of kids(element)) INLINE_PARTS[part.localName]?.(part, line);
}
