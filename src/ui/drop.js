'use strict';
// Files that are dropped or pasted anywhere on the page.
const DC = window.DC;
const { el, icon } = DC;

const FOLDER_ADVICE =
  'Folders cannot be dropped here. Open the folder and drop the files inside it.';

const carriesFiles = event => event.dataTransfer?.types.includes('Files');
const isFolder = item => Boolean(item.webkitGetAsEntry?.()?.isDirectory);

addEventListener('dragover', event => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  document.body.classList.add('over');
});

addEventListener('dragleave', event => {
  if (!event.relatedTarget) document.body.classList.remove('over');
});

addEventListener('drop', event => {
  document.body.classList.remove('over');
  if (!carriesFiles(event)) return;
  event.preventDefault();
  const items = [...event.dataTransfer.items].filter(item => item.kind === 'file');
  if (items.some(isFolder)) DC.toast(FOLDER_ADVICE);
  receive(items.filter(item => !isFolder(item)).map(item => item.getAsFile()));
});

addEventListener('paste', event => {
  const files = [...(event.clipboardData?.files || [])];
  if (!files.length) return;
  // Copied cells and formatted text arrive as text and as a picture of it. A text field wants the text.
  const intoField = event.target.closest('input,textarea,[contenteditable]');
  if (intoField && event.clipboardData.types.includes('text/plain')) return;
  event.preventDefault();
  receive(files);
});

async function receive(files) {
  if (!files.length) return;
  const page = DC.currentPage();
  if (page && document.querySelector('dialog[open]')) DC.toast('Close this window first.');
  else if (page) page.add(files);
  else await offerTools(files);
}

let latestDrop = null;

/** Files dropped on the start page: asks which tool should take them. */
async function offerTools(files) {
  latestDrop = files;
  let sources;
  try {
    sources = await Promise.all(files.map(file => DC.Src.from(file)));
  } catch {
    DC.toast('That could not be read. ' + FOLDER_ADVICE);
    return;
  }
  // Looking at many files takes a moment, in which the user can drop others or open a tool.
  if (latestDrop !== files) return;
  if (DC.currentPage()) {
    DC.currentPage().add(sources);
    return;
  }
  const tools = [...DC.tools.values()].filter(
    tool =>
      files.length >= tool.min &&
      files.length <= tool.max &&
      sources.every(source => !DC.fileProblem(source, tool)),
  );
  if (!tools.length) {
    const unusable = sources.find(source => !source.size || !DC.MIME[source.kind]);
    DC.toast(
      unusable
        ? DC.fileProblem(unusable, {})
        : 'No single tool here takes these files together. Try fewer, or only one kind of file.',
    );
    return;
  }
  DC.closeDialogs();
  const what = files.length > 1 ? 'these ' + files.length + ' files' : '"' + files[0].name + '"';
  DC.dialog('What should happen to ' + what + '?', toolChoice(tools, sources), [
    ['Cancel', '', true],
  ]);
}

const toolChoice = (usable, files) =>
  el(
    'div',
    { class: 'choice' },
    DC.categories.map(({ title, tools }) => {
      const fitting = tools.filter(tool => usable.includes(tool));
      return fitting.length
        ? [el('h3', {}, title), el('div', { class: 'bar' }, fitting.map(chooser(files)))]
        : null;
    }),
  );

const chooser = files => tool =>
  el(
    'button',
    {
      type: 'button',
      class: 'btn alt sm',
      onclick: () => {
        DC.closeDialogs();
        DC.openTool(tool, files);
      },
    },
    icon(tool.icon),
    tool.name,
  );
