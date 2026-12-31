// The drawing instructions of a page, a form or a pattern with every colour replaced by its shade.
import { N } from './doc.js';
import { replaceParts, scan, source } from './content.js';
import { CMYK, GRAY, graySpace, RGB, written } from './gray-spaces.js';

/** Operators that choose a colour space and a colour in one. The large letters are for lines. */
const COLOURS = { g: GRAY, rg: RGB, k: CMYK };
/** Operators that use something from the resources, and in which list it stands. */
const USES = { Do: 'XObject', gs: 'ExtGState', sh: 'Shading', Tf: 'Font' };

/** The name under which pages find the colour space for patterns that are drawn in a shade. */
export const SHADED_PATTERN = 'ShadedPattern';

/**
 * Returns { bytes, used, hasShadedPattern }. `bytes` are the same ones when nothing had to be replaced. `used` has the names
 * of what the instructions use from the resources: { XObject: Set, … }. grayPictureBetween(bytes) is called for each picture
 * that stands between the instructions. It returns the text of a grey one, or null when it has no colours.
 */
export function grayContent(bytes, resources, grayPictureBetween) {
  const used = { Pattern: new Set() };
  for (const kind of Object.values(USES)) used[kind] = new Set();
  const parts = [];
  const saved = [];
  let spaces = { fill: GRAY, stroke: GRAY };
  let hasShadedPattern = false;

  for (const [operator, operands, start, end] of scan(bytes)) {
    const small = operator.toLowerCase();
    const isFill = operator === small;
    const target = isFill ? 'fill' : 'stroke';
    const name = operands.findLast(operand => String(operand).startsWith('/'));
    const replace = text => parts.push({ start, end, text });
    const setShade = shade => replace(written(shade) + (isFill ? ' g' : ' G'));

    if (operator === 'q') saved.push(spaces);
    else if (operator === 'Q') spaces = saved.pop() ?? spaces;
    else if (operator === 'BI') {
      const picture = grayPictureBetween(bytes.subarray(start, end));
      if (picture) replace(picture);
    } else if (USES[operator]) {
      if (name) used[USES[operator]].add(name.slice(1));
    } else if (COLOURS[small]) {
      const space = COLOURS[small];
      spaces = { ...spaces, [target]: space };
      if (space !== GRAY) setShade(space.shade(operands));
    } else if (small === 'cs') {
      const space = graySpace(N(name?.slice(1) ?? ''), resources);
      spaces = { ...spaces, [target]: space };
      if (!space.isPattern) setShade(space.shade(space.start));
      else if (space.base) {
        hasShadedPattern = true;
        replace(`/${SHADED_PATTERN} ${operator}`);
      }
    } else if (small === 'sc' || small === 'scn') {
      const space = spaces[target];
      const values = operands.filter(operand => typeof operand === 'number');
      if (!space.isPattern) setShade(space.shade(values));
      else if (name) {
        used.Pattern.add(name.slice(1));
        if (space.base) replace(`${written(space.base.shade(values))} ${source(name)} ${operator}`);
      }
    }
  }
  return { bytes: parts.length ? replaceParts(bytes, parts) : bytes, used, hasShadedPattern };
}
