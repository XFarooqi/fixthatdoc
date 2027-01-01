'use strict';
// One open tool: its files, its options, an optional editor (the tool's "view"), the run and the results.
const DC = window.DC;
const { el, icon } = DC;

const MAX_NAMED = 10; // files that are named in a message when many cannot be added

// What browsers and engines say when there is no memory left. "Memory access out of bounds" is not one
// of these: that is an engine which stumbled over a damaged file.
const OUT_OF_MEMORY =
  /out of memory|enlarge memory|allocat|bad_alloc|\bOOM\b|invalid (typed array|array buffer|array|string) length|length too large/i;

/** The sentence to show for an error. */
function explain(error) {
  if (error instanceof DC.UserError) return error.message;
  if (OUT_OF_MEMORY.test(error.message))
    return 'Your device ran out of memory for this file. Close other tabs, or split the file into smaller parts first.';
  return (
    'This file could not be processed. It may be damaged, or hold something that this tool does not know. ' +
    'Technical reason: ' +
    error.message
  );
}

/** What a promise resolves with, or DC.Cancelled as soon as the user presses Stop. */
const unlessStopped = (signal, promise) =>
  new Promise((resolve, reject) => {
    const stop = () => reject(new DC.Cancelled());
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop);
    Promise.resolve(promise).then(resolve, reject);
  });

const smallButton = (label, onclick, iconName) =>
  el('button', { type: 'button', class: 'btn alt sm', onclick }, iconName && icon(iconName), label);

