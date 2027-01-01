'use strict';
// The tool "Redact PDF" and its editor. What happens to the file is in lib/redaction.js.
const DC = window.DC;
const P = DC.pdf;
const { el, UserError } = DC;

const MAY_BE_MISSED =
  'Words that are split between two pages or written in an unusual way may be missed. Look through the pages before you pass the file on.';
const IN_PICTURES =
  'Words inside pictures and scans cannot be found this way; draw boxes over them.';
const AT_ONCE = 8; // pages
const AS_PICTURES = 'Turn marked pages into pictures';
const NOTHING_TO_READ = 'This file has no readable text, it is probably a scan.';

/** What the user typed, as the engines want it. */
function searchFor(text, { matchCase, whole }) {
  const words = String(text).replace(/\s+/g, ' ').trim();
  if (words.length < 2) throw new UserError('Type at least two characters to search for.');
  return { text: words, matchCase: !!matchCase, whole: !!whole };
}

P.tool({
  id: 'redact-pdf',
  name: 'Redact PDF',
  icon: 'eraser',
  desc: 'Black out text and pictures for good',
  keywords: 'censor blackout hide remove sensitive private delete text',
  accept: ['pdf'],
  max: 1,
  action: 'Remove for good',
  long: 'Draw boxes or search for words. What is under a box is deleted from the file, not just covered.',
  tip: 'What is under a box is deleted from the file, not just covered.',
  options: [
    {
      id: 'safest',
      type: 'check',
      label: AS_PICTURES,
      def: false,
      help: 'The safest choice for scans with hidden text and for drawings. Text on those pages can no longer be selected.',
    },
  ],
  view: (host, [file], api) => new Editor(host, api).open(file),

  /**
   * options.rects: [{ page, x, y, w, h }], fractions of the page as it is shown.
   * options.words: [{ text, matchCase, whole }], what the user searched for in the editor.
   * options.find: a text or a list of texts to search for, with options.matchCase and options.whole.
   */
  async run([file], options, ctx) {
    const bytes = await P.openToChange(file, ctx, { tellsSignatures: false });
    const doc = await P.view(bytes);
    try {
      const boxes = usableBoxes(options.rects || [], doc.numPages);
      const mustGo = [options.find || []]
        .flat()
        .filter(Boolean)
        .map(text => searchFor(text, options));
      const words = [...mustGo, ...(options.words || [])];
      for (const word of mustGo) boxes.push(...(await boxesFor(word, bytes, doc, ctx)));
      if (!boxes.length && !words.length)
        throw new UserError('Mark something first: draw a box or search for words.');
      const job = { boxes, words, mustGo, safest: !!options.safest, name: file.stem };
      const { bytes: done, report } = await P.redaction.redact(bytes, doc, job, ctx);
      P.redactionNotes.tellAbout(report, job, ctx);
      const areas = boxes.length - report.empty.reduce((sum, { count }) => sum + count, 0);
      const nothing = boxes.length ? 'Nothing was under the boxes' : 'Hidden text removed';
      const summary = areas ? `${DC.plural(areas, 'area')} removed` : nothing;
      return [P.out(`${file.stem}-redacted`, done, summary)];
    } finally {
      P.close(doc);
    }
  },
});

function usableBoxes(boxes, pageCount) {
  for (const { page } of boxes)
    if (!(page >= 0 && page < pageCount)) throw new UserError(`Page ${page + 1} does not exist.`);
  return boxes.filter(({ w, h }) => w > 0 && h > 0);
}

async function boxesFor(word, bytes, doc, ctx) {
  ctx.progress(0.05, 'Searching');
  const found = await P.redaction.findWords(bytes, doc, [word], ctx, part =>
    ctx.progress(0.05 + part * 0.1),
  );
  const isAnywhere = found.boxes.length || P.redaction.elsewhere(found);
  if (!isAnywhere && found.isMute)
    throw new UserError(`${NOTHING_TO_READ} Draw boxes over what you want gone.`);
  if (!isAnywhere)
    throw new UserError(
      [`No match for "${word.text}". Nothing was changed.`, found.blind, MAY_BE_MISSED]
        .filter(Boolean)
        .join(' '),
    );
  if (found.blind) ctx.note(found.blind);
  return found.boxes;
}

/* ---------- the editor ---------- */

class Editor {
  constructor(host, api) {
    this.host = host;
    this.api = api;
    this.searches = []; // { word, boxes, elsewhere }, everything that was found and is still marked
    this.running = P.pending();
    this.lookedAt = new Set(); // pages that had a box. See lookForUnseenText()
    this.unseen = new Set(); // those of them that have text that nobody can see
  }

