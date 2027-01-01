'use strict';
// What a tool made: how it went, the files to save, and tools that can go on with them.
const DC = window.DC;
const { el, icon } = DC;

const MAX_SHOWN = 200;

const NEXT_SHOWN = 4; // the others are behind a button

// The ones that are needed most come first.
const NEXT_TOOLS = {
  pdf: [
    'compress-pdf',
    'merge-pdf',
    'sign-pdf',
    'protect-pdf',
    'organize-pdf',
    'watermark-pdf',
    'pdf-to-image',
    'pdf-to-word',
  ],
  image: [
    'compress-image',
    'resize-image',
    'crop-image',
    'convert-image',
    'image-to-pdf',
    'watermark-image',
    'photo-sheet',
  ],
  docx: ['word-to-pdf', 'word-to-text'],
  xlsx: ['excel-to-pdf', 'excel-to-csv'],
  pptx: ['powerpoint-to-pdf'],
  csv: ['csv-to-excel', 'excel-to-pdf'],
  html: ['html-to-pdf', 'text-to-word'],
  md: ['text-to-pdf', 'text-to-word'],
  txt: ['text-to-pdf', 'text-to-word'],
};

const kindOf = blob => {
  const type = blob.type.split(';')[0];
  return Object.keys(DC.MIME).find(kind => DC.MIME[kind] === type);
};

/** A small picture of a result that is a picture. */
function picture({ name, blob }) {
  const kind = kindOf(blob);
  return DC.IMAGES.includes(kind) && DC.thumbnail(new DC.Src(new File([blob], name), kind));
}

/** Tools that accept these results as they are. */
function nextTools(tool, results) {
  const kinds = new Set(results.map(result => kindOf(result.blob)));
  if (kinds.size !== 1) return [];
  const [kind] = kinds;
  const ids = NEXT_TOOLS[kind] || (DC.IMAGES.includes(kind) ? NEXT_TOOLS.image : []);
  return ids
    .map(id => DC.tools.get(id))
    .filter(
      next =>
        next &&
        next !== tool &&
        DC.expand(next.accept).includes(kind) &&
        results.length >= next.min &&
        results.length <= next.max,
    );
}

/** True when every result has exactly the bytes of the file it was made from. */
async function sameAsBefore(results, files) {
  if (results.length !== files.length) return false;
  for (const [i, { blob }] of results.entries()) {
    if (blob.size !== files[i].size) return false;
    const [after, before] = await Promise.all([blob.arrayBuffer(), files[i].bytes()]);
    if (!new Uint8Array(after).every((byte, at) => byte === before[at])) return false;
  }
  return true;
}

/** How much space was saved, for tools that are used for it. Notes say why a file is as large as before. */
async function savedSpace(tool, results, files, notes) {
  const before = files.reduce((sum, file) => sum + file.size, 0);
  const after = results.reduce((sum, result) => sum + result.blob.size, 0);
  if (!tool.forSize || !before) return '';
  const sizes = DC.size(before) + ' to ' + DC.size(after);
  const saved = Math.round((1 - after / before) * 100);
  if (saved > 0) return sizes + ', ' + saved + '% smaller';
  if (await sameAsBefore(results, files))
    return notes.length ? '' : 'Already as small as it can go. You have the original back.';
  return after < before ? 'Less than 1% smaller. The files were already small.' : sizes;
}

