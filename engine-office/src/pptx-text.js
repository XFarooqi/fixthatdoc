// The paragraphs of text boxes, placeholders and table cells on slides.
import { all, at, kid, kids, path } from './xmlzip.js';
import { formulaPieces } from './formula.js';
import { numberText } from './list-numbers.js';
import { fillOf, onWhite } from './pptx-colors.js';
import { EMU, numberOf } from './pptx-geometry.js';
import { UNKNOWN_SIGN, isSymbolFont, readSigns } from './symbol-fonts.js';

const STANDARD_SIZE = 18;
/** The room between a bullet and its text, when the bullet is wider than the indent. */
const BULLET_GAP = 4;
/** Lines that PowerPoint squeezes to fit a text into its box do not get closer than this. */
const TIGHTEST_LINES = 0.7;
const ALIGNMENTS = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' };
const TAB_ALIGNMENTS = { l: 'left', ctr: 'center', r: 'right', dec: 'right' };

/** The kinds of list numbers that a type such as alphaLcParenR or arabicPeriod begins with, and their names in Word. */
const NUMBER_KINDS = {
  alphaLc: 'lowerLetter',
  alphaUc: 'upperLetter',
  romanLc: 'lowerRoman',
  romanUc: 'upperRoman',
  circleNum: 'decimalEnclosedCircle',
  arabic1: 'arabicAlpha',
  arabic2: 'arabicAbjad',
  arabic: 'decimal',
};

/** The number of a list item, for example "(b)" or "3.": { text, isKnown }. */
function itemNumber(number, type) {
  const kind = Object.keys(NUMBER_KINDS).find(start => type.startsWith(start));
  const text = numberText(number, NUMBER_KINDS[kind]);
  const isKnown = kind !== undefined;
  if (type.endsWith('ParenBoth')) return { text: `(${text})`, isKnown };
  if (type.endsWith('ParenR')) return { text: `${text})`, isKnown };
  if (type.endsWith('Minus')) return { text: `${text}-`, isKnown };
  return { text: type.endsWith('Plain') ? text : `${text}.`, isKnown };
}

/**
 * Counts the items of a text box. A list starts again after an item of a higher level, after a text without a number on its own
 * level, and when the kind of number or the first number changes.
 */
class ItemCounter {
  #lists = [];

  next(level, { type, start }) {
    const last = this.#lists[level];
    const goesOn = last?.type === type && last.start === start;
    const number = goesOn ? last.number + 1 : start;
    this.end(level);
    this.#lists[level] = { type, start, number };
    return number;
  }

  /** Ends the lists of a level and of those below it. */
  end(level) {
    this.#lists.length = Math.min(this.#lists.length, level);
  }
}

/** The part for text of a font of the theme (+mj-lt, +mn-cs) or a name. */
function fontName(element, fonts) {
  const name = element?.getAttribute('typeface');
  const [, which, script] = /^\+(mj|mn)-(lt|ea|cs)$/.exec(name ?? '') ?? [];
  return (which ? fonts[which][script] : name) || undefined;
}

function strikeOf(element) {
  const strike = element.getAttribute('strike');
  return strike === null ? undefined : strike !== 'noStrike';
}

const withoutGaps = values =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/** The look of letters from an a:rPr or a:defRPr. Only what it says itself. */
function letterLook(properties, slide) {
  if (!properties) return {};
  const flag = name => {
    const value = properties.getAttribute(name);
    return value === null ? undefined : value === '1' || value === 'true';
  };
  const underline = properties.getAttribute('u');
  const capitals = properties.getAttribute('cap');
  const size = numberOf(properties, 'sz');
  const baseline = numberOf(properties, 'baseline');
  const { fonts } = slide;
  return withoutGaps({
    size: size && size / 100,
    b: flag('b'),
    i: flag('i'),
    u: underline === null ? undefined : underline !== 'none',
    s: strikeOf(properties),
    sup: baseline === undefined ? undefined : baseline > 0,
    sub: baseline === undefined ? undefined : baseline < 0,
    caps: capitals === null ? undefined : capitals !== 'none',
    color: onWhite(fillOf(properties, slide)),
    font: fontName(kid(properties, 'latin'), fonts),
    csFont: fontName(kid(properties, 'cs'), fonts),
    // PowerPoint can name the font of signs apart from the one of the letters.
    signFont: fontName(kid(properties, 'sym'), fonts),
  });
}

/** A distance between lines or paragraphs: { pt } in points or { pct } as a share of the size of the text. */
function spacingOf(element) {
  const points = numberOf(kid(element, 'spcPts'), 'val');
  const share = numberOf(kid(element, 'spcPct'), 'val');
  if (points !== undefined) return { pt: points / 100 };
  return share === undefined ? undefined : { pct: share / 1e5 };
}

