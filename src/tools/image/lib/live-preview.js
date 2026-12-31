'use strict';
// A preview of the result without any controls. It is drawn anew whenever an option changes.
const DC = window.DC;
const { el } = DC;
const I = (DC.img ||= {});

const USUAL_DELAY = 90; // milliseconds without a change before it is drawn

/**
 * Shows what draw(file) returns: { canvas, text }. Only its newest result is shown. The page does not have to wait for
 * it: the tool can start before the first preview is ready.
 */
I.livePreview = (host, files, api, draw, { delay = USUAL_DELAY } = {}) => {
  let index = I.shownIndex(files, api);
  let newest = 0;
  let isClosed = false;
  const stage = el('div', { class: 'stage', hidden: true });
  const caption = I.caption('Loading preview…');

  const update = async () => {
    const request = ++newest;
    const isOutdated = () => isClosed || request !== newest;
    const file = files[index];
    try {
      const { canvas, text } = await draw(file);
      if (isOutdated()) return;
      stage.replaceChildren(I.framed(canvas, 'Preview of ' + file.name));
      stage.hidden = false;
      caption.textContent = text;
    } catch (error) {
      if (isOutdated() || error instanceof DC.Cancelled) return;
      if (!(error instanceof DC.UserError)) console.warn(error);
      caption.textContent = I.sentenceFor(error);
      stage.hidden = true;
    }
  };
  const show = chosen => {
    index = chosen;
    update();
  };

  host.append(I.picker(files, api, show), stage, caption);
  const later = I.debounce(update, delay);
  api.onOpts(later);
  update();
  return {
    destroy() {
      isClosed = true;
      later.stop();
    },
  };
};
