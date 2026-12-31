'use strict';
// Reads documents of all kinds into the model of the engine: { meta, sections, warnings }.
const DC = window.DC;
const O = (DC.office ||= {});
const UserError = DC.UserError;

const MOST_ROWS = 20000; // of a CSV file that becomes a PDF

/** The character set that a web page names itself. */
const namedCharset = text => /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(text)?.[1];

/**
 * The text of a CSV, HTML, Markdown or plain text file. When its character set had to be guessed, file.encoding says which one
 * it was.
 */
O.text = async file => {
  const text = await file.text();
  const named = file.encoding && file.kind === 'html' && namedCharset(text);
  if (!named || /^utf-?8$/i.test(named)) return text;
  try {
    const decoded = new TextDecoder(named).decode(await file.bytes());
    file.encoding = undefined;
    return decoded;
  } catch {
    return text; // no browser knows a character set of that name
  }
};

/** What has to be said about a file after O.text, as a list of warnings. */
O.textWarnings = file =>
  file.encoding && !file.pasted ? [{ c: 'charset', n: 1, names: [file.encoding] }] : [];

async function readCsv(E, file, options) {
  const { rows, badQuotes } = E.parseCsv(await O.text(file));
  if (!rows.length) throw new UserError(`"${file.name}" has no rows.`);
  const most = options.maxRows || MOST_ROWS;
  const warnings = new E.Warn();
  if (rows.length > most) warnings.add('rows', rows.length - most, file.name);
  if (badQuotes) warnings.add('quotes');
  const model = E.readCsvRows(rows.slice(0, most), options);
  return { ...model, warnings: warnings.list() };
}

const readSpreadsheet = async (E, file, options) =>
  E.readXlsx(await O.sheetjs(), await file.bytes(), options);

const READERS = {
  docx: async (E, file) => E.readDocx(await file.bytes()),
  pptx: async (E, file, options) => E.readPptx(await file.bytes(), options),
  xlsx: readSpreadsheet,
  xls: readSpreadsheet,
  ods: readSpreadsheet,
  csv: readCsv,
  html: async (E, file, options) => E.readHtml(await O.text(file), options),
  md: async (E, file, options) => E.readMarkdown(await O.text(file), options),
  txt: async (E, file, options) => E.readText(await O.text(file), options),
};

/** Any document as a model. The options depend on the reader of its kind, see engine-office. */
O.read = (file, options = {}) =>
  O.guard(file, async () => {
    const read = READERS[file.kind] ?? READERS.txt;
    const model = await read(await O.engine(), file, options);
    model.warnings = [...(model.warnings ?? []), ...O.textWarnings(file)];
    return model;
  });

/** The same file, read as another kind. */
O.readAs = (file, kind) =>
  Object.assign(Object.create(Object.getPrototypeOf(file)), file, { kind });

const hasContent = block =>
  block.t !== 'p' || (block.runs ?? []).some(run => run.x?.trim() || run.img);

/** Whether a model has anything to show. */
O.hasContent = model =>
  model.sections.some(
    ({ shapes = [], blocks = [] }) => shapes.length > 0 || blocks.some(hasContent),
  );

/** Why a web page or a text without content cannot be converted. */
O.whyEmpty = (file, model) => {
  if (model.warnings.some(({ c }) => c === 'scriptpage'))
    return `"${file.name}" builds its content with a script. Scripts are never run here, so there is nothing to convert. Open the page in your browser and print it as PDF instead.`;
  const place = file.pasted ? 'what you pasted' : `"${file.name}"`;
  return `There is no text or picture in ${place}.`;
};

/** Text that the user has pasted, as if it were a file. */
function pasted(text, kind, name) {
  const file = new DC.Src(new File([text], `${name}.${DC.ext(kind)}`), kind);
  file.pasted = true;
  return file;
}

/** The files, or the pasted text when there are none. `what` is missing when there is neither. */
O.input = (files, text, kind, name, what) => {
  if (files.length) return files;
  if (!text?.trim()) throw new UserError(`Add ${what} or paste some text.`);
  return [pasted(text, kind, name)];
};