  async open(file) {
    this.bytes = await P.open(file, this.api);
    this.doc = await P.view(this.bytes);
    this.status = el('p', { class: 'pdf-hint', 'aria-live': 'polite' });
    this.hiddenWords = el('ul', { class: 'pdf-rows' });
    this.unseenWarning = el('div', { 'aria-live': 'polite' });
    this.host.append(...this.searchBars());
    this.stage = await P.pageStage(this.host, this.doc, {
      label: (box, index) => `Black box ${index + 1}`,
      onchange: boxes => {
        for (const box of boxes) {
          box.cls = 'black';
          this.stage?.stage.nodeOf(box)?.classList.add('black');
        }
        this.changed();
      },
    });
    this.host.append(this.boxBar(), this.status, this.unseenWarning, this.hiddenWords);
    this.api.onOpts(() => this.warnAboutUnseenText());
    this.tell();
    this.tellAboutAttachments();
    return {
      data: () => this.data(),
      destroy: () => this.stage.destroy(),
    };
  }

  async data() {
    await this.running.all();
    const typed = this.query.value.trim();
    if (typed && typed !== this.lastSearch)
      throw new UserError(
        `You typed "${
          typed
        }", but it is not marked yet and would stay in the file. Press "Mark all", or empty the search field.`,
      );
    return {
      rects: this.stage.all().map(box => ({ page: box.page, ...P.box(box) })),
      words: this.activeSearches().map(({ word }) => word),
    };
  }

  /* ---------- controls ---------- */