/** The bullet of a list: { sign }, { type, start }, null for none, or nothing when the properties do not say. */
function bulletOf(properties) {
  if (kid(properties, 'buNone')) return null;
  const sign = kid(properties, 'buChar')?.getAttribute('char');
  if (sign) return { sign };
  const number = kid(properties, 'buAutoNum');
  if (!number) return undefined;
  return { type: number.getAttribute('type'), start: numberOf(number, 'startAt') || 1 };
}

function tabsOf(properties) {
  const list = kid(properties, 'tabLst');
  if (!list) return undefined;
  return kids(list, 'tab').map(tab => ({
    pos: (numberOf(tab, 'pos') ?? 0) / EMU,
    align: TAB_ALIGNMENTS[tab.getAttribute('algn')] ?? 'left',
  }));
}

/** The look of a paragraph from an a:pPr or an a:lvl1pPr. Only what it says itself. `letters` is for its text. */
function paragraphLook(properties, slide) {
  if (!properties) return { letters: {} };
  const inPoints = name => {
    const length = numberOf(properties, name);
    return length === undefined ? undefined : length / EMU;
  };
  const rtl = properties.getAttribute('rtl');
  const bulletFont = kid(properties, 'buFont')?.getAttribute('typeface');
  return withoutGaps({
    align: ALIGNMENTS[properties.getAttribute('algn')],
    rtl: rtl === null ? undefined : rtl === '1' || rtl === 'true',
    indent: inPoints('marL'),
    firstIndent: inPoints('indent'),
    before: spacingOf(kid(properties, 'spcBef')),
    after: spacingOf(kid(properties, 'spcAft')),
    lines: spacingOf(kid(properties, 'lnSpc')),
    bullet: bulletOf(properties),
    bulletFont: kid(properties, 'buFontTx') ? null : bulletFont,
    bulletColor: slide.color(kid(properties, 'buClr')),
    tabs: tabsOf(properties),
    letters: letterLook(kid(properties, 'defRPr'), slide),
  });
}

const combine = (first, second) => ({
  ...first,
  ...second,
  letters: { ...first.letters, ...second.letters },
});

/** The symbol font of a run, if it has one. */
function symbolFontOf({ font, signFont }, text) {
  if (isSymbolFont(font)) return font;
  const hasOnlySigns = /^[\u0080-\u00ff\uf020-\uf0ff\s]+$/.test(text);
  return hasOnlySigns && isSymbolFont(signFont) ? signFont : undefined;
}

/** Text in the look of its run. In a symbol font, letters stand for signs, which every other font has as well. */
function textRun({ signFont, ...look }, text, usualFont, { fonts, warnings }) {
  const symbolFont = symbolFontOf({ ...look, signFont }, text);
  const signs = readSigns(text, symbolFont);
  warnings.add('signs', signs.unknown, symbolFont);
  if (isSymbolFont(look.font)) look.font = isSymbolFont(usualFont) ? fonts.mn.lt : usualFont;
  return { ...look, x: signs.text };
}

/** The text of a run or a field. The number of the slide and the current date can be out of date in the file. */
function textOf(part, { number, warnings }) {
  const text = kid(part, 't')?.textContent ?? '';
  const kind = part.getAttribute('type') ?? '';
  if (kind === 'slidenum') return String(number);
  if (text && kind.startsWith('datetime')) warnings.add('autodate', 1, text);
  return text;
}

/**
 * New things stand twice in a file, the second time as a picture or an empty box for old programs. A formula is text here, but
 * that picture shows it as it was drawn. `hasPicture` tells whether there is one inside an element.
 */
export function readableForm(alternate, hasPicture) {
  const choice = kid(alternate, 'Choice');
  const fallback = kid(alternate, 'Fallback');
  const isFormula = all(choice, 'oMath').length > 0 && !hasPicture(fallback);
  return !fallback || isFormula || all(choice, 'pic').length ? choice : fallback;
}

/** The runs, line breaks, fields and formulas of a paragraph. */
const partsOf = paragraph =>
  kids(paragraph).flatMap(part =>
    part.localName === 'AlternateContent' ? kids(readableForm(part, () => false)) : [part],
  );

/** Whether a text body has a text, a field or a formula. */
export const hasText = body =>
  kids(body, 'p').some(paragraph =>
    partsOf(paragraph).some(part => ['r', 'fld', 'm'].includes(part.localName)),
  );

/** Reads the paragraphs of one text body. */
class BodyReader {
  #counter = new ItemCounter();
  #looks = new Map();

