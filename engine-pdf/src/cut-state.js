// What the instructions of a page set for those that come after them: the matrix, colours, lines and the font. Used by
// cut.js, which follows all instructions.
import { N, PDFArray, PDFDict, PDFName, nameOf, numbers } from './doc.js';
import { source } from './content.js';

export const START = {
  // Lines. dash: lengths that are drawn and left out in turn, and where in them a line starts
  lineWidth: 1,
  cap: 0,
  join: 0,
  miterLimit: 10,
  dash: { pattern: [], phase: 0 },
  // Colours. lineColor: the instructions that make it the colour of shapes, or null when they are not known here
  lineColor: { space: '/DeviceGray cs', color: '0 sc' },
  pattern: null, // what fills shapes, if it is not a plain colour
  linePattern: null,
  fillAlpha: 1,
  lineAlpha: 1,
  isBlended: false, // are colours mixed with what lies behind them?
  isMasked: false,
  clip: [-Infinity, -Infinity, Infinity, Infinity], // a box on the page. Nothing is drawn outside of it
  // Text
  font: null, // splits a string into letters, see fonts.js
  size: 0,
  charSpace: 0,
  wordSpace: 0,
  stretch: 1,
  leading: 0,
  rise: 0,
  textMode: 0, // from 4 on, letters are also a clip for what comes after the text
};

/** The last numbers in front of an instruction. Missing ones count as 0, as in other programs. */
export const last = (args, count) =>
  Array.from({ length: count }, (_, i) => {
    const value = args[args.length - count + i];
    return typeof value === 'number' ? value : 0;
  });

const plain = (state, args, space, count) => {
  state.linePattern = null;
  state.lineColor = {
    space: '/' + space + ' cs',
    color: last(args, count).map(source).join(' ') + ' sc',
  };
};

/** Instructions that only change the state: (state, operands). */
export const SETTINGS = {
  w: (state, args) => ([state.lineWidth] = last(args, 1)),
  J: (state, args) => ([state.cap] = last(args, 1)),
  j: (state, args) => ([state.join] = last(args, 1)),
  M: (state, args) => ([state.miterLimit] = last(args, 1)),
  d(state, args) {
    const pattern = args.slice(0, -1).filter(value => typeof value === 'number');
    state.dash = { pattern, phase: last(args, 1)[0] };
  },

  g: state => (state.pattern = null),
  rg: state => (state.pattern = null),
  k: state => (state.pattern = null),
  cs: state => (state.pattern = null),
  sc: state => (state.pattern = null),
  G: (state, args) => plain(state, args, 'DeviceGray', 1),
  RG: (state, args) => plain(state, args, 'DeviceRGB', 3),
  K: (state, args) => plain(state, args, 'DeviceCMYK', 4),
  CS(state, args) {
    state.linePattern = null;
    state.lineColor = { space: source(String(args[args.length - 1])) + ' cs', color: '' };
  },
  SC(state, args) {
    state.linePattern = null;
    if (state.lineColor)
      state.lineColor = { ...state.lineColor, color: args.map(source).join(' ') + ' sc' };
  },

  Tc: (state, args) => ([state.charSpace] = last(args, 1)),
  Tw: (state, args) => ([state.wordSpace] = last(args, 1)),
  Tz: (state, args) => (state.stretch = last(args, 1)[0] / 100),
  TL: (state, args) => ([state.leading] = last(args, 1)),
  Ts: (state, args) => ([state.rise] = last(args, 1)),
  Tr: (state, args) => ([state.textMode] = last(args, 1)),
};

/** The same settings in a dictionary (ExtGState). The font and the mask are left to the caller. */
export function applySettings(state, settings) {
  const numberIn = (key, name) => {
    const value = settings.lookup(N(key))?.asNumber?.();
    if (value !== undefined) state[name] = value;
  };
  numberIn('LW', 'lineWidth');
  numberIn('LC', 'cap');
  numberIn('LJ', 'join');
  numberIn('ML', 'miterLimit');
  numberIn('ca', 'fillAlpha');
  numberIn('CA', 'lineAlpha');
  const dash = settings.lookup(N('D'));
  if (dash instanceof PDFArray)
    state.dash = { pattern: numbers(dash.lookup(0)), phase: dash.lookup(1)?.asNumber?.() ?? 0 };
  const mode = settings.lookup(N('BM'));
  if (mode) {
    const name = nameOf(mode instanceof PDFArray ? mode.lookup(0) : mode);
    state.isBlended = !/^(Normal|Compatible)$/.test(name);
  }
  const mask = settings.lookup(N('SMask'));
  if (mask instanceof PDFDict) state.isMasked = true;
  if (mask instanceof PDFName) state.isMasked = false; // None
}

/**
 * What a form takes over from the place where it is drawn. isGroup: it is painted as a whole, and only the result is
 * mixed with what lies behind it. The names of colours mean something else in the form, or nothing.
 */
export function inheritedState(state, matrix, isGroup) {
  const { space, color } = state.lineColor || {};
  const isNamed = !/^\/Device\w+ cs$/.test(space) || color.includes('/');
  return {
    ...state,
    matrix,
    lineColor: isNamed ? null : state.lineColor,
    ...(isGroup && { fillAlpha: 1, lineAlpha: 1, isBlended: false, isMasked: false }),
  };
}
