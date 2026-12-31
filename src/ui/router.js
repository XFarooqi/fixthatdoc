'use strict';
// Which page is shown. The part of the address after "#/" is the id of a tool.
const DC = window.DC;

const HOME_TITLE = 'FixThatDoc: PDF, image and document tools';
const MAX_IDLE_PAGES = 3;

const main = document.getElementById('main');
const search = document.getElementById('q');

// Every visit is an entry in the browser's history. Going back shows a tool as it was left, with its
// files, changes and results.
const pages = new Map(); // entry -> the DC.ToolPage that it shows
const positions = new Map(); // entry -> how far it was scrolled
const left = new Set(); // the pages that are not on the screen, the one left last at the end

let page = null; // the open DC.ToolPage, or null on the start page
let entry = null; // the history entry that is shown
let arriving = {}; // what the next page gets: files, or a page that was left

const home = new DC.HomePage({
  reopen: old => show(old.tool, { old }),
  discard: old => {
    forget(old);
    listUnsaved();
    main.focus({ preventScroll: true });
  },
});

const listUnsaved = () => home.listUnsaved([...left].filter(old => old.unsaved));

/** A name for the current history entry. It survives going back and forward. */
function historyEntry() {
  if (!history.state?.entry)
    try {
      history.replaceState({ entry: Date.now() + '-' + Math.random() }, '');
    } catch {
      return null; // going back then opens an empty page
    }
  return history.state.entry;
}

function forget(old) {
  left.delete(old);
  for (const [at, its] of pages) if (its === old) pages.delete(at);
  old.close();
}

/** Keeps the page for later. The oldest pages are closed to free memory, but never with unsaved work. */
function leavePage() {
  DC.closeDialogs();
  positions.set(entry, scrollY);
  if (!page) return;
  page.stop();
  if (page.inUse) left.add(page);
  else forget(page);
  page = null;
  const idle = [...left].filter(old => !old.atRisk);
  for (const old of idle.slice(0, -MAX_IDLE_PAGES)) forget(old);
}

function showPage() {
  leavePage();
  history.scrollRestoration = 'manual'; // the browser would scroll before the page is there
  entry = historyEntry();
  const { files, old = !files && entry && pages.get(entry) } = arriving;
  arriving = {};
  const tool = DC.tools.get(location.hash.replace(/^#\/?/, ''));
  if (tool) {
    page = old && old.tool === tool ? old : new DC.ToolPage(tool, { open: DC.openTool });
    left.delete(page);
    pages.set(entry, page);
  } else listUnsaved();
  document.title = tool ? tool.name + ' - FixThatDoc' : HOME_TITLE;
  main.replaceChildren(tool ? page.root : home.root);
  if (files) page.add(files);
  scrollTo(0, positions.get(entry) || 0);
}

function show(tool, what) {
  arriving = what;
  location.hash = '#/' + tool.id;
}

/** Opens a tool, with files if there are any. */
DC.openTool = (tool, files) => show(tool, { files });

/** The open tool page, or null. */
DC.currentPage = () => page;

addEventListener('hashchange', () => {
  showPage();
  // Someone who searches from a tool page goes on typing.
  if (page || document.activeElement !== search) main.focus({ preventScroll: true });
});

addEventListener('beforeunload', event => {
  if (![page, ...left].some(one => one?.atRisk)) return;
  event.preventDefault();
  event.returnValue = true; // for browsers from before 2024
});

/* ---------- search ---------- */

search.addEventListener('input', () => {
  if (page?.refuse()) {
    search.value = '';
    return;
  }
  home.search(search.value);
  if (page) location.hash = '#/';
});

search.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing || !search.value.trim()) return;
  main.querySelector('.tile')?.click();
});

addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target.closest('input,textarea,select,[contenteditable]')) return;
  if (document.querySelector('dialog[open]')) return;
  event.preventDefault();
  search.focus();
});

// "All tools" and the name of the app show everything, also after a search.
addEventListener('click', event => {
  if (!event.target.closest('a[href="#/"]')) return;
  search.value = '';
  home.reset();
});

showPage();
DC.ready = true;