  /** For the options see readText(). */
  constructor(body, { styles, color, bold, italic, scale = 1, lineCut = 0 }, slide) {
    this.slide = slide;
    this.scale = scale;
    this.lineCut = lineCut;
    this.styles = styles;
    this.given = { letters: withoutGaps({ color, b: bold, i: italic }) };
    this.ownStyle = kid(body, 'lstStyle');
  }

  /** The look of the paragraphs of a level, before what they say themselves. */
  #lookOf(level) {
    if (!this.#looks.has(level)) {
      const lookIn = style => paragraphLook(kid(style, `lvl${level + 1}pPr`), this.slide);
      const looks = [...this.styles.map(lookIn), this.given, lookIn(this.ownStyle)];
      const standard = { letters: { size: STANDARD_SIZE, color: this.slide.textColor } };
      this.#looks.set(level, looks.reduce(combine, standard));
    }
    return this.#looks.get(level);
  }

  paragraph(element, isFirst) {
    const properties = kid(element, 'pPr');
    const level = numberOf(properties, 'lvl') ?? 0;
    const look = combine(this.#lookOf(level), paragraphLook(properties, this.slide));
    const runs = partsOf(element).flatMap(part => this.#runsOf(part, look));
    const endLook = letterLook(kid(element, 'endParaRPr'), this.slide);
    const markSize =
      runs.find(run => run.x !== undefined)?.size ??
      (endLook.size ?? look.letters.size) * this.scale;
    const paragraph = {
      t: 'p',
      runs,
      align: look.align ?? 'left',
      indS: look.indent ?? 0,
      first: look.firstIndent ?? 0,
      before: isFirst ? 0 : this.#distance(look.before, markSize),
      after: this.#distance(look.after, markSize),
      line: this.#lineHeight(look.lines),
      markSize,
      list: this.#listItem(look, level, runs, markSize),
      tabs: look.tabs,
      rtl: look.rtl,
    };
    return withoutGaps(paragraph);
  }

  #runsOf(part, look) {
    const own = letterLook(kid(part, 'rPr'), this.slide);
    const letters = { ...look.letters, ...own };
    letters.size *= this.scale;
    if (part.localName === 'br') return [{ br: 'line', size: letters.size }];
    if (part.localName === 'm') {
      this.slide.warnings.add('equations', all(part, 'oMath').length);
      return formulaPieces(part).map(({ x, sup, sub }) => {
        return { ...letters, signFont: undefined, i: true, sup, sub, x };
      });
    }
    if (part.localName !== 'r' && part.localName !== 'fld') return [];
    const link = this.slide.relations[at(path(part, 'rPr', 'hlinkClick'), 'r:id')];
    if (link?.ext) {
      letters.href = link.target;
      letters.u = true;
      letters.color = this.slide.scheme.hlink || letters.color;
    }
    return [textRun(letters, textOf(part, this.slide), look.letters.font, this.slide)];
  }

  #distance(spacing, size) {
    if (!spacing) return 0;
    return spacing.pt === undefined ? spacing.pct * size * 1.2 : spacing.pt * this.scale;
  }

  #lineHeight(spacing) {
    if (spacing?.pt) return { exact: spacing.pt };
    if (!spacing && !this.lineCut) return undefined;
    return { mult: Math.max(TIGHTEST_LINES, (spacing?.pct ?? 1) - this.lineCut) };
  }

  /** The bullet or number before a paragraph. An empty paragraph shows none and does not count. */
  #listItem({ bullet, bulletFont, bulletColor }, level, runs, size) {
    if (!bullet) {
      this.#counter.end(level);
      return undefined;
    }
    const { warnings } = this.slide;
    const firstText = runs.find(run => run.x);
    if (!firstText) return undefined;
    const item = {
      bullet: !bullet.type,
      level,
      style: { size, color: bulletColor ?? runs.find(run => run.color)?.color },
      gap: BULLET_GAP,
    };
    if (bullet.type) {
      const { text, isKnown } = itemNumber(this.#counter.next(level, bullet), bullet.type);
      if (!isKnown) warnings.add('listnumbers', 1, bullet.type);
      return { ...item, text };
    }
    this.#counter.end(level);
    const signs = readSigns(bullet.sign, bulletFont ?? firstText.font);
    return { ...item, text: signs.text.replaceAll(UNKNOWN_SIGN, '•') };
  }
}

/**
 * The paragraphs of a text body for the document model. Options:
 * styles: elements with a:lvl1pPr to a:lvl9pPr, the most general one first
 * color, bold, italic: what the style of the shape or the table says
 * scale: how much PowerPoint has made the letters smaller, so that they fit
 * lineCut: how much it has moved the lines together, as a share of their height
 */
export function readText(body, options, slide) {
  const reader = new BodyReader(body, options, slide);
  return kids(body, 'p').map((element, place) => reader.paragraph(element, place === 0));
}
