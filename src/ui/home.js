'use strict';
// The start page: a slip to tick what is wrong with a file, the tools that fix it, all tools by category
// or those that match a search, and work that is not saved yet.
const DC = window.DC;
const { el, icon } = DC;

const tile = tool =>
  el(
    'a',
    { class: 'tile', href: '#/' + tool.id },
    icon(tool.icon),
    el('span', {}, el('b', {}, tool.name), el('small', {}, tool.desc)),
  );

const section = (heading, title, tools) =>
  tools.length ? [el(heading, {}, title), el('div', { class: 'grid' }, tools.map(tile))] : [];

/** The spanner of the logo, turned around its nut. */
function spanner() {
  const tool = document.querySelector('.mark .tool').parentNode.cloneNode(true);
  tool.removeAttribute('transform');
  const picture = document.querySelector('.mark').cloneNode(false);
  picture.setAttribute('class', 'spanner');
  picture.setAttribute('viewBox', '-40 -44.4 80 80'); // the nut is in the middle
  picture.append(tool);
  return picture;
}

// The page and its search work in browsers from about these versions on.
const TESTED = 'Chrome and Edge 109, Firefox 115 and Safari 16.4';
const isTooOld =
  typeof DecompressionStream === 'undefined' || !CSS.supports('container-type: inline-size');

DC.HomePage = class {
  /** reopen and discard get a DC.ToolPage that was left with unsaved work. */
  constructor({ reopen, discard }) {
    this.reopen = reopen;
    this.discard = discard;
    this.ticked = new Set(); // of DC.problems
    this.query = '';
    this.unsaved = el('div', { class: 'unsaved' });
    this.slip = this.makeSlip();
    this.list = el('div');
    this.found = el('p', { class: 'sr', role: 'status' }); // for screen readers
    this.root = el(
      'div',
      {},
      isTooOld &&
        el(
          'p',
          { class: 'msg warn' },
          'This browser is too old for some of the tools. Update it, or use another one. This page works in ' +
            TESTED +
            ' and all newer versions.',
        ),
      this.unsaved,
      this.slip,
      this.found,
      this.list,
    );
    this.draw();
  }

  makeSlip() {
    this.boxes = DC.problems.map(problem =>
      el('input', {
        type: 'checkbox',
        onchange: event => this.tick(problem, event.target.checked),
      }),
    );
    this.count = el('b');
    this.fixes = el('span');
    this.clear = el('button', { type: 'button', onclick: () => this.untick() }, 'Clear the slip');
    this.spanner = spanner();
    const rows = DC.problems.map(({ title }, at) =>
      el('label', {}, this.boxes[at], el('span', {}, title)),
    );
    return el(
      'div',
      { class: 'slip' },
      el(
        'div',
        { class: 'sheet' },
        el('h1', {}, 'What is wrong with your document?'),
        el('p', { class: 'lead' }, 'Tick what fits. Everything runs on your device.'),
        el('div', { class: 'rows', role: 'group', 'aria-label': 'What is wrong' }, rows),
      ),
      el('div', { class: 'stub' }, this.spanner, this.count, this.fixes, this.clear),
    );
  }

  tick(problem, isWrong) {
    if (isWrong) this.ticked.add(problem);
    else this.ticked.delete(problem);
    this.draw();
  }

  untick() {
    this.ticked.clear();
    this.draw();
    this.boxes[0].focus(); // the button is gone
  }

  search(query) {
    this.query = query;
    this.draw();
  }

  /** Shows everything again. */
  reset() {
    this.ticked.clear();
    this.search('');
  }

  /** Tools that were left before everything in them was saved. */
  listUnsaved(pages) {
    this.unsaved.replaceChildren(
      ...(pages.length
        ? [
            el('h2', {}, 'Not saved yet'),
            el(
              'ul',
              { class: 'res' },
              pages.map(page => this.unsavedRow(page)),
            ),
          ]
        : []),
    );
  }

  unsavedRow(page) {
    const { tool, files } = page;
    const names = files.map(file => '"' + file.name + '"');
    const button = (label, style, onclick) =>
      el(
        'button',
        {
          type: 'button',
          class: 'btn sm' + style,
          'aria-label': label + ' ' + tool.name,
          onclick,
        },
        label,
      );
    return el(
      'li',
      {},
      icon(tool.icon),
      el(
        'span',
        { class: 'nm' },
        el('b', {}, tool.name),
        el(
          'small',
          {},
          names.length > 3 ? DC.plural(names.length, 'file') : names.join(', ') || tool.desc,
        ),
      ),
      button('Open', '', () => this.reopen(page)),
      button('Discard', ' alt', () => this.askDiscard(page)),
    );
  }

  async askDiscard(page) {
    const question = 'What you did in "' + page.tool.name + '" is not saved. It will be lost.';
    const answer = await DC.dialog('Discard it?', el('p', {}, question), [
      ['Discard', 'yes'],
      ['Keep', '', true],
    ]);
    if (answer === 'yes') this.discard(page);
  }

  draw() {
    const searching = this.query.trim() !== '';
    const groups = this.ticked.size ? this.fixing() : DC.categories;
    this.drawSlip(groups.flatMap(({ tools }) => tools).length);
    this.slip.hidden = searching;
    this.list.replaceChildren(
      ...(searching
        ? this.matches()
        : groups.flatMap(({ title, tools }) => section('h2', title, tools))),
    );
    if (searching) this.found.textContent = this.list.firstChild.textContent;
    else
      this.found.textContent = this.ticked.size
        ? this.count.textContent + ' ' + this.fixes.textContent
        : '';
  }

  drawSlip(count) {
    DC.problems.forEach((problem, at) => (this.boxes[at].checked = this.ticked.has(problem)));
    const isEmpty = !this.ticked.size;
    const fixes = count === 1 ? 'tool fixes that' : 'tools fix that';
    this.count.textContent = count;
    this.fixes.textContent = isEmpty ? 'tools in one file' : fixes;
    this.clear.hidden = isEmpty;
    // Every tick turns it to the next side of the nut.
    this.spanner.style.transform = 'rotate(' + (120 + this.ticked.size * 60) + 'deg)';
  }

  /** The ticked problems with their tools. A tool that fixes several of them appears once. */
  fixing() {
    const shown = new Set();
    return DC.problems
      .filter(problem => this.ticked.has(problem))
      .map(({ title, tools }) => {
        const more = tools.filter(tool => !shown.has(tool));
        for (const tool of more) shown.add(tool);
        return { title, tools: more };
      });
  }

  matches() {
    const tools = DC.findTools(this.query);
    if (tools.length) return section('h1', DC.plural(tools.length, 'tool') + ' found', tools);
    const advice = 'Try a file type such as "word" or an action such as "merge".';
    return [el('p', { class: 'msg' }, 'No tool matches "' + this.query.trim() + '". ' + advice)];
  }
};
