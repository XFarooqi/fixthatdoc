'use strict';
// Remove photo details: shows what a file says about its owner, and deletes it without touching the picture.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

/* ---------- SVG files ---------- */

const EDITORS = /^(inkscape|sodipodi|adobe|illustrator|sketch|figma|i|x|graph|pgf)$/i; // prefixes of their own data
const LONGEST_COMMENT = 200; // letters, for the list on the page

/**
 * Finds what drawing programs and people have left in an SVG file: { found: { label: text }, svg }. svg is the drawing
 * without all of it.
 */
function examineSvg(engine, bytes) {
  const svg = new DOMParser().parseFromString(engine.dec.svgText(bytes), 'image/svg+xml');
  if (svg.querySelector('parsererror')) throw new DC.UserError('This SVG file is damaged.');
  const found = {};
  const examine = node => {
    if (node.nodeType === Node.COMMENT_NODE) {
      const text = node.data.trim();
      if (text) found.Comment = text.slice(0, LONGEST_COMMENT);
      node.remove();
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.localName === 'metadata' || EDITORS.test(node.prefix || '')) {
      found['Editor data'] = 'present';
      node.remove();
      return;
    }
    for (const attribute of [...node.attributes]) {
      if (!EDITORS.test(attribute.prefix || '')) continue;
      found['Editor data'] = 'present';
      node.removeAttributeNode(attribute);
    }
    for (const child of [...node.childNodes]) examine(child);
  };
  for (const node of [...svg.childNodes]) examine(node);
  return { found, svg };
}

/** The result is UTF-8, so the first line must not name another encoding. */
const svgBytes = svg =>
  new TextEncoder().encode(
    new XMLSerializer()
      .serializeToString(svg)
      .replace(/^(<\?xml[^>]*?\sencoding\s*=\s*)(["']).*?\2/, '$1$2UTF-8$2'),
  );

/* ---------- all files ---------- */

/** What a file says about its owner: { label: text }. */
async function detailsOf(file, bytes) {
  const engine = await I.engine();
  try {
    if (file.kind === 'svg') return examineSvg(engine, bytes).found;
    return engine.meta.read(bytes, file.kind);
  } catch (error) {
    throw error instanceof DC.UserError ? error : I.unreadable(file, error);
  }
}

async function withoutDetails({ kind }, bytes) {
  const engine = await I.engine();
  return kind === 'svg' ? svgBytes(examineSvg(engine, bytes).svg) : engine.meta.strip(bytes, kind);
}

const listed = labels =>
  labels
    .join(', ')
    .toLowerCase()
    .replace(/gps|xmp|iptc/g, name => name.toUpperCase());

async function removeDetails(file, ctx) {
  const bytes = await file.bytes();
  await I.checkComplete(file, bytes, ctx);
  const found = Object.keys(await detailsOf(file, bytes));
  const clean = await withoutDetails(file, bytes);
  const left = Object.keys(await detailsOf(file, clean));
  if (left.length)
    throw new DC.UserError(
      `"${file.name}": these details could not be removed: ${left.join(', ')}. ` +
        'Convert the picture to PNG instead.',
    );
  return {
    name: file.stem + '-clean.' + DC.ext(file.kind),
    blob: DC.blob(clean, file.kind),
    note: found.length ? 'removed: ' + listed(found) : 'nothing personal was found',
  };
}

/* ---------- the list on the page ---------- */

const MOST_FILES = 30; // nobody reads more, and each one has to be read completely

const DATE = /^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d:\d\d)\S*)?$/; // '2026:08:14 17:22:10'

/** A detail as people write it. */
const written = value =>
  String(value).replace(
    DATE,
    (all, year, month, day, time) => DC.dateText(+year, +month, +day, time) || all,
  );

/** A table for one file, with the place first. With several files, its name stands above it. */
async function describe(file, hasName) {
  const heading = hasName ? el('h2', {}, file.name) : '';
  let details;
  try {
    details = await detailsOf(file, await file.bytes());
  } catch (error) {
    return [heading, el('p', { class: 'msg bad' }, I.sentenceFor(error))];
  }
  const isPlace = name => name.includes('GPS');
  const rows = Object.entries(details).sort(([a], [b]) => isPlace(b) - isPlace(a));
  if (!rows.length)
    return [heading, el('p', { class: 'im-cap' }, 'No personal details found in this file.')];
  const cells = rows.map(([name, value]) =>
    el('tr', {}, el('th', { scope: 'row' }, name), el('td', { dir: 'auto' }, written(value))),
  );
  return [heading, el('table', { class: 'im-table' }, el('tbody', {}, cells))];
}

function view(host, files, api) {
  const list = el('div');
  host.append(list);
  if (files.length > MOST_FILES) {
    const text = `Showing the first ${MOST_FILES} files. All of them will be cleaned.`;
    host.append(el('p', { class: 'im-cap' }, text));
  }
  const fill = async () => {
    for (const file of files.slice(0, MOST_FILES)) {
      const description = api.alive() && (await describe(file, files.length > 1));
      if (description) list.append(...description);
    }
  };
  fill(); // not awaited: the tool can start before
  return {};
}

DC.tool({
  id: 'strip-metadata',
  name: 'Remove photo details',
  icon: 'map-pin-off',
  desc: 'Delete GPS location, date, camera, author and hidden previews without touching the picture',
  keywords: 'exif metadata gps location privacy anonymous strip clean remove camera data xmp iptc',
  long: 'Shows what a photo says about you, then removes it. The picture itself stays exactly the same.',
  accept: ['image'],
  action: 'Remove details',
  view,
  run: (files, options, ctx) =>
    I.each(files, ctx, (file, _, fileCtx) => removeDetails(file, fileCtx)),
});
