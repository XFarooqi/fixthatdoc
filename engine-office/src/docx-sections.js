// Sections of a Word file: parts of the text with a page of their own, with headers and footers.
import { isOn, pointsOf } from './docx-looks.js';
import { at, kid, kids } from './xmlzip.js';

const A4 = { w: 595.3, h: 841.9 };
const INCH = 72;
const KINDS = ['default', 'first', 'even'];

/** Size and margins of the page in points. hd and fd: from its edge to the header and to the footer. */
function pageOf(settings) {
  const size = kid(settings, 'pgSz');
  const margins = kid(settings, 'pgMar');
  const margin = (name, standard) => pointsOf(at(margins, 'w:' + name)) ?? standard;
  return {
    w: pointsOf(at(size, 'w:w')) ?? A4.w,
    h: pointsOf(at(size, 'w:h')) ?? A4.h,
    // Below zero: the text stays there, even when the header is higher.
    mt: Math.abs(margin('top', INCH)),
    mr: margin('right', INCH),
    mb: Math.abs(margin('bottom', INCH)),
    ml: margin('left', INCH),
    hd: margin('header', INCH / 2),
    fd: margin('footer', INCH / 2),
  };
}

/** Where the page numbers start and how they are written: { start, format }. */
function pageNumbersOf(settings) {
  const numbers = kid(settings, 'pgNumType');
  const start = at(numbers, 'w:start');
  return {
    start: start === null ? undefined : Number(start),
    format: at(numbers, 'w:fmt') ?? undefined,
  };
}

/** A section takes over the headers and footers that it does not name from the section before. */
function runningHeads(settings, before, name, headOf) {
  const heads = { ...before };
  for (const link of kids(settings, name))
    heads[at(link, 'w:type') || 'default'] = headOf(at(link, 'r:id'));
  return heads;
}

/**
 * parts: [{ settings: the element w:sectPr, blocks }]
 * headOf: gives the blocks of a header or footer by its id
 * hasEvenHeads: whether even pages have headers of their own.
 */
export function readSections(parts, { headOf, hasEvenHeads, warnings }) {
  const sections = [];
  let header = {};
  let footer = {};
  for (const { settings, blocks } of parts) {
    const page = pageOf(settings);
    header = runningHeads(settings, header, 'headerReference', headOf);
    footer = runningHeads(settings, footer, 'footerReference', headOf);
    if (Number(at(kid(settings, 'cols'), 'w:num')) > 1) warnings.add('columns');
    const isOnSamePage = at(kid(settings, 'type'), 'w:val') === 'continuous';
    const last = sections.at(-1);
    if (last && isOnSamePage && Math.abs(last.page.w - page.w) < 1) {
      last.blocks.push(...blocks);
      continue;
    }
    const used = heads =>
      Object.fromEntries(
        KINDS.filter(kind => kind !== 'even' || hasEvenHeads).map(kind => [kind, heads[kind]]),
      );
    sections.push({
      page,
      blocks,
      header: used(header),
      footer: used(footer),
      titlePg: isOn(kid(settings, 'titlePg')),
      pageNumbers: pageNumbersOf(settings),
    });
  }
  return sections;
}