DC.ToolPage = class {
  /** open(tool, files) opens another tool with these files. */
  constructor(tool, { open }) {
    this.tool = tool;
    this.files = [];
    this.options = DC.defaults(tool);
    this.view = null;
    this.opening = null; // a promise while there is an editor: true when it opened, false when not
    this.drawing = 0; // counts redraws, so that an editor that loads slowly can tell it is outdated
    this.optionListeners = [];
    this.job = null; // the context of the running job
    this.touched = false; // the user has clicked or typed in the editor
    this.edited = false; // and changed something that is in no result yet
    this.typed = false; // there is a text, typed or pasted instead of a file, that is in no result yet
    this.closed = false;
    this.adding = Promise.resolve();

    this.picker = el('input', {
      type: 'file',
      multiple: tool.max > 1,
      accept: DC.acceptAttr(tool.accept || []),
      hidden: true,
      'aria-label': 'Choose files',
      onchange: () => {
        this.add([...this.picker.files]);
        this.picker.value = ''; // so that the same file can be chosen again
      },
    });
    this.messages = el('div', { class: 'messages', 'aria-live': 'polite' });
    this.progress = el('div', { class: 'prog' });
    this.body = el('div');
    this.lead = el('p', { class: 'lead' });
    this.results = new DC.Results({ tool, onnext: open, onerror: error => this.fail(error) });
    this.root = el(
      'div',
      {},
      el('a', { class: 'back', href: '#/' }, icon('arrow-left'), 'All tools'),
      el('h1', {}, tool.name),
      this.lead,
      this.picker,
      this.messages,
      this.body,
      this.results.root,
    );
    this.draw();
  }

  get busy() {
    return this.job !== null;
  }

  /** True when the user did something here that is in no saved file yet. */
  get unsaved() {
    return this.edited || this.typed || this.results.unsaved;
  }

  /** True while closing the window would lose something. */
  get atRisk() {
    return this.busy || this.unsaved;
  }

  /** True when there is something to come back to. */
  get inUse() {
    const { tool, options } = this;
    return this.files.length > 0 || tool.options.some(({ id, def }) => id && options[id] !== def);
  }

  stop() {
    this.job?.cancel();
  }

  /** During a run nothing may change. Says so and returns true. */
  refuse() {
    if (this.busy) DC.toast('Wait until this is finished, or press Stop first.');
    return this.busy;
  }

  close() {
    this.stop();
    this.closed = true;
    this.closeView();
    this.results.clear();
  }

  /* ---------- messages ---------- */

  /** Shows a message above the files, or removes it. tone: 'bad', 'warn' or 'ok'. */
  say(content, tone = 'bad') {
    this.messages.replaceChildren(
      ...(content ? [el('div', { class: 'msg ' + tone }, content)] : []),
    );
  }

  fail(error) {
    if (error instanceof DC.Cancelled) this.say('Stopped. Your files are unchanged.', 'warn');
    else {
      if (!(error instanceof DC.UserError)) console.error(error);
      this.say(explain(error));
    }
    this.messages.scrollIntoView({ block: 'nearest' }); // the button may be far below
  }

  /* ---------- files ---------- */

  add(files) {
    if (this.refuse()) return;
    this.adding = this.adding.then(() => this.checkAndAdd(files)).catch(error => this.fail(error)); // the next files can still be added
  }

  /** Everything that cannot be used is named in one message. The rest is added. */
  async checkAndAdd(files) {
    const { usable, problems } = await this.check(files);
    if (this.closed) return;
    const { list, limit } = await this.withNew(usable);
    const more = problems.length - MAX_NAMED;
    if (more > 0)
      problems.splice(MAX_NAMED, more, DC.plural(more, 'more file') + ' could not be added.');
    if (limit) problems.unshift(limit);
    this.say(problems.length ? DC.bullets(problems) : '');
    if (list === this.files) return;
    this.files = list;
    this.changed();
  }

  async check(files) {
    const problems = [];
    const usable = [];
    for (const file of files) {
      let source;
      try {
        source = file instanceof DC.Src ? file : await DC.Src.from(file);
      } catch {
        problems.push('"' + file.name + '" could not be read.');
        continue;
      }
      const problem = DC.fileProblem(source, this.tool);
      if (problem) problems.push(problem);
      else usable.push(source);
    }
    if (this.tool.sortNames) usable.sort(DC.byName);
    return { usable, problems };
  }

  /** The files after adding these, and a sentence when not all fit. It is the same list when nothing is added. */
  async withNew(usable) {
    const { files } = this;
    const { max } = this.tool;
    if (!usable.length) return { list: files };
    if (max === 1) {
      const [{ name }] = usable;
      if (!(await this.mayReplace())) return { list: files };
      return {
        list: [usable[0]],
        limit:
          usable.length > 1 &&
          'This tool takes one file at a time, so only "' + name + '" was added.',
      };
    }
    const room = max - files.length;
    return {
      list: room > 0 ? [...files, ...usable.slice(0, room)] : files,
      limit:
        usable.length > room &&
        'This tool takes up to ' + DC.plural(max, 'file') + '. The rest were not added.',
    };
  }

  /** A new file takes the place of the old one, and what was done in the editor goes with it. */
  async mayReplace() {
    if (!this.files.length || !this.edited) return true;
    if (!this.root.isConnected) return false; // the user has gone to another page, where nobody can ask
    const question =
      'Your changes to "' + this.files[0].name + '" are not saved. They will be lost.';
    const answer = await DC.dialog('Replace the file?', el('p', {}, question), [
      ['Replace', 'yes'],
      ['Keep the old one', '', true],
    ]);
    if (answer !== 'yes') return false;
    this.edited = false;
    return true;
  }

  /** The list of files is different now. */
  changed() {
    if (!this.files.length) this.edited = false;
    this.results.markOutdated();
    this.draw();
  }

  move(from, to) {
    const files = [...this.files];
    files.splice(to, 0, ...files.splice(from, 1));
    this.files = files;
    this.changed();
    this.list.focusButton(to, to < from ? 'up' : 'down');
  }

  remove(index) {
    this.files = this.files.filter((_, i) => i !== index);
    this.changed();
    if (this.files.length) this.list.focusButton(index, 'remove');
    else this.body.querySelector('button')?.focus();
  }

  /* ---------- drawing ---------- */

  draw() {
    this.closeView();
    this.optionListeners = [];
    this.touched = false;
    this.drawing++;
    const { files, tool } = this;
    const empty = !files.length && tool.min > 0;
    // Who has added a file knows what the tool is for. What matters during the work is in `tip`.
    this.lead.textContent = files.length ? tool.tip || '' : tool.long || tool.desc;
    this.lead.hidden = !this.lead.textContent;
    this.body.replaceChildren(empty ? this.dropZone() : this.workArea());
    this.opening = !empty && tool.view && files.length >= tool.min ? this.openView() : null;
  }

  dropZone() {
    const several = this.tool.max > 1;
    return el(
      'div',
      { class: 'drop' },
      el(
        'button',
        { type: 'button', class: 'btn', onclick: () => this.picker.click() },
        icon('plus'),
        several ? 'Choose files' : 'Choose a file',
      ),
      el('p', {}, 'or drop ' + (several ? 'them' : 'it') + ' here, or paste'),
      el('p', {}, 'Accepts ' + DC.kindNames(this.tool.accept)),
    );
  }

  workArea() {
    const { tool } = this;
    const text = tool.options.find(({ paste }) => paste);
    this.form = DC.form(
      tool,
      this.options,
      id => {
        if (id === text?.id) this.typed = this.options[id].trim() !== '';
        this.results.markOutdated();
        for (const listener of this.optionListeners) listener(id);
      },
      this.files,
    );
    this.viewHost = el('div');
    this.watch(this.viewHost);
    this.left = el('div', { class: 'panel' }, this.fileArea(), this.viewHost);
    this.start = el(
      'button',
      { type: 'button', class: 'btn wide', onclick: () => this.run() },
      tool.action || tool.name,
    );
    this.lock(); // files that were still being checked can redraw all this during a run
    const go = el('div', { class: 'go' }, this.start, this.progress);
    const end = el('div', { class: 'end' });
    // The button covers options that do not fit. As long as the end is out of sight there are more.
    if (this.form.hasChildNodes())
      new IntersectionObserver(changes =>
        go.classList.toggle('more', !changes.at(-1).isIntersecting),
      ).observe(end);
    return el(
      'div',
      { class: 'work' },
      this.left,
      el('div', { class: 'panel side' }, this.form, go, end),
    );
  }

  /** Clicks and keys in here are work of the user, who must not lose it. */
  watch(node) {
    for (const type of ['pointerdown', 'keydown'])
      node.addEventListener(type, () => (this.touched = true), { capture: true });
    return node;
  }

  /** The files. For a tool that can do without, there is a place to paste a text as long as there are none. */
  fileArea() {
    const { files, tool } = this;
    if (!files.length) return [this.dropZone(), this.form.paste];
    this.list = DC.fileList({
      files,
      roles: tool.roles,
      sortable: tool.order,
      move: (from, to) => this.move(from, to),
      remove: index => this.remove(index),
      button: files.length === 1 && this.pickButton(),
    });
    return [this.list, files.length > 1 && this.listButtons()];
  }

  pickButton() {
    const isOnlyOne = this.tool.max === 1;
    const [label, rest] = isOnlyOne ? ['Change', ' file'] : ['Add', ' files'];
    return smallButton(
      [label, el('span', { class: 'rest' }, rest)], // a phone has room for the name or for the long label
      () => this.picker.click(),
      isOnlyOne ? 'refresh-cw' : 'plus',
    );
  }

  /** What can be done with a list of several files. */
  listButtons() {
    const { tool, files } = this;
    return el(
      'div',
      { class: 'bar' },
      files.length < tool.max && this.pickButton(),
      tool.order &&
        smallButton('Sort by name', () => {
          this.files = [...files].sort(DC.byName);
          this.changed();
        }),
      smallButton('Remove all', () => {
        this.files = [];
        this.changed();
        this.body.querySelector('button')?.focus();
      }),
    );
  }

  /* ---------- the tool's own editor ---------- */

  /** Opens the editor. Resolves with false when that was not possible. */
  async openView() {
    const drawing = this.drawing;
    const current = () => !this.closed && drawing === this.drawing;
    const box = el('div');
    this.viewHost.replaceChildren(el('p', { class: 'lead' }, 'Loading preview…'));
    try {
      const view = await this.tool.view(box, this.files, {
        opts: this.options,
        set: (id, value) => this.form.set(id, value),
        slot: file => this.watch(this.list.slotOf(file)),
        onOpts: listener => this.optionListeners.push(listener),
        changed: () => this.editorChanged(),
        say: (content, tone) => this.say(content, tone),
        askPassword: (name, wasWrong) => (current() ? this.askPassword(name, wasWrong) : null),
        alive: current,
        busy: () => this.busy,
      });
      if (!current()) {
        view?.destroy?.();
        return false;
      }
      this.view = view;
      this.viewHost.replaceChildren(box);
      view?.shown?.();
      return true;
    } catch (error) {
      if (!current()) return false;
      const again = { type: 'button', class: 'btn alt sm', onclick: () => this.draw() };
      this.viewHost.replaceChildren(el('button', again, 'Try the preview again'));
      if (!(error instanceof DC.Cancelled)) this.fail(error);
      return false;
    }
  }

  /** Some editors also report what they set up themselves. That is no work of the user. */
  editorChanged() {
    this.results.markOutdated();
    if (this.touched) this.edited = true;
  }

  closeView() {
    const { view } = this;
    this.view = null;
    try {
      view?.destroy?.();
    } catch (error) {
      console.warn(error);
    }
  }

  /* ---------- running ---------- */

  async run() {
    if (this.busy) return;
    // From here on nothing can be changed, and Stop and leaving the page end the run.
    const job = DC.makeCtx({
      progress: this.showProgress(),
      askPassword: (name, wasWrong) => this.askPassword(name, wasWrong),
    });
    this.job = job;
    this.lock();
    this.say('');
    try {
      await unlessStopped(job.signal, this.adding); // files that were still being checked
      const results = await this.work(job);
      this.edited = false;
      if (!this.files.length) this.typed = false; // with files the text was not used
      if (!this.closed) await this.results.show(results, job, this.files);
    } catch (error) {
      if (!this.closed) this.fail(error);
    } finally {
      this.job = null;
      this.lock();
      this.hideProgress();
    }
  }

  async work(job) {
    const { tool } = this;
    DC.checkOptions(tool, this.options, this.files);
    const opened = await unlessStopped(job.signal, this.opening); // the editor may still be loading
    if (opened === false && this.edited)
      throw new DC.UserError(
        'The preview could not be opened, so your changes in it would be missing. Try the preview again first.',
      );
    // An editor can take a moment too, for example until a search in it has ended.
    const fromView = await unlessStopped(job.signal, this.view?.data?.());
    const results = await DC.run(tool.id, this.files, { ...this.options, ...fromView }, job);
    if (job.signal.aborted) throw new DC.Cancelled();
    return results;
  }

  /** Nothing may change during a run: the results must belong to what is on the screen. */
  lock() {
    this.left.inert = this.busy;
    this.form.inert = this.busy;
    this.start.disabled = this.busy;
  }

  /** Asks only while this page is shown. Anywhere else nobody would know what the question is about. */
  askPassword(name, wasWrong) {
    return this.root.isConnected ? DC.askPassword(name, wasWrong) : null;
  }

  /** Shows the progress bar and Stop, and returns the function that moves the bar. */
  showProgress() {
    const status = el('p', { class: 'lead', id: 'status' }, 'Working…');
    const bar = el('progress', { max: '1', 'aria-labelledby': status.id });
    const stop = el(
      'button',
      {
        type: 'button',
        class: 'btn alt sm',
        'aria-describedby': status.id,
        onclick: () => {
          this.stop();
          status.textContent = 'Stopping…';
        },
      },
      'Stop',
    );
    this.progress.replaceChildren(bar, status, stop);
    stop.focus({ preventScroll: true });
    return (fraction, text) => {
      if (fraction != null) bar.value = fraction;
      if (text && !this.job?.signal.aborted) status.textContent = text;
    };
  }

  hideProgress() {
    const hadFocus = this.progress.contains(document.activeElement);
    this.progress.replaceChildren();
    if (hadFocus) this.start.focus({ preventScroll: true });
  }
};
