'use strict';
// Small parts of the editors.
const DC = window.DC;
const { el, icon } = DC;
const P = (DC.pdf ||= {});

P.btn = (label, ic, onclick, o = {}) =>
  el(
    'button',
    Object.assign({ type: 'button', class: 'btn alt sm', onclick }, o),
    ic && icon(ic),
    label,
  );

P.ghost = (label, ic, onclick, o = {}) =>
  el(
    'button',
    Object.assign(
      {
        type: 'button',
        class: 'ghost',
        title: label,
        'aria-label': label,
        onclick: e => {
          e.stopPropagation();
          onclick(e);
        },
      },
      o,
    ),
    icon(ic),
  );

P.debounce = (f, ms = 250) => {
  let t;
  const g = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => f(...a), ms);
  };
  g.stop = () => clearTimeout(t);
  return g;
};
