// The looks of text, paragraphs and borders in a Word file as plain objects. A look holds only what its element says; over()
// lays one look over another.
import { at, kid, kids, path } from './xmlzip.js';

const WHITE = 'FFFFFF';
const AUTOMATIC_SPACE = 14; // points. Word puts it around the paragraphs of web pages.
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

const MARKERS = {
  yellow: 'FFFF00',
  green: '00FF00',
  cyan: '00FFFF',
  magenta: 'FF00FF',
  blue: '0000FF',
  red: 'FF0000',
  darkBlue: '000080',
  darkCyan: '008080',
  darkGreen: '008000',
  darkMagenta: '800080',
  darkRed: '800000',
  darkYellow: '808000',
  darkGray: '808080',
  lightGray: 'C0C0C0',
  black: '000000',
  white: WHITE,
};
const ALIGNMENTS = {
  both: 'justify',
  distribute: 'justify',
  lowKashida: 'justify',
  mediumKashida: 'justify',
  highKashida: 'justify',
  center: 'center',
  left: 'start',
  start: 'start',
  right: 'end',
  end: 'end',
};
const TAB_KINDS = {
  left: 'left',
  start: 'left',
  num: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  decimal: 'right',
  bar: 'bar',
  clear: 'clear',
};
const LEADERS = { dot: '.', hyphen: '-', underscore: '_', middleDot: '·' };
const SIDES = {
  top: 't',
  bottom: 'b',
  left: 'l',
  start: 'l',
  right: 'r',
  end: 'r',
  insideH: 'ih',
  insideV: 'iv',
};

/** What the upper look leaves open comes from the lower one. */
export function over(lower, upper) {
  const result = { ...lower };
  for (const [name, value] of Object.entries(upper ?? {}))
    if (value !== undefined) result[name] = value;
  return result;
}

/** Whether a switch such as <w:b/> is on. */
export const isOn = element =>
  Boolean(element) && !/^(0|false|off|none)$/i.test(at(element, 'w:val') ?? '1');

const isTrue = value => /^(1|true|on)$/i.test(value ?? '');

/** A length in points. Word counts in twentieths of a point, or it writes the unit: "12pt". */
export function pointsOf(value) {
  if (value === null || value === undefined || value === '') return undefined;
  return /pt$/.test(value) ? parseFloat(value) : Number(value) / 20;
}

/** The size of letters. Word counts in half points. */
function fontSize(element) {
  const value = at(element, 'w:val');
  return /pt$/.test(value) ? parseFloat(value) : Number(value) / 2;
}

const hexColor = value => (/^[0-9a-f]{6}$/i.test(value ?? '') ? value.toUpperCase() : undefined);

const TEXT_LOOK = {
  b: element => ({ b: isOn(element) }),
  bCs: element => ({ bCs: isOn(element) }),
  i: element => ({ i: isOn(element) }),
  strike: element => ({ s: isOn(element) }),
  dstrike: element => ({ s: isOn(element) }),
  u: element => ({ u: (at(element, 'w:val') || 'single') !== 'none' }),
  sz: element => ({ size: fontSize(element) }),
  szCs: element => ({ szCs: fontSize(element) }),
  color: (element, looks) => ({
    color: looks.color(element) ?? (at(element, 'w:val') === 'auto' ? 'auto' : undefined),
  }),
  highlight: element => ({ hl: MARKERS[at(element, 'w:val')] ?? null }),
  shd: (element, looks) => {
    const color = looks.color(element, 'w:fill', 'w:themeFill');
    return color ? { hl: color } : {};
  },
  caps: element => ({ caps: isOn(element) }),
  smallCaps: element => ({ caps: isOn(element) }),
  vanish: element => ({ vanish: isOn(element) }),
  rtl: element => ({ rtlRun: isOn(element) }),
  cs: element => ({ csRun: isOn(element) }),
  vertAlign: element => ({
    sup: at(element, 'w:val') === 'superscript',
    sub: at(element, 'w:val') === 'subscript',
  }),
  spacing: element => ({ spacing: pointsOf(at(element, 'w:val')) }),
  rStyle: element => ({ rStyle: at(element, 'w:val') }),
  rFonts: (element, looks) => looks.fontsOf(element),
};

/** The height of a line: { exact } or { atLeast } in points, or { mult } as a multiple of the usual height. */
function lineHeight(element) {
  const value = at(element, 'w:line');
  if (value === null) return undefined;
  const rule = at(element, 'w:lineRule');
  if (rule === 'exact') return { exact: pointsOf(value) };
  return rule === 'atLeast' ? { atLeast: pointsOf(value) } : { mult: Number(value) / 240 || 1 };
}

function spaceAround(element) {
  const isAutomatic = name => isTrue(at(element, name));
  return {
    before: isAutomatic('w:beforeAutospacing')
      ? AUTOMATIC_SPACE
      : pointsOf(at(element, 'w:before')),
    after: isAutomatic('w:afterAutospacing') ? AUTOMATIC_SPACE : pointsOf(at(element, 'w:after')),
    line: lineHeight(element),
  };
}

function indents(element) {
  const hanging = at(element, 'w:hanging');
  return {
    indS: pointsOf(at(element, 'w:start') ?? at(element, 'w:left')),
    indE: pointsOf(at(element, 'w:end') ?? at(element, 'w:right')),
    first: hanging === null ? pointsOf(at(element, 'w:firstLine')) : -pointsOf(hanging),
  };
}

const tabStop = element => ({
  pos: pointsOf(at(element, 'w:pos')),
  align: TAB_KINDS[at(element, 'w:val')] || 'left',
  leader: LEADERS[at(element, 'w:leader')],
});

