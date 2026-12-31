// Settings in the drawing instructions that nothing uses. After a cut there can be a font without letters or a pattern
// without a shape. They would keep in the file what they name, for example the photo that a pattern paints.
import { replaceParts, scan } from './content.js';

const FILLS = /^(f|F|f\*|B|B\*|b|b\*)$/;
const LINES = /^(S|s|B|B\*|b|b\*)$/;
const SHOWS_TEXT = /^(Tj|TJ|'|")$/;
const ALL = ['font', 'fill', 'line'];

/** Which setting an instruction changes. */
const CHANGES = {
  __proto__: null,
  Tf: 'font',
  ...Object.fromEntries(['g', 'rg', 'k', 'cs', 'sc', 'scn'].map(operator => [operator, 'fill'])),
  ...Object.fromEntries(['G', 'RG', 'K', 'CS', 'SC', 'SCN'].map(operator => [operator, 'line'])),
};

/** The drawing instructions of a page or form without these settings. */
export function withoutIdleSettings(bytes) {
  const idle = new Set(); // instructions that name a font or a pattern, until something is drawn with it
  let state = {}; // for each setting the instruction that made it
  const saved = [];
  const use = settings => settings.forEach(setting => idle.delete(state[setting]));
  for (const [operator, args, start, end] of scan(bytes)) {
    const setting = CHANGES[operator];
    if (operator === 'q') saved.push({ ...state });
    else if (operator === 'Q') state = saved.pop() || state;
    else if (setting) {
      const place = { start, end, text: '' };
      state[setting] = place;
      const name = args[args.length - (operator === 'Tf' ? 2 : 1)];
      if (/^(Tf|scn|SCN)$/.test(operator) && typeof name === 'string') idle.add(place);
    } else if (SHOWS_TEXT.test(operator) || operator === 'Do')
      use(ALL); // a form goes on with all of them
    else if (operator === 'BI') use(['fill']);
    else {
      if (FILLS.test(operator)) use(['fill']);
      if (LINES.test(operator)) use(['line']);
    }
  }
  return idle.size ? replaceParts(bytes, [...idle]) : bytes;
}
