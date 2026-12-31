// Which glyph a code shows in a TrueType font with one byte for each letter. The PDF format leaves room here, see
// 9.6.6.4, and programs use it. So the question is put to three of them: PDFium, pdf.js, and Poppler, which stays
// close to the text of the format. Only when they agree is it known what the page looks like.
import { CannotRebuild } from './font-bytes.js';
import { MAC_ROMAN, STANDARD, WIN_ANSI, textOf } from './glyph-names.js';

const SYMBOLIC = 4;
const NONSYMBOLIC = 32;
const SYMBOL_PAGES = [0, 0xf000, 0xf100, 0xf200]; // where fonts with signs keep their 256 codes

/**
 * font: { program, flags, encoding, toUnicode }. Returns a function from a code to a glyph number, 0 when no
 * program finds one.
 */
export function glyphFinder(font) {
  const maps = new Charmaps(font.program);
  const readers = [asPdfium, asPdfjs, asPoppler].map(reader => reader(font, maps));
  const { program } = font;
  const drawn = glyph => (program.box(glyph) ? program.shape(glyph) : '');
  const look = glyph => drawn(program.has(glyph) ? glyph : 0); // for missing letters there is a sign
  return code => {
    const found = readers.map(glyphOf => glyphOf(code));
    if (new Set(found.map(look)).size > 1)
      throw new CannotRebuild('programs do not agree about the look of some letters');
    return found.find(glyph => glyph && program.has(glyph)) ?? 0;
  };
}

/** The tables of a font from codes to glyphs. Those that are missing find nothing. */
class Charmaps {
  constructor(program) {
    this.program = program;
    const maps = program.charmaps();
    const find = (platform, encoding) =>
      maps.find(map => map.platform === platform && map.encoding === encoding)?.glyphOf;
    this.windows = find(3, 1);
    this.symbols = find(3, 0);
    this.mac = find(1, 0);
    this.unicode = maps.find(({ platform }) => platform === 0)?.glyphOf;
  }

  /** The first of the named tables that the font has. */
  first = (...names) => names.find(name => this[name]) ?? null;

  bySymbol(code, pages = SYMBOL_PAGES) {
    for (const page of pages) {
      const glyph = this.symbols(page + code);
      if (glyph) return glyph;
    }
    return 0;
  }

  byMacName(name) {
    const code = MAC_ROMAN.indexOf(name);
    return code < 0 ? 0 : this.mac(code);
  }

  /** Looks for the name itself, which the font can hold in its "post" table. */
  byName(name) {
    this.names ??= this.program.names();
    return name ? Math.max(0, this.names.indexOf(name)) : 0;
  }
}

/** The first character of a text as a number. */
const point = text => text?.codePointAt(0);
const pointOfName = name => (name ? point(textOf(name)) : undefined);
const isPublic = base => base === 'WinAnsiEncoding' || base === 'MacRomanEncoding';

/** CPDF_TrueTypeFont::LoadGlyphMap */
function asPdfium({ flags, encoding, toUnicode }, maps) {
  const isNonsymbolic = !!(flags & NONSYMBOLIC);
  if (!(isPublic(encoding.base) && !encoding.changes.size) && !isNonsymbolic)
    return directlyInPdfium(maps);
  const table = isNonsymbolic
    ? maps.first('windows', 'mac', 'symbols')
    : maps.first('windows', 'symbols', 'mac');
  const base = baseInPdfium(encoding, flags, maps);
  const inTable = code => (table && code ? maps[table](code) : 0);
  const byName = { windows: name => inTable(pointOfName(name)), mac: name => maps.byMacName(name) };
  return code => {
    const name = encoding.changes.get(code) ?? base?.[code];
    if (!name) return inTable(code);
    const glyph = table === 'symbols' ? maps.bySymbol(code) : (byName[table]?.(name) ?? 0);
    return glyph || maps.byName(name) || inTable(point(toUnicode?.(code)));
  };
}

/** A font that says it has signs and still names an encoding gets the one that fits to its tables. */
function baseInPdfium(encoding, flags, maps) {
  const known = { WinAnsiEncoding: WIN_ANSI, MacRomanEncoding: MAC_ROMAN }[encoding.base];
  const isSymbolic = !!(flags & SYMBOLIC);
  if (!known) return encoding.isThere || !isSymbolic ? STANDARD : null;
  if (!isSymbolic) return known;
  const hasWindows = !!maps.first('windows', 'symbols', 'unicode');
  if (known === WIN_ANSI) return hasWindows ? known : maps.mac ? MAC_ROMAN : null;
  return maps.mac ? known : hasWindows ? WIN_ANSI : null;
}

function directlyInPdfium(maps) {
  const codes = Array.from({ length: 256 }, (_, code) => code);
  if (maps.symbols && codes.some(code => maps.bySymbol(code))) return code => maps.bySymbol(code);
  const table = maps.first('mac', 'windows', 'unicode');
  return table ? maps[table] : code => code;
}

/** Font.checkAndRepair in pdf.js */
function asPdfjs({ flags, encoding, toUnicode }, maps) {
  const isSymbolic = !!(flags & SYMBOLIC);
  const hasEncoding = isPublic(encoding.base) || encoding.changes.size > 0;
  if (isSymbolic && maps.symbols)
    return code => maps.bySymbol(code, [0, 0xf000]) || maps.byName(encoding.nameOf(code));
  const table = hasEncoding
    ? maps.first('windows', 'mac', 'unicode')
    : maps.first('mac', 'unicode', 'windows');
  if (!table) return code => maps.byName(encoding.nameOf(code));
  if (table === 'unicode') return code => maps.byName(encoding.nameOf(code)) || maps.unicode(code);
  if (!hasEncoding || isSymbolic)
    return code => maps[table](code) || maps.byName(encoding.nameOf(code));
  return code => {
    const name = encoding.nameOf(code) ?? STANDARD[code];
    if (!name) return 0;
    if (table === 'mac') return maps.byMacName(name) || maps.byName(name);
    const char = pointOfName(name) ?? point(toUnicode?.(code));
    return (char && maps.windows(char)) || maps.byName(name);
  };
}

/** Gfx8BitFont::getCodeToGIDMap in Poppler */
function asPoppler({ flags, encoding, toUnicode }, maps) {
  if (!encoding.isThere) {
    const table = maps.first('mac', 'symbols', 'windows', 'unicode');
    if (!table) return () => 0;
    return code => (table === 'symbols' ? maps.bySymbol(code, [0, 0xf000]) : maps[table](code));
  }
  const signs = flags & SYMBOLIC ? ['symbols', 'mac'] : ['mac'];
  const table = maps.first('windows', 'unicode', ...signs);
  const nameAt = code => encoding.nameOf(code) ?? WIN_ANSI[code];
  const find = code => {
    if (!table) return 0;
    if (table === 'mac') return maps.byMacName(nameAt(code));
    if (table === 'symbols') return maps.bySymbol(code, [0, 0xf000]);
    const char = pointOfName(nameAt(code)) ?? point(toUnicode?.(code));
    return char ? maps[table](char) : 0;
  };
  return code => find(code) || maps.byName(nameAt(code));
}