/** The list of a paragraph: { id, level }. A paragraph can name one of them and take the other from its style. */
function listOf(element) {
  const level = kid(element, 'ilvl');
  return {
    id: at(kid(element, 'numId'), 'w:val') ?? undefined,
    level: level ? Number(at(level, 'w:val')) : undefined,
  };
}

const PARAGRAPH_LOOK = {
  pStyle: element => ({ styleId: at(element, 'w:val') }),
  jc: element => ({ align: ALIGNMENTS[at(element, 'w:val')] || 'start' }),
  bidi: element => ({ rtl: isOn(element) }),
  keepNext: element => ({ keepNext: isOn(element) }),
  keepLines: element => ({ keepLines: isOn(element) }),
  pageBreakBefore: element => ({ pageBreakBefore: isOn(element) }),
  contextualSpacing: element => ({ contextual: isOn(element) }),
  outlineLvl: element => ({ outline: Number(at(element, 'w:val')) }),
  spacing: spaceAround,
  ind: indents,
  shd: (element, looks) => ({ shade: looks.color(element, 'w:fill', 'w:themeFill') }),
  pBdr: (element, looks) => ({ borders: looks.borders(element) }),
  numPr: element => ({ list: listOf(element) }),
  tabs: element => ({ tabs: kids(element, 'tab').map(tabStop) }),
  rPr: (element, looks) => ({ mark: looks.text(element) }), // of the mark at the end of the paragraph
};

function lookOf(element, table, looks) {
  const look = {};
  for (const part of kids(element)) Object.assign(look, table[part.localName]?.(part, looks));
  return look;
}

/** Reads looks. Their colours and fonts can come from the theme of the file. */
export class LookReader {
  constructor(theme) {
    this.colors = themeColors(theme);
    this.fonts = themeFonts(theme);
  }

  color(element, name = 'w:val', themeName = 'w:themeColor') {
    return hexColor(at(element, name)) ?? hexColor(this.colors[at(element, themeName)]);
  }

  fontsOf(element) {
    const themeFont = at(element, 'w:asciiTheme') || at(element, 'w:hAnsiTheme');
    const font = themeFont
      ? this.fonts[themeFont.startsWith('major') ? 'major' : 'minor']
      : at(element, 'w:ascii') || at(element, 'w:hAnsi');
    const look = {};
    if (font) look.font = font;
    const complexFont = at(element, 'w:cs');
    if (complexFont) look.csFont = complexFont;
    return look;
  }

  /**
   * w:rPr: b, i, u, s: bold, italic, underlined, struck out; size, font, color; hl: the colour behind the text; sup, sub, caps,
   * spacing, vanish; rStyle: a style. Arabic and other complex scripts have a weight bCs, a size szCs and a font csFont of
   * their own. rtlRun and csRun say that the text belongs to them.
   */
  text(element) {
    return lookOf(element, TEXT_LOOK, this);
  }

  /** w:pPr. indS, indE: the space at the start and the end of the lines, first: the additional space of the first line. */
  paragraph(element) {
    return lookOf(element, PARAGRAPH_LOOK, this);
  }

  /** { w, color, space }, or null when the file says that there is no border. */
  border(element) {
    const kind = at(element, 'w:val');
    if (!kind || kind === 'nil' || kind === 'none') return null;
    return {
      w: Math.max(0.25, (Number(at(element, 'w:sz')) || 4) / 8),
      color: this.color(element, 'w:color') || '000000',
      space: Number(at(element, 'w:space')) || 0,
    };
  }

  /** The borders that an element names: { t, b, l, r, ih, iv }, the last two between the cells of a table. */
  borders(element) {
    if (!element) return undefined;
    const named = kids(element).filter(({ localName }) => SIDES[localName]);
    return Object.fromEntries(named.map(side => [SIDES[side.localName], this.border(side)]));
  }
}

function themeColors(theme) {
  const colors = {};
  for (const entry of kids(path(theme, 'themeElements', 'clrScheme'))) {
    const color = entry.firstElementChild;
    colors[entry.localName] = color?.getAttribute('lastClr') || color?.getAttribute('val');
  }
  const { dk1, dk2, lt1, lt2, hlink } = colors;
  return {
    ...colors,
    text1: dk1,
    text2: dk2,
    background1: lt1,
    background2: lt2,
    dark1: dk1,
    dark2: dk2,
    light1: lt1,
    light2: lt2,
    hyperlink: hlink,
  };
}

function themeFonts(theme) {
  const scheme = path(theme, 'themeElements', 'fontScheme');
  const nameOf = kind => path(scheme, kind, 'latin')?.getAttribute('typeface');
  return { major: nameOf('majorFont'), minor: nameOf('minorFont') };
}

const COPIED = ['i', 'u', 's', 'hl', 'sup', 'sub', 'caps', 'spacing', 'href'];

/** Text in its look, as a run of the model. `look.dark`: it stands on something dark, so automatic letters are white. */
export function textRun(look, text) {
  const isComplex = look.rtlRun || look.csRun || RIGHT_TO_LEFT.test(text);
  const { font, csFont } = look;
  const run = { x: text, size: (isComplex && look.szCs) || look.size, font, csFont };
  const isBold = isComplex ? (look.bCs ?? look.b) : look.b;
  if (isBold) run.b = true;
  for (const name of COPIED) if (look[name]) run[name] = look[name];
  if (look.color && look.color !== 'auto') run.color = look.color;
  else if (look.dark) run.color = WHITE;
  return run;
}
