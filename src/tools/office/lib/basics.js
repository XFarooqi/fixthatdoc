'use strict';
// What every tool for documents needs: the engine and the libraries, plain sentences for failures, and result files.
const DC = window.DC;
const O = (DC.office ||= {});
const UserError = DC.UserError;

const TEXT_KINDS = ['txt', 'md', 'html', 'csv'];
const MEMORY_PROBLEM = /memory|allocation|Array buffer|Invalid array length/i;

/** The document engine, see engine-office. */
O.engine = async () => (await DC.text.env()).E;

O.sheetjs = async () => {
  await DC.script('sheetjs');
  return window.XLSX;
};
O.docx = async () => {
  await DC.script('docx');
  return window.Docx;
};
O.pptx = async () => {
  await DC.script('pptxgenjs');
  const { P } = window.PptxLib;
  return P?.default ?? P;
};

/** The kinds of files that this copy of the app knows. */
O.kinds = kinds => kinds.filter(kind => DC.MIME[kind]);

/** A result: `data` is text, bytes or a Blob. The note stands beside the name of the file. */
O.out = (name, data, kind, note) => {
  const type = TEXT_KINDS.includes(kind) ? DC.MIME[kind] + ';charset=utf-8' : kind;
  return { name, blob: data instanceof Blob ? data : DC.blob(data, type), note };
};

/** Shows what is being done, and ends the run when the user pressed Stop. `share`: how much is done, from 0 to 1. */
O.step = async (ctx, share, text) => {
  ctx.progress(share, text);
  await ctx.tick();
};

/** Calls use(file, ctx, many) for one file after the other, each with its own part of the progress bar. */
O.each = (files, ctx, use) =>
  DC.pdf.each(files, ctx, (file, part) => use(file, part, files.length > 1));

/** What to tell the user about the errors with a code that the engine throws. */
const PROBLEMS = {
  locked: file => DC.rejectReason({ name: file.name, kind: 'locked' }, { accept: [file.kind] }),
  unsafe: ({ name }) =>
    `"${name}" unpacks to an enormous size, which is typical of a harmful file. It was not opened.`,
  toobig: ({ name }) =>
    `"${name}" has more rows or columns than an Excel sheet can hold (1,048,576 rows, 16,384 columns). Split it first.`,
  farcell: ({ name }, { cell }) =>
    `"${name}" reaches as far as cell ${cell}, although almost everything before it is empty. Press Ctrl+End in Excel to find stray values there, delete them and convert the file again.`,
  longcell: ({ name }) =>
    `"${name}" has a cell with more than 32,767 characters, which Excel cannot store.`,
  json: ({ name }, { message }) => `"${name}" is not valid JSON: ${message}`,
};

/** Runs a reader or a writer and turns its failures into plain sentences about this file. */
O.guard = async (file, run) => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof UserError || error instanceof DC.Cancelled) throw error;
    if (Object.hasOwn(PROBLEMS, error.code)) throw new UserError(PROBLEMS[error.code](file, error));
    if (MEMORY_PROBLEM.test(error.message)) throw error; // the page knows what to say
    console.warn(file.name, error);
    const format = DC.ext(file.kind || 'txt').toUpperCase();
    throw new UserError(
      `"${file.name}" could not be converted. It is damaged, or it contains something that this page cannot read. Open it in the program it came from, save it again as ${format} and try once more.`,
    );
  }
};