  searchBars() {
    this.query = el('input', {
      type: 'text',
      class: 'pdf-find',
      placeholder: 'Find words',
      'aria-label': 'Words to find',
      dir: 'auto',
      onkeydown: event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        this.findButton.click();
      },
    });
    this.matchCase = el('input', { type: 'checkbox' });
    this.whole = el('input', { type: 'checkbox' });
    this.findButton = P.btn('Mark all', 'search', () => this.running.add(this.search()));
    this.afterSearch = el('p', { class: 'pdf-hint', hidden: true }, MAY_BE_MISSED);
    return [
      el('div', { class: 'pdf-bar' }, this.query, this.findButton),
      el(
        'div',
        { class: 'pdf-bar' },
        el('label', { class: 'ck' }, this.matchCase, 'Match capitals and accents'),
        el('label', { class: 'ck' }, this.whole, 'Whole words'),
      ),
      this.afterSearch,
    ];
  }

  boxBar() {
    const { stage } = this;
    return el(
      'div',
      { class: 'pdf-bar under' },
      P.btn('Add a box', 'plus', () => {
        stage.stage.add({ x: 0.3, y: 0.3, w: 0.3, h: 0.05, cls: 'black' });
        stage.stage.focus(stage.stage.sel);
      }),
      P.btn('Repeat on every page', 'copy', () => this.repeat(), { hidden: this.doc.numPages < 2 }),
      P.btn('Clear this page', 'trash-2', () => {
        stage.boxes[stage.page].length = 0;
        stage.refresh();
        this.changed();
      }),
    );
  }

  repeat() {
    const { boxes, page } = this.stage;
    if (!boxes[page].length) {
      DC.toast('Draw a box on this page first.');
      return;
    }
    for (const list of boxes)
      if (list !== boxes[page]) for (const box of boxes[page]) this.mark(list, box);
    this.changed();
  }

  /** Adds a box to a page, unless there is one in the same place. Returns the box of the page. */
  mark(list, { x, y, w, h }) {
    const isSame = box => Math.abs(box.x - x) + Math.abs(box.y - y) + Math.abs(box.w - w) < 0.002;
    const known = list.find(isSame);
    if (known) return known;
    const box = { x, y, w, h, cls: 'black' };
    list.push(box);
    return box;
  }

  /* ---------- searching ---------- */

  /** Resolves with '' or with the reason why nothing was marked. */
  async search() {
    this.findButton.disabled = true;
    this.lastSearch = this.query.value.trim();
    try {
      const word = searchFor(this.query.value, {
        matchCase: this.matchCase.checked,
        whole: this.whole.checked,
      });
      const found = await P.redaction.findWords(this.bytes, this.doc, [word], {});
      return this.api.alive() ? await this.show(word, found) : '';
    } catch (error) {
      const isExpected = error instanceof UserError;
      if (!isExpected) console.error(error);
      const problem = isExpected ? error.message : `The search failed: ${error.message}`;
      this.api.say(problem);
      return problem;
    } finally {
      this.findButton.disabled = false;
    }
  }

  async show(word, found) {
    const { api, stage } = this;
    const elsewhere = P.redaction.elsewhere(found);
    const quoted = `"${word.text}"`;
    if (!found.boxes.length && !elsewhere) {
      const reason = found.isMute
        ? `${NOTHING_TO_READ} Draw boxes over what you want gone.`
        : `No match for ${quoted}. ${found.blind || IN_PICTURES} ${MAY_BE_MISSED}`;
      api.say(reason, 'warn');
      return reason;
    }
    this.afterSearch.hidden = false;
    const boxes = found.boxes.map(box => this.mark(stage.boxes[box.page], box));
    this.searches = this.searches.filter(search => search.word.text !== word.text);
    this.searches.push({ word, boxes, elsewhere });
    const messages = [];
    if (elsewhere && boxes.length)
      messages.push(`${quoted} is also in: ${elsewhere}. It will be removed there as well.`);
    if (elsewhere && !boxes.length)
      messages.push(`${quoted} is not on a page, but in: ${elsewhere}. It will be removed there.`);
    if (found.blind) messages.push(found.blind);
    api.say(messages.length ? DC.bullets(messages) : '', 'warn');
    if (boxes.length) {
      DC.toast(`${DC.plural(found.count, 'place')} marked`);
      await stage.go(found.boxes[0].page);
    }
    this.changed();
    return '';
  }

  /** A search counts as long as one of its boxes is there. What is only in hidden places has a list of its own. */
  activeSearches() {
    const marked = new Set(this.stage.boxes.flat());
    return this.searches.filter(({ boxes }) => !boxes.length || boxes.some(box => marked.has(box)));
  }

  /* ---------- messages ---------- */

  changed() {
    this.api.changed();
    this.tell();
  }

  tell() {
    const { boxes } = this.stage || {};
    if (!boxes) return;
    const pages = boxes.flatMap((list, page) => (list.length ? [page] : []));
    const count = boxes.flat().length;
    const onlyHidden = this.searches.filter(search => !search.boxes.length);
    this.status.textContent = count
      ? `${count + (count === 1 ? ' box ' : ' boxes ') + P.pageText(pages, 'on page')}.`
      : onlyHidden.length
        ? ''
        : 'Drag over anything you want gone, or search for words above.';
    this.hiddenWords.replaceChildren(...onlyHidden.map(search => this.hiddenRow(search)));
    this.warnAboutUnseenText();
    this.lookForUnseenText();
  }

  /**
   * Looks at pages once they have a box, a few at a time, so that a search never waits long. A run needs the same
   * worker, and Stop ends it, so this goes on when the run is over.
   */
  async lookForUnseenText() {
    if (this.isLooking) return;
    this.isLooking = true;
    const { api } = this;
    for (let pages; api.alive() && (pages = this.notLookedAt()).length;) {
      if (api.busy()) {
        await new Promise(done => setTimeout(done, 200));
        continue;
      }
      try {
        for (const page of await P.redaction.unseenText(this.bytes, pages, {}))
          this.unseen.add(page);
      } catch (error) {
        if (error instanceof DC.Cancelled) continue;
        console.warn(error); // the run gives the reason
      }
      for (const page of pages) this.lookedAt.add(page);
      if (!this.unseenText) this.warnAboutUnseenText(); // the other pages follow at the end
    }
    this.isLooking = false;
    if (api.alive()) this.warnAboutUnseenText();
  }

  notLookedAt() {
    const isNew = (list, page) => list.length && !this.lookedAt.has(page);
    return this.stage.boxes
      .flatMap((list, page) => (isNew(list, page) ? [page] : []))
      .slice(0, AT_ONCE);
  }

  warnAboutUnseenText() {
    const { api, stage, unseen, unseenWarning } = this;
    const pages = api.opts.safest ? [] : [...unseen].filter(page => stage.boxes[page].length);
    const text = pages.length ? P.redactionNotes.unseenPlan(pages) : '';
    if (text === this.unseenText) return; // or a screen reader would read it again with every move of a box
    this.unseenText = text;
    const turnOn = () => {
      api.set('safest', true);
      this.changed();
      document.getElementById('o-safest')?.focus(); // the button is gone now
    };
    unseenWarning.replaceChildren(
      ...(text
        ? [
            el('div', { class: 'msg warn' }, text),
            el('div', { class: 'pdf-bar' }, P.btn(AS_PICTURES, 'image', turnOn)),
          ]
        : []),
    );
  }

  hiddenRow(search) {
    const quoted = `"${search.word.text}"`;
    const undo = () => {
      this.searches = this.searches.filter(other => other !== search);
      this.changed();
    };
    return el(
      'li',
      {},
      el(
        'span',
        { class: 'nm' },
        quoted,
        el('small', {}, `Will be removed from: ${search.elsewhere}`),
      ),
      P.btn('Keep', 'x', undo, { 'aria-label': `Keep ${quoted}` }),
    );
  }

  /** Files inside the PDF are removed, which has to be known before and not only afterwards. */
  async tellAboutAttachments() {
    let names;
    try {
      names = await P.engine('attachmentNames', { bytes: this.bytes });
    } catch (error) {
      console.warn(error); // the run gives the reason
      return;
    }
    if (!names.length || !this.api.alive()) return;
    this.host.append(el('p', { class: 'msg warn' }, P.redactionNotes.attachmentPlan(names)));
  }
}
