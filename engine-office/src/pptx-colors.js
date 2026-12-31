// Colours of a slide: fixed ones, those of the theme by name, and their shades.
import { kid, kids, path } from './xmlzip.js';
import { EMU, numberOf } from './pptx-geometry.js';

const PRESETS = {
  black: '000000',
  white: 'FFFFFF',
  red: 'FF0000',
  blue: '0000FF',
  green: '008000',
  yellow: 'FFFF00',
  orange: 'FFA500',
  purple: '800080',
};
const UNKNOWN = '808080';
/** A fill that hides less than this cannot be seen. */
const INVISIBLE = 0.1;
/** The width of a line that does not have one, in EMU. */
export const THIN_LINE = 9525;

/** PowerPoint mixes tint and shade in linear light. */
function toLinear(value) {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}
const fromLinear = light =>
  255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);

/** What the elements inside a colour do to each of its three parts. */
const CHANGES = {
  lumMod: (value, share) => value * share,
  lumOff: (value, share) => value + 255 * share,
  shade: (value, share) => fromLinear(toLinear(value) * share),
  tint: (value, share) => fromLinear(1 - (1 - toLinear(value)) * share),
};

const hexOf = value =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();

const partsOf = color => [0, 2, 4].map(place => parseInt(color.slice(place, place + 2), 16));
const joined = parts => parts.map(hexOf).join('');
const shareOf = change => numberOf(change, 'val') / 1e5;

/** The colours of a theme: { dk1, lt1, accent1, hlink … } */
export function schemeOf(theme) {
  const entries = kids(path(theme, 'themeElements', 'clrScheme'));
  return Object.fromEntries(
    entries.map(({ localName, firstElementChild: color }) => [
      localName,
      color.getAttribute('lastClr') || color.getAttribute('val'),
    ]),
  );
}

/** The element that says which colour of the theme is the text (tx1) and which the background (bg1): of the slide, or its master. */
export function colorMapOf(slide, layout, master) {
  for (const part of [slide, layout]) {
    const own = path(part, 'clrMapOvr', 'overrideClrMapping');
    if (own) return own;
  }
  return path(master, 'clrMap');
}

/**
 * Makes the function that reads the colour inside an element such as a:solidFill: { color: 'RRGGBB', opacity: 0 to 1 }, or
 * nothing. Its second argument is the colour for "phClr", which a theme leaves open.
 */
export function paintReader(scheme, colorMap) {
  const byName = name => scheme[colorMap?.getAttribute(name) || name] ?? scheme[name];

  const baseOf = (element, placeholder) => {
    const value = element.getAttribute('val');
    if (element.localName === 'srgbClr') return value;
    if (element.localName === 'sysClr') return element.getAttribute('lastClr');
    if (element.localName === 'schemeClr') return value === 'phClr' ? placeholder : byName(value);
    if (element.localName === 'prstClr') return PRESETS[value] ?? UNKNOWN;
    return UNKNOWN;
  };

  return (parent, placeholder) => {
    const element = kids(parent).find(child => child.localName.endsWith('Clr'));
    const base = element && baseOf(element, placeholder);
    if (!base) return undefined;
    let parts = partsOf(base);
    for (const change of kids(element)) {
      const apply = CHANGES[change.localName];
      if (apply) parts = parts.map(value => apply(value, shareOf(change)));
    }
    const alpha = kid(element, 'alpha');
    return { color: joined(parts), opacity: alpha ? shareOf(alpha) : 1 };
  };
}

/** A paint as it looks on white paper: RRGGBB. */
export function onWhite(paint) {
  if (!paint) return undefined;
  return joined(partsOf(paint.color).map(value => 255 - (255 - value) * paint.opacity));
}

/** One paint for a gradient: the average of its colours, each weighted by how far it reaches. */
function averageOf(gradient, paint) {
  const stops = kids(kid(gradient, 'gsLst'), 'gs')
    .map(stop => ({ ...paint(stop), place: (numberOf(stop, 'pos') ?? 0) / 1e5 }))
    .filter(stop => stop.color)
    .sort((first, second) => first.place - second.place);
  if (!stops.length) return undefined;
  const total = [0, 0, 0];
  let opacity = 0;
  stops.forEach((stop, index) => {
    const start = index ? (stops[index - 1].place + stop.place) / 2 : 0;
    const end = index < stops.length - 1 ? (stop.place + stops[index + 1].place) / 2 : 1;
    const weight = (end - start) * stop.opacity;
    opacity += weight;
    partsOf(stop.color).forEach((value, part) => {
      total[part] += value * weight;
    });
  });
  return { color: joined(total.map(value => value / (opacity || 1))), opacity };
}

/** The fill of a shape, a cell or a letter: { color, opacity }, null for none, or nothing when the element does not say. */
export function fillOf(element, { paint, warnings }) {
  if (kid(element, 'noFill')) return null;
  const gradient = kid(element, 'gradFill');
  if (gradient) warnings.add('gradients');
  const fill = gradient
    ? averageOf(gradient, paint)
    : paint(kid(element, 'solidFill') ?? path(element, 'pattFill', 'bgClr'));
  return fill && fill.opacity < INVISIBLE ? null : fill;
}

/** A line from an a:ln: { w, color }, null for none, or nothing when the element does not say. */
export function lineOf(element, { color }) {
  if (!element) return undefined;
  if (kid(element, 'noFill')) return null;
  const found = color(kid(element, 'solidFill') ?? path(element, 'gradFill', 'gsLst', 'gs'));
  return found && { w: (numberOf(element, 'w') ?? THIN_LINE) / EMU, color: found };
}

/** A line or a fill of the theme (a:lnRef, a:fillRef): { color, opacity }, or nothing. */
export function themePaintOf(reference, { paint }) {
  const isNone = !reference || reference.getAttribute('idx') === '0';
  return isNone ? undefined : paint(reference);
}
