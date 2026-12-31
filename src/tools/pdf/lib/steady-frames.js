'use strict';
// pdf.js draws in animation frames, which a hidden tab does not get. An export would stall when the user looks elsewhere.
// Only while an export is drawing (P.canvas with a signal) are the two functions replaced. They pass straight through unless
// the tab is hidden, and the browser's own functions are put back as soon as the last picture is done.
const DC = window.DC;
const P = (DC.pdf ||= {});

P.steady = { n: 0, due: new Map(), late: new Map(), id: 0 };

P.steady.hold = () => {
  if (P.steady.n++) return;
  const raf = window.requestAnimationFrame;
  const caf = window.cancelAnimationFrame;
  const { due, late } = P.steady;
  const soon = (k, cb) =>
    late.set(
      k,
      setTimeout(() => {
        late.delete(k);
        cb(performance.now());
      }),
    );
  const mine = cb => {
    if (document.hidden) {
      const k = --P.steady.id;
      soon(k, cb);
      return k;
    }
    const k = raf.call(window, t => {
      due.delete(k);
      cb(t);
    });
    due.set(k, cb);
    return k;
  };
  const stop = k => {
    due.delete(k);
    if (late.has(k)) {
      clearTimeout(late.get(k));
      late.delete(k);
    } else caf.call(window, k);
  };
  const hide = () => {
    if (document.hidden)
      for (const [k, cb] of [...due]) {
        caf.call(window, k);
        due.delete(k);
        soon(k, cb);
      }
  };
  window.requestAnimationFrame = mine;
  window.cancelAnimationFrame = stop;
  document.addEventListener('visibilitychange', hide);
  P.steady.end = () => {
    document.removeEventListener('visibilitychange', hide);
    if (window.requestAnimationFrame === mine) window.requestAnimationFrame = raf;
    if (window.cancelAnimationFrame === stop) window.cancelAnimationFrame = caf;
  };
};

P.steady.release = () => {
  if (!--P.steady.n) P.steady.end();
};
