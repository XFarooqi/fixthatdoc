'use strict';
// Small parts that the editors of the picture tools are made of.
const DC = window.DC;
const { el, icon } = DC;
const I = (DC.img ||= {});

I.button = (label, iconName, onclick) =>
  el('button', { type: 'button', class: 'btn alt sm', onclick }, iconName && icon(iconName), label);

/** The line of text below a picture. A screen reader says it when it changes. */
I.caption = text => el('p', { class: 'im-cap', 'aria-live': 'polite' }, text);

/** What to show when there is no preview. */
I.sentenceFor = error =>
  error instanceof DC.UserError ? error.message : 'No preview: ' + error.message;

I.dimensions = (width, height) => Math.round(width) + ' x ' + Math.round(height) + ' pixels';

/** Calls `work` when nobody has asked for it again for some milliseconds. stop() forgets a call that is waiting. */
I.debounce = (work, milliseconds) => {
  let timer;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(work, milliseconds);
  };
  later.stop = () => clearTimeout(timer);
  return later;
};

/** Runs `work` one after the other. Of all calls that come meanwhile, only one more run is left, with the newest values. */
I.oneAtATime = work => {
  let isBusy = false;
  let isOutdated = false;
  return async () => {
    isOutdated = true;
    if (isBusy) return;
    isBusy = true;
    while (isOutdated) {
      isOutdated = false;
      await Promise.resolve(work()).catch(error => console.warn(error));
    }
    isBusy = false;
  };
};

/** A canvas in a frame that keeps its shape in every window. label: what a screen reader calls the picture. */
I.framed = (canvas, label) => {
  const frame = el('div', { class: 'st-frame' }, canvas);
  frame.style.aspectRatio = canvas.width + ' / ' + canvas.height;
  frame.style.setProperty('--ar', canvas.width / canvas.height);
  canvas.classList.add('st-pic');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  return frame;
};

/* ---------- several pictures, one of them on show ---------- */

/** Which picture is on show. The page opens an editor anew when the list of files changes. */
I.shownIndex = (files, api) => Math.max(0, files.indexOf(api.opts.$shown));

const arrow = (label, iconName, onclick) =>
  el(
    'button',
    { type: 'button', class: 'ghost', 'aria-label': label, title: label, onclick },
    icon(iconName),
  );

/** Previous and next buttons when there are several pictures. show(index) is called for the chosen one. */
I.picker = (files, api, show) => {
  let index = I.shownIndex(files, api);
  const position = el('span');
  const name = el('span', { class: 'nm', 'aria-live': 'polite' });
  const previous = arrow('Previous picture', 'chevron-left', () => choose(index - 1));
  const next = arrow('Next picture', 'chevron-right', () => choose(index + 1));
  const write = () => {
    position.textContent = 'Picture ' + (index + 1) + ' of ' + files.length;
    name.textContent = files[index].name;
    previous.disabled = index === 0;
    next.disabled = index === files.length - 1;
  };
  const choose = chosen => {
    index = chosen;
    api.opts.$shown = files[index];
    write();
    show(index);
  };
  write();
  return el('div', { class: 'im-bar', hidden: files.length < 2 }, previous, position, next, name);
};
