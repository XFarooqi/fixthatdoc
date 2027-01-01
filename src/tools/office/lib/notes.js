'use strict';
// What was not kept or can be wrong in a result, in plain words. The readers and writers only give codes.
const DC = window.DC;
const O = (DC.office ||= {});
const plural = DC.plural;

const LISTED_PAGES = 8;
const STANDARD_ROWS = 20000;

const pick = (count, one, many) => (count === 1 ? one : many);
const quoted = text => `"${text}"`;

/** "A, B, C, D and 3 more" */
function few(names, count = 4) {
  const rest = names.length - count;
  return names.slice(0, count).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

const onSheets = names => `${pick(names.length, 'sheet', 'sheets')} ${few(names)}`;
const onPages = names => `${pick(names.length, 'page', 'pages')} ${few(names, LISTED_PAGES)}`;
const pagesFirst = names => `${pick(names.length, 'Page', 'Pages')} ${few(names, LISTED_PAGES)}`;
const textBoxes = count => `${count} ${pick(count, 'text box', 'text boxes')}`;

/** What does not take anything away from the result. Everything else is a warning. */
const GOOD_TO_KNOW = new Set([
  'animations',
  'arabicfonts',
  'computerdates',
  'fonts',
  'footnotes',
  'gradients',
  'hiddentext',
  'islamicdates',
  'swapped',
]);

/** ['Cambria (Tinos)', 'Aptos (Carlito)'] -> 'Cambria by Tinos, Aptos by Carlito' */
const replaced = names => few(names, 6).replace(/ \(([^()]+)\)(?=,| and |$)/g, ' by $1');

/**
 * One function for each code: ({ n: how often it happened, names: what or where }, result) => the sentence, or nothing when it
 * does not matter for this result. `result` is described at O.notes.
 */
const SENTENCES = {
  // ---- things in documents that cannot be drawn or have no place in the result
  charts: ({ n, names }, { sheet }) =>
    sheet || names.length
      ? `${plural(n, 'chart')} left out (${onSheets(names)}).`
      : `${plural(n, 'chart')} could not be converted. The text [chart] marks the place.`,
  smartart: ({ n }) =>
    `${plural(n, 'diagram')} (SmartArt) could not be drawn. [diagram] marks the place, with the texts of ${pick(n, 'its', 'their')} boxes.`,
  objects: ({ n }) =>
    `${plural(n, 'embedded object')} ${pick(n, 'is', 'are')} only shown as a preview picture, if the file has one.`,
  metafiles: ({ n }, { to }) =>
    `${plural(n, 'picture')} in the EMF or WMF format cannot be shown here. ` +
    (to === 'pdf' ? 'A grey frame marks the place.' : 'The text [image] marks the place.'),
  images: ({ n }) =>
    `${plural(n, 'picture')} could not be read and ${pick(n, 'is', 'are')} missing.`,
  remoteimages: ({ n }) =>
    `${plural(n, 'picture')} ${pick(n, 'is', 'are')} stored outside this file, on the web or in another folder, and ${pick(n, 'is', 'are')} missing.`,
  shapes: ({ n, names }) =>
    `${plural(n, 'drawn shape')} (lines, arrows, boxes) ${pick(n, 'was', 'were')} left out` +
    (names.length ? ` (${onSheets(names)}).` : '.'),
  presets: ({ n, names }) =>
    `${plural(n, 'shape')} of a rare kind (${few(names)}) ${pick(n, 'is', 'are')} drawn as a plain rectangle.`,
  gradients: () => 'Colour gradients became one plain colour.',
  embeds: ({ n }) =>
    `${plural(n, 'embedded part')} (video, sound, frame or canvas) ${pick(n, 'was', 'were')} left out.`,
  media: ({ n }) =>
    n === 1
      ? 'A video or sound is only shown as a still picture.'
      : `${n} videos or sounds are only shown as still pictures.`,
  watermark: ({ names }) => {
    const text = names.length ? `${quoted(names[0])} ` : '';
    const advice = DC.tools.has('watermark-pdf') ? ' You can put it back with Watermark PDF.' : '';
    return `The watermark ${text}was left out.${advice}`;
  },
  cuthead: () =>
    'A header or footer is so high that it would leave no room for the text. Only its upper part is shown.',
  cutrows: ({ n }) =>
    `${plural(n, 'table row')} ${pick(n, 'has', 'have')} a fixed height that is too small for the text in ${pick(n, 'it', 'them')}. The rest of the text is hidden, as in the document itself.`,
  pageborders: (_, { flow }) => (flow ? '' : 'The border around the page was left out.'),
  columns: (_, { flow }) => (flow ? '' : 'Text set in several columns is shown in one column.'),

  // ---- texts
  equations: ({ n }) =>
    `${plural(n, 'formula')} ${pick(n, 'was', 'were')} written in one line, for example (a+b)/2 for a fraction. Compare ${pick(n, 'it', 'them')} with the original.`,
  signs: ({ n, names }) =>
    `${plural(n, 'sign')} in the font ${few(names)} could not be read. ${pick(n, 'It is', 'They are')} marked with ▯.`,
  fields: ({ n, names }) =>
    `${plural(n, 'part')} of the text (${few(names)}) ${pick(n, 'is', 'are')} missing, because Word only works ${pick(n, 'it', 'them')} out when it opens the file. Open the file in Word, press Ctrl+A and then F9, save it and convert it again.`,
  autodate: ({ names }) =>
    `The file has a date or time that changes to the current one whenever the file is opened. The result shows what was saved: ${few(names, 3)}.`,
  listnumbers: ({ names }) =>
    `List numbers of a kind that is not known here (${few(names)}) were written as 1, 2, 3.`,
  imported: ({ n }) =>
    `${plural(n, 'part')} of this file ${pick(n, 'is', 'are')} stored in another format inside it and ${pick(n, 'was', 'were')} left out. Open the file in Word, save it and convert it again. Then nothing is missing.`,
  subdocs: ({ n }) =>
    `${plural(n, 'document')} embedded in this file ${pick(n, 'was', 'were')} left out.`,
  tracked: () =>
    'The file has tracked changes. The result shows the text as if all of them were accepted.',
  comments: ({ names }) => `Comments${names.length ? ` in ${onSheets(names)}` : ''} were left out.`,
  footnotes: ({ n }) =>
    `${plural(n, 'footnote')} ${pick(n, 'is', 'are')} placed at the end of the document, not at the bottom of the page.`,
  textboxes: ({ n }) =>
    `${textBoxes(n)} ${pick(n, 'was', 'were')} placed between the paragraphs, so the position can differ.`,
  hidden: () => 'Text that is hidden in the document was left out.',
  formfields: ({ n }) => `${plural(n, 'form field')} ${pick(n, 'was', 'were')} left out.`,
  fonts: ({ names }, { to }) =>
    to === 'pdf' &&
    `${pick(names.length, 'A font that is not built in was', 'Fonts that are not built in were')} replaced: ${replaced(names)}. Letters look a little different, and lines can break in other places.`,
  arabicfonts: ({ names }, { to }) =>
    to === 'pdf' &&
    `Arabic and Urdu text in ${few(names, 5)} is set in Noto Naskh Arabic or Noto Nastaliq Urdu.`,

  // ---- web pages and text files
  stylesheets: () =>
    'The page takes its design from another file, which is not loaded. Colours and layout can differ from what you see in the browser.',
  scriptpage: () =>
    'This page builds its content with a script. Scripts are never run here, so the content is missing. Open the page in your browser and print it as PDF instead.',
  charset: ({ names }) =>
    `The file does not say which character set it uses. It was read as ${names[0]}. Check the names and accents.`,

  // ---- slides
  hiddenslides: ({ n }) => `${plural(n, 'hidden slide')} ${pick(n, 'was', 'were')} left out.`,
  hiddentext: ({ n }) =>
    `${plural(n, 'hidden object')} with text ${pick(n, 'was', 'were')} left out. PowerPoint does not show or print ${pick(n, 'it', 'them')} either.`,
  notes: ({ n }) => `Speaker notes on ${plural(n, 'slide')} were left out.`,
  animations: ({ n }) =>
    `Animations on ${plural(n, 'slide')} are gone. Everything is shown at once.`,

  // ---- spreadsheets
  formulas: ({ n, names }) =>
    `${plural(n, 'formula')} ${pick(n, 'has', 'have')} no saved result, so ${pick(n, 'the cell is', 'the cells are')} empty (${few(names, 3)}). Open the file in Excel, save it, and convert it again.`,
  hiddensheets: ({ n, names }, { keepsHidden }) =>
    `The hidden ${pick(n, 'sheet', 'sheets')} ${few(names)} ${pick(n, 'was', 'were')} ${keepsHidden ? 'included' : 'left out'}.`,
  hiddencells: ({ names }, { keepsHidden }) =>
    `Rows or columns hidden in Excel ${keepsHidden ? 'are included' : 'were left out'} (${onSheets(names)}).`,
  hiddenvalues: ({ n, names }) =>
    `${plural(n, 'cell')} ${pick(n, 'holds', 'hold')} a value that Excel does not show, because the number format hides it (${few(names, 3)}). ${pick(n, 'It is', 'They are')} empty in the result.`,
  sheettexts: ({ n, names }) =>
    `${textBoxes(n)} on the sheets ${pick(n, 'was', 'were')} left out: ${few(names.map(quoted), 3)}.`,
  sheetpictures: ({ n, names }) =>
    `${plural(n, 'picture')} on ${onSheets(names)} ${pick(n, 'was', 'were')} left out.`,
  sheetheader: ({ names }) =>
    `Page headers and footers set in Excel were left out (${onSheets(names)}).`,
  condformat: ({ names }) =>
    `Colours set by conditional formatting are missing (${onSheets(names)}).`,
  printarea: ({ names }) => `Only the print area set in Excel was used (${onSheets(names)}).`,
  computerdates: () =>
    'Dates in the standard format of Excel look different on each computer. They were written like 05-Jun-2026, so that nobody mixes up day and month.',
  islamicdates: () =>
    'Dates that Excel shows in the Islamic calendar were written in the Gregorian calendar, like 05-Jun-2026.',
  rows: ({ n, names }, { maxRows = STANDARD_ROWS }) =>
    `Only the first ${maxRows.toLocaleString('en')} rows are in the result. ${n.toLocaleString('en')} ${pick(n, 'row is', 'rows are')} missing (${few(names)}). Split the file to convert all of it.`,
  quotes: () =>
    'A quotation mark in the file is never closed, so quotation marks were kept as normal characters. Check the columns.',
  textdates: ({ n, names }) =>
    `${plural(n, 'date')} (${few(names, 3)}) stayed text, because it is not certain which day ${pick(n, 'it means', 'they mean')}.`,
  unclearnumbers: ({ n, names }) =>
    `${plural(n, 'number')} (${few(names, 3)}) stayed text, because the file does not show whether decimals come after a comma or a point.`,
  textnumbers: ({ n, names }) =>
    `${plural(n, 'amount')} (${few(names, 3)}) stayed text, because ${pick(n, 'it is not written like a number', 'they are not written like numbers')}. Excel does not add ${pick(n, 'it', 'them')} up.`,

  // ---- PDF files
  unknown: ({ n, names }) =>
    `${plural(n, 'character')} on ${onPages(names)} could not be read, because the PDF does not say which ${pick(n, 'character it is', 'characters they are')}. ${pick(n, 'It is', 'They are')} marked with ▯. Look ${pick(n, 'it', 'them')} up in the PDF.`,
  marks: ({ n, names }) =>
    `${n} ${pick(n, 'dot or accent', 'dots or accents')} on ${onPages(names)} ${pick(n, 'is', 'are')} missing, because the PDF does not say what ${pick(n, 'it is', 'they are')}. Check the words there.`,
  guessed: ({ names }) =>
    `The PDF does not say which characters are on ${onPages(names)}. They were worked out from their codes, so compare the text with the PDF, above all the numbers.`,
  nocodes: ({ names }) =>
    `The letters on ${onPages(names)} are only shapes: the PDF does not say which characters they are, so the text is missing. Image to text can read it from the picture of the page.`,
  lost: ({ n, names }) =>
    `${plural(n, 'character')} of ${onPages(names)} did not reach the result. Compare ${pick(names.length, 'that page', 'those pages')} with the PDF.`,
  background: ({ names }) =>
    `The background picture of ${onPages(names)} could not be drawn and was left out.`,
  swapped: ({ names }) =>
    `Fonts few computers have were replaced with common ones: ${few(names, 6)}.`,
  rotated: ({ names }) => `Sideways text was left out (${onPages(names)}).`,
  vector: ({ names }, { backdrop }) =>
    backdrop
      ? 'Charts and drawings are part of the background picture and cannot be edited.'
      : `Charts and drawings made of lines were left out (${onPages(names)}).`,
  scan: ({ names }) =>
    `${pagesFirst(names)} ${pick(names.length, 'is a scan', 'are scans')} without text. Run OCR PDF first to get the text of ${pick(names.length, 'that page', 'those pages')}.`,
  notext: ({ names }) => `${pagesFirst(names)} ${pick(names.length, 'has', 'have')} no text.`,
};

/** Tells the user something about a file. With several files, its name stands before it. */
O.note = (ctx, file, text, many, kind) => ctx.note(many ? `"${file.name}": ${text}` : text, kind);

/**
 * Tells the user what the warnings of a reader or writer mean: [{ c: code, n, names }]. `result` says where they end up:
 * to: the kind of file, for example 'pdf'
 * many: there is more than one file
 * sheet: it was a spreadsheet
 * flow: the result has no pages
 * backdrop: slides have a picture of the page behind the text
 * keepsHidden: hidden sheets, rows and columns are in the result
 * maxRows: how many rows were converted at most
 * `skip` lists codes that do not matter here.
 */
O.notes = (ctx, file, warnings, result = {}, skip = []) => {
  for (const warning of warnings ?? []) {
    if (skip.includes(warning.c)) continue;
    const sentence = SENTENCES[warning.c];
    if (!sentence) console.warn('no wording for', warning.c);
    const text = sentence?.(warning, result);
    if (text) O.note(ctx, file, text, result.many, GOOD_TO_KNOW.has(warning.c) && 'fact');
  }
};
