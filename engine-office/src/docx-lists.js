// Lists in a Word file: which number or sign stands before a paragraph.
import { isOn } from './docx-looks.js';
import { isKnownFormat, numberText } from './list-numbers.js';
import { UNKNOWN_SIGN, readSigns } from './symbol-fonts.js';
import { at, kid, kids } from './xmlzip.js';

const LEVELS = 9;

const valueOf = (element, name) => at(kid(element, name), 'w:val');

/** What the file says about one level (w:lvl). */
function levelOf(element, looks) {
  const index = Number(at(element, 'w:ilvl'));
  const restart = Number(valueOf(element, 'lvlRestart') ?? index);
  return {
    start: Number(valueOf(element, 'start') ?? 1),
    format: valueOf(element, 'numFmt') || 'decimal',
    text: valueOf(element, 'lvlText') ?? '',
    // The numbers begin again after a paragraph on one of so many upper levels. 0: they never do.
    restartsAfter: Math.min(restart, index),
    styleId: valueOf(element, 'pStyle'),
    onlyDigits: isOn(kid(element, 'isLgl')),
    isRight: /^(right|end)$/.test(valueOf(element, 'lvlJc') ?? ''),
    gap: valueOf(element, 'suff') === 'nothing' ? 0 : 4,
    paragraph: looks.paragraph(kid(element, 'pPr')),
    look: looks.text(kid(element, 'rPr')),
  };
}

const levelsOf = (element, looks) =>
  new Map(kids(element, 'lvl').map(level => [Number(at(level, 'w:ilvl')), levelOf(level, looks)]));

/** What a list changes in the levels that it takes over: { starts, levels }. */
function changesOf(element, looks) {
  const starts = new Map();
  const levels = new Map();
  for (const change of kids(element, 'lvlOverride')) {
    const index = Number(at(change, 'w:ilvl'));
    const start = valueOf(change, 'startOverride');
    const level = kid(change, 'lvl');
    if (start !== null) starts.set(index, Number(start));
    if (level) levels.set(index, levelOf(level, looks));
  }
  return { starts, levels };
}

export class Lists {
  /** part: the element with all lists, looks: a LookReader, styles: Styles, warnings: Warn */
  constructor(part, looks, styles, warnings) {
    this.warnings = warnings;
    // Several lists (w:num) can share the definition of their levels (w:abstractNum), and with it they share the counters.
    this.definitions = new Map();
    this.lists = new Map();
    for (const element of kids(part, 'abstractNum'))
      this.definitions.set(at(element, 'w:abstractNumId'), {
        levels: levelsOf(element, looks),
        styleId: valueOf(element, 'numStyleLink'),
        counters: [],
      });
    for (const element of kids(part, 'num'))
      this.lists.set(at(element, 'w:numId'), {
        definitionId: valueOf(element, 'abstractNumId'),
        ...changesOf(element, looks),
      });
    for (const definition of this.definitions.values()) {
      const list = this.lists.get(styles.byId.get(definition.styleId)?.paragraph.list?.id);
      const linked = this.definitions.get(list?.definitionId);
      if (linked) definition.levels = linked.levels;
    }
  }

  definitionOf(id) {
    return this.definitions.get(this.lists.get(id)?.definitionId);
  }

  /** One level of a list, or undefined when the file does not describe it. */
  level(id, index) {
    return this.lists.get(id)?.levels.get(index) ?? this.definitionOf(id)?.levels.get(index);
  }

  /** The level that belongs to a paragraph style, see w:pStyle. */
  levelOfStyle(id, styleId) {
    for (let index = 0; index < LEVELS; index++)
      if (this.level(id, index)?.styleId === styleId) return index;
    return undefined;
  }

  /** Moves the counters on for the next paragraph on this level. */
  count(id, index) {
    const { counters } = this.definitionOf(id);
    const { starts } = this.lists.get(id);
    const forgetBelow = isForgotten => {
      for (let below = index + 1; below < LEVELS; below++)
        if (isForgotten(below)) counters[below] = undefined;
    };
    if (starts.has(index)) {
      counters[index] = starts.get(index) - 1;
      starts.delete(index); // only the first time
      forgetBelow(() => true);
    }
    counters[index] = (counters[index] ?? this.level(id, index).start - 1) + 1;
    forgetBelow(below => index < (this.level(id, below)?.restartsAfter ?? below));
    for (let above = 0; above < index; above++)
      counters[above] ??= this.level(id, above)?.start ?? 1;
    return counters;
  }

  numberOf(id, index, count, onlyDigits) {
    const format = (!onlyDigits && this.level(id, index)?.format) || 'decimal';
    if (!isKnownFormat(format)) this.warnings.add('listnumbers', 1, format);
    return numberText(count ?? 1, format);
  }

  /** What stands before the next paragraph on this level: { text, isBullet, value, level, look }. */
  next(id, index) {
    const level = this.level(id, index);
    if (!level) return undefined;
    const counters = this.count(id, index);
    const value = counters[index];
    if (level.format === 'bullet') {
      const { text } = readSigns(level.text, level.look.font);
      const sign = text === 'o' ? '○' : text.replaceAll(UNKNOWN_SIGN, '•');
      const look = { ...level.look, font: undefined }; // the sign is a common one now
      return { text: sign, isBullet: true, value, level, look };
    }
    const text = level.text.replace(/%(\d)/g, (_, digit) => {
      const place = Number(digit) - 1;
      return this.numberOf(id, place, counters[place], level.onlyDigits);
    });
    return { text, isBullet: false, value, level, look: level.look };
  }
}
