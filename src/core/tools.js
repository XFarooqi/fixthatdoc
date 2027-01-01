'use strict';
// The list of tools and the way to run one without the page around it.
const DC = window.DC;

DC.OPTION_TYPES = [
  'seg', // a few choices side by side
  'select',
  'range',
  'number',
  'text',
  'textarea',
  'password',
  'check',
  'color',
  'pos9', // one of nine places on a page
];

/** Declares a tool. docs/ARCHITECTURE.md describes the fields. */
DC.tool = declaration => {
  const tool = { min: 1, max: Infinity, options: [], keywords: '', ...declaration };
  if (DC.tools.has(tool.id)) throw new Error('Two tools are called ' + tool.id);
  for (const option of tool.options)
    if (!DC.OPTION_TYPES.includes(option.type))
      throw new Error(tool.id + ': unknown option type ' + option.type);
  DC.tools.set(tool.id, tool);
};

/** The options of a tool as the form shows them at first. */
DC.defaults = tool =>
  Object.fromEntries(tool.options.filter(option => option.id).map(({ id, def }) => [id, def]));

/** What a running tool uses to report progress, leave notes, ask for a password and notice Stop. */
DC.makeCtx = (overrides = {}) => {
  const stop = new AbortController();
  const notes = [];
  const facts = new Set();
  return {
    signal: stop.signal,
    cancel: () => stop.abort(),
    notes,
    facts, // those of the notes that are only good to know
    /** kind: 'fact' for what is good to know. Everything else is a warning and has to be read before saving. */
    note(text, kind) {
      const isNew = !notes.includes(text);
      if (isNew) notes.push(text);
      if (kind !== 'fact') facts.delete(text);
      else if (isNew) facts.add(text);
    },
    progress() {},
    /** Lets the page draw, and ends the run when the user pressed Stop. */
    async tick() {
      await new Promise(resolve => setTimeout(resolve));
      if (stop.signal.aborted) throw new DC.Cancelled();
    },
    async askPassword() {
      return null;
    },
    ...overrides,
  };
};

/** Runs a tool on File or DC.Src objects and returns [{ name, blob, note }]. */
DC.run = async (id, inputs, options = {}, ctx = DC.makeCtx()) => {
  const tool = DC.tools.get(id);
  if (!tool) throw new Error('No such tool: ' + id);
  const files = [];
  for (const input of inputs)
    files.push(input instanceof DC.Src ? input : await DC.Src.from(input));
  checkFiles(tool, files);
  const results = await tool.run(files, { ...DC.defaults(tool), ...options }, ctx);
  if (!results || !results.length) throw new Error('The tool returned no result.');
  for (const result of results) {
    if (!result.blob || !result.blob.size) throw new Error('"' + result.name + '" came out empty.');
    result.name = DC.safeName(result.name);
  }
  return results;
};

function checkFiles(tool, files) {
  const problem = files.map(file => DC.fileProblem(file, tool)).find(Boolean);
  if (problem) throw new DC.UserError(problem);
  if (files.length < tool.min)
    throw new DC.UserError('Add at least ' + DC.plural(tool.min, 'file') + '.');
  if (files.length > tool.max)
    throw new DC.UserError('This tool takes ' + DC.plural(tool.max, 'file') + ' at a time.');
}

/** Why a tool cannot take a file, or null. */
DC.fileProblem = (file, tool) => {
  if (!file.size) return '"' + file.name + '" is empty.';
  const accepted = DC.expand(tool.accept || []);
  return accepted.includes(file.kind) ? null : DC.rejectReason(file, tool);
};

const RESAVE = 'and save it as DOCX, XLSX or PPTX';
const OLD_OFFICE =
  'is in an Office format that cannot be read here. Open it in Office or LibreOffice ' +
  RESAVE +
  '.';
// What to do with files that no tool can read, by the kind that DC.sniff found.
const ADVICE = {
  raw: 'is a raw photo from a camera, which cannot be read here. Open it in a photo program and export it as JPG or TIFF.',
  locked:
    'is protected with a password. Open it in Office, remove the password, save it and add it again.',
  doc: OLD_OFFICE,
  ppt: OLD_OFFICE,
  xlsb: OLD_OFFICE,
  odf: OLD_OFFICE,
  rtf: OLD_OFFICE,
  ole:
    'is an old, damaged or password-protected Office file. Open it in Office ' +
    RESAVE +
    ' without a password.',
  iwork:
    'is a Pages, Numbers or Keynote file. Open it there and export it as PDF, Word, Excel or PowerPoint.',
};

/** Why a file of this kind is refused. The tool may be left out. */
DC.rejectReason = ({ name, kind }, tool) => {
  const accepts = tool?.accept?.length ? DC.kindNames(tool.accept) : '';
  if (ADVICE[kind]) return '"' + name + '" ' + ADVICE[kind];
  if (!accepts) return 'No tool here can open "' + name + '".';
  return '"' + name + '" is not a file this tool can read. It accepts ' + accepts + '.';
};

/** Is this option of any use with these files and the other options? */
DC.isShown = (option, values, files) => !option.show || Boolean(option.show(values, files));

/** Reports an option that is missing or outside its limits, instead of quietly changing it. */
DC.checkOptions = (tool, values, files = []) => {
  for (const option of tool.options) {
    if (!DC.isShown(option, values, files)) continue;
    const value = values[option.id];
    if (option.type === 'number') checkNumber(option, value);
    else if (option.required && !String(value ?? '').trim())
      throw new DC.UserError('Fill in "' + option.label + '".');
  }
};

function checkNumber({ label, min, max, optional }, value) {
  if (value == null) {
    if (optional) return;
    throw new DC.UserError('Enter a value for "' + label + '".');
  }
  if (Number.isNaN(value)) throw new DC.UserError('Enter a number for "' + label + '".');
  const low = min ?? -Infinity;
  const high = max ?? Infinity;
  if (value >= low && value <= high) return;
  if (min == null) throw new DC.UserError('"' + label + '" can be ' + max + ' at most.');
  if (max == null) throw new DC.UserError('"' + label + '" must be at least ' + min + '.');
  throw new DC.UserError('"' + label + '" must be between ' + min + ' and ' + max + '.');
}