DC.Results = class {
  /** onnext(tool, files) opens another tool with the results. */
  constructor({ tool, onnext, onerror }) {
    this.tool = tool;
    this.onnext = onnext;
    this.onerror = onerror;
    this.root = el('div', { class: 'results' });
    this.notSaved = new Set();
  }

  /** True while a result has not been saved. */
  get unsaved() {
    return this.notSaved.size > 0;
  }

  clear() {
    this.notSaved.clear();
    this.root.replaceChildren();
  }

  /** The results stay after a change, because making them again can take minutes, but they say so. */
  markOutdated() {
    if (this.outdated) this.outdated.hidden = false;
  }

  /** notes and facts: from the context of the run. */
  async show(results, { notes, facts }, files) {
    const named = DC.uniqueNames(results);
    const saved = await savedSpace(this.tool, named, files, notes);
    const warnings = notes.filter(text => !facts.has(text));
    this.clear();
    DC.hideToast(); // it was about the work before
    this.notSaved = new Set(named);
    this.outdated = el(
      'div',
      { class: 'msg warn', hidden: true },
      'You changed something. These results were made before that.',
    );
    const heading = el(
      'h2',
      { tabIndex: -1 },
      named.length > 1 ? 'Your ' + named.length + ' files are ready' : 'Your file is ready',
    );
    const zips = named.length > 1 ? DC.zipGroups(named) : [];
    this.root.replaceChildren(
      ...[
        heading,
        this.outdated,
        saved && el('div', { class: 'msg ok' }, saved),
        warnings.length && el('div', { class: 'msg warn' }, DC.bullets(warnings)),
        zips.length > 0 &&
          el(
            'div',
            { class: 'bar' },
            zips.map((group, i) => this.saveAllButton(group, zips.length > 1 && i + 1)),
          ),
        el(
          'ul',
          { class: 'res' },
          named.slice(0, MAX_SHOWN).map((result, index) =>
            this.row(result, {
              withPicture: index < DC.MAX_THUMBNAILS,
              several: named.length > 1,
            }),
          ),
        ),
        named.length > MAX_SHOWN &&
          el(
            'p',
            { class: 'lead' },
            'Showing the first ' + MAX_SHOWN + ' of ' + named.length + '. The ZIP has all of them.',
          ),
        facts.size > 0 && el('div', { class: 'facts' }, DC.bullets([...facts])),
        this.nextSteps(named),
      ].filter(Boolean),
    );
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.root.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' });
    heading.focus({ preventScroll: true });
  }

  row(result, { withPicture, several }) {
    const { name, blob, note } = result;
    const save = () => {
      DC.save(blob, name);
      this.notSaved.delete(result);
    };
    return el(
      'li',
      {},
      withPicture && picture(result),
      el(
        'span',
        { class: 'nm' },
        el('b', { dir: 'auto' }, name),
        el('small', {}, [DC.size(blob.size), note].filter(Boolean).join(' · ')),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'btn sm' + (several ? ' alt' : ''),
          'aria-label': 'Save ' + name,
          onclick: save,
        },
        icon('download'),
        'Save',
      ),
    );
  }

  /** number: which of several ZIP files this is, because one can hold only so much. */
  saveAllButton(results, number) {
    const file = this.tool.id + '-results' + (number ? '-' + number : '') + '.zip';
    const button = el(
      'button',
      {
        type: 'button',
        class: 'btn',
        onclick: async () => {
          button.disabled = true;
          try {
            DC.save(await DC.zip(results), DC.safeName(file));
            for (const result of results) this.notSaved.delete(result);
          } catch (error) {
            this.onerror(error);
          }
          button.disabled = false;
        },
      },
      icon('download'),
      number
        ? 'Save ZIP ' + number + ' (' + DC.plural(results.length, 'file') + ')'
        : 'Save all ' + results.length + ' files as ZIP',
    );
    return button;
  }

  nextSteps(results) {
    const tools = nextTools(this.tool, results);
    if (!tools.length) return null;
    const button = tool =>
      el(
        'button',
        {
          type: 'button',
          class: 'btn alt sm',
          onclick: () =>
            this.onnext(
              tool,
              results.map(({ name, blob }) => new File([blob], name, { type: blob.type })),
            ),
        },
        icon(tool.icon),
        tool.name,
      );
    const others = tools.slice(NEXT_SHOWN).map(button);
    const more = el(
      'button',
      {
        type: 'button',
        class: 'link',
        onclick: () => {
          more.replaceWith(...others);
          others[0].focus();
        },
      },
      'More tools',
    );
    return el(
      'div',
      { class: 'bar next' },
      el('h2', {}, `Use ${results.length > 1 ? 'them' : 'it'} in`),
      tools.slice(0, NEXT_SHOWN).map(button),
      others.length > 0 && more,
    );
  }
};
