'use strict';
// A preview of the result beside the options.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

/** Result preview beside the options: draw(page) -> canvas. Shows the newest request only. canvas.say is shown under the picture. After an error no older picture stays, it would show a result that will not come. */
P.preview = (host, n, draw, note) => {
  let page = 0;
  let seq = 0;
  let cur = null;
  let dead = false;
  let total = n;
  const shell = el('div', { class: 'stage' }, el('p', { class: 'lead' }, 'Loading preview…'));
  const msg = el('div', { 'aria-live': 'polite' });
  const num = el('span', {});
  const prev = P.ghost('Previous page', 'chevron-left', () => {
    page--;
    now();
  });
  const next = P.ghost('Next page', 'chevron-right', () => {
    page++;
    now();
  });
  const bar = el('div', { class: 'pdf-bar' }, prev, num, next);
  host.append(bar, shell, msg, ...(note ? [el('p', { class: 'pdf-hint' }, note)] : []));
  const now = async () => {
    page = DC.clamp(page, 0, total - 1);
    bar.hidden = total < 2;
    num.textContent = `Page ${page + 1} of ${total}`;
    prev.disabled = !page;
    next.disabled = page === total - 1;
    const k = ++seq;
    try {
      const c = await draw(page);
      if (dead || k !== seq) return P.free(c);
      msg.replaceChildren(...(c.say ? [el('div', { class: 'msg warn' }, c.say)] : []));
      const fr = el('div', { class: 'st-frame' }, c);
      c.classList.add('st-pic');
      fr.style.aspectRatio = `${c.width} / ${c.height}`;
      fr.style.setProperty('--ar', c.width / c.height);
      shell.replaceChildren(fr);
      P.free(cur);
      cur = c;
    } catch (e) {
      if (dead || k !== seq || e instanceof DC.Cancelled) return;
      if (!(e instanceof UserError)) console.warn(e);
      shell.replaceChildren();
      P.free(cur);
      cur = null;
      msg.replaceChildren(
        el(
          'div',
          { class: 'msg warn' },
          e instanceof UserError ? e.message : `The preview could not be drawn: ${e.message}`,
        ),
      );
    }
  };
  const later = P.debounce(now);
  return {
    now,
    later,
    setTotal(t) {
      total = t;
    },
    get page() {
      return page;
    },
    destroy() {
      dead = true;
      later.stop();
      P.free(cur);
    },
  };
};
