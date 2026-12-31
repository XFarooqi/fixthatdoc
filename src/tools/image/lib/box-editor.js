'use strict';
// Pictures with boxes on them, for all tools where the user points at a part of a picture. Every picture has a list of
// boxes of its own, which stays when the page opens the editor anew because a file was added, moved or removed.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const BASE_DELAY = 70; // milliseconds without a change before the picture below the boxes is drawn anew

/**
 * options:
 *   stage                    options for DC.Stage
 *   init(picture)            the boxes that a picture starts with
 *   key()                    the options that those boxes depend on, as a text. When it changes, all start anew.
 *   shape(picture)           width / height that the boxes keep, or null
 *   base(picture, list)      a canvas to show instead of the picture, for example with these areas blurred
 *   isLive                   the base changes with the boxes
 *   paint(pen, picture, list)
 *   caption(list, picture)   the text below the picture
 *   onchange(list, picture)  the user has changed a box
 *   onpicture(list, picture) another picture is on show, or its boxes have started anew
 * A picture is what I.previewWithPixels() gives. Whenever an option of the tool changes, everything is drawn anew.
 */
I.BoxEditor = class {
  constructor(host, files, api, options) {
    Object.assign(this, { files, api, options });
    this.index = I.shownIndex(files, api);
    this.picture = null; // the one on show, null as long as there is none
    this.canvas = null; // what the user sees
    this.base = null; // the same without the paint
    this.problem = null; // the error that has kept the base from being drawn
    this.newestPicture = 0; // numbers of requests. An answer that comes after a newer request is not used.
    this.newestBase = 0;
    this.nextFrame = 0;
    this.isClosed = false;
    this.key = options.key?.();
    this.caption = I.caption();
    this.area = el('div');
    host.append(
      I.picker(files, api, index => this.show(index)),
      this.area,
      this.caption,
    );
    this.stage = new DC.Stage(this.area, {
      ...options.stage,
      onchange: list => this.takeOver(list),
    });
    this.drawBaseLater = I.debounce(() => this.drawBase(), BASE_DELAY);
    api.onOpts(() => this.followOptions());
    this.show(this.index);
  }

  destroy() {
    this.isClosed = true;
    this.drawBaseLater.stop();
    cancelAnimationFrame(this.nextFrame);
    this.stage.destroy();
  }

  /**
   * Resolves when the picture that the user has asked for is there. Wait for this in data() and before a button or a
   * field changes the boxes: they are meant for that picture and not for the one before.
   */
  ready() {
    return this.opening;
  }

  /* ---------- the boxes ---------- */

  /** The lists of all files that had a picture on show. */
  get lists() {
    const { opts } = this.api;
    const key = this.options.key?.() ?? '';
    if (opts.$boxes?.key !== key) opts.$boxes = { key, lists: new WeakMap() };
    return opts.$boxes.lists;
  }

  /** The boxes on the picture on show. */
  get list() {
    if (!this.picture) return [];
    const { lists } = this;
    const file = this.files[this.index];
    if (!lists.has(file)) lists.set(file, this.options.init?.(this.picture) || []);
    return lists.get(file);
  }

  set list(list) {
    this.lists.set(this.files[this.index], list);
    this.stage.setItems(list);
    this.redraw();
  }

  /** The boxes of all files that have some: [{ x, y, w, h, file: index }] */
  all() {
    const { files, lists } = this;
    return files.flatMap((file, i) => (lists.get(file) || []).map(item => ({ ...item, file: i })));
  }

  /** What an editor with boxes on several pictures gives to its tool. */
  async rects() {
    await this.ready();
    const rounded = fraction => Number(fraction.toFixed(6));
    return this.all().map(({ file, x, y, w, h }) => ({
      file,
      x: rounded(x),
      y: rounded(y),
      w: rounded(w),
      h: rounded(h),
    }));
  }

  /** The user has changed the boxes on the picture on show. */
  takeOver(list) {
    this.lists.set(this.files[this.index], list);
    this.redraw();
    this.options.onchange?.(list, this.picture);
    this.api.changed();
  }

  /** All pictures get the boxes they start with, because something changed that these depend on. */
  startAnew() {
    this.api.opts.$boxes = null;
    if (!this.picture) return;
    this.showBoxes();
    this.redraw();
  }

  /** Only the other pictures get the boxes they start with, because those follow from this one. */
  forgetOthers() {
    const { list } = this;
    this.api.opts.$boxes = null;
    this.lists.set(this.files[this.index], list);
  }

  showBoxes() {
    const { stage, options, picture, list } = this;
    stage.setAspect(options.shape?.(picture) ?? null);
    stage.setItems(list);
    options.onpicture?.(list, picture);
  }

  followOptions() {
    const key = this.options.key?.();
    if (key !== this.key) {
      this.key = key;
      this.startAnew();
    } else if (this.options.base) this.drawBaseLater();
    else this.paint();
  }

  /* ---------- the picture ---------- */

  show(index) {
    this.opening = this.open(index);
  }

  /** Until the picture is there, the old one stays on show and nobody can change its boxes by mistake. */
  async open(index) {
    const request = ++this.newestPicture;
    const isOutdated = () => this.isClosed || request !== this.newestPicture;
    const { area, stage } = this;
    area.inert = true;
    try {
      const picture = await I.previewWithPixels(this.files[index]);
      if (isOutdated()) return;
      this.newestBase++; // a base of the old picture may still be on its way
      const canvas = I.copyCanvas(picture.canvas);
      Object.assign(this, { index, picture, canvas, base: picture.canvas, problem: null });
      area.hidden = false;
      stage.sel = null;
      this.showBoxes();
      stage.setPicture(canvas, picture.width, picture.height);
      this.drawBase();
    } catch (error) {
      if (isOutdated()) return;
      Object.assign(this, { index, picture: null });
      area.hidden = true;
      stage.setItems([]);
      this.caption.textContent = I.sentenceFor(error);
    } finally {
      if (!isOutdated()) area.inert = false;
    }
  }

  /* ---------- drawing ---------- */

  /** After a change of the boxes. */
  redraw() {
    if (this.options.isLive) this.drawBase();
    else this.paint();
  }

  /** Draws anew what lies below the boxes, and then the rest. */
  async drawBase() {
    const { options, picture } = this;
    if (!options.base || !picture) {
      this.paint();
      return;
    }
    const request = ++this.newestBase;
    const isOutdated = () => this.isClosed || request !== this.newestBase;
    try {
      const base = await options.base(picture, this.list);
      if (isOutdated()) return;
      Object.assign(this, { base, problem: null });
    } catch (error) {
      if (isOutdated() || error instanceof DC.Cancelled) return;
      Object.assign(this, { base: picture.canvas, problem: error });
    }
    this.paint();
  }

  /** Puts the base, the paint and the caption on the screen, once before the next frame. */
  paint() {
    cancelAnimationFrame(this.nextFrame);
    this.nextFrame = requestAnimationFrame(() => {
      if (!this.isClosed && this.picture) this.paintNow();
    });
  }

  paintNow() {
    const { options, picture, canvas, base, caption, list } = this;
    const pen = canvas.getContext('2d');
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(base, 0, 0, canvas.width, canvas.height);
    pen.save();
    try {
      options.paint?.(pen, picture, list);
      if (this.problem) throw this.problem;
      if (options.caption) caption.textContent = options.caption(list, picture);
    } catch (error) {
      caption.textContent = I.sentenceFor(error);
    } finally {
      pen.restore();
    }
  }
};
