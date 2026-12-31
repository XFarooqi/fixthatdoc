'use strict';
// One large page at a time, with boxes on it.
const DC = window.DC;
const { el } = DC;
const P = (DC.pdf ||= {});

/** opts: Stage options plus { onpage(i) }. Boxes live in .boxes[page]; .all() lists them with their page number. */
P.pageStage = async (host, doc, opts = {}) => {
  const n = doc.numPages;
  const boxes = Array.from({ length: n }, () => []);
  const num = el('input', {
    type: 'number',
    min: '1',
    max: String(n),
    value: '1',
    'aria-label': 'Page number',
    onchange: () => turnTo((Math.round(+num.value) || 1) - 1),
  });
  const prev = P.ghost('Previous page', 'chevron-left', () => turnTo(asked - 1));
  const next = P.ghost('Next page', 'chevron-right', () => turnTo(asked + 1));
  const nav = el('div', { class: 'pdf-bar' }, prev, num, el('span', {}, `of ${n}`), next);
  const frame = el('div');
  let seq = 0;
  let asked = 0; // the page that was asked for last. S.page is the page that is shown
  let turning = null;
  let pic = null;
  if (n > 1) host.append(nav);
  host.append(frame);
  const S = { page: 0, boxes, nav, doc };
  const change = opts.onchange;
  const stage = (S.stage = new DC.Stage(
    frame,
    Object.assign({}, opts, {
      onchange: l => {
        boxes[S.page] = l;
        if (change) change(l);
      },
    }),
  ));
  const go = i => {
    asked = DC.clamp(i, 0, n - 1);
    num.value = String(asked + 1);
    return (turning = show(asked));
  };
  const turnTo = i =>
    go(i).catch(error => DC.toast(P.reason(error, 'This page could not be shown')));
  const picture = i =>
    P.canvas(doc, i, {
      maxSide: Math.min(
        2000,
        Math.max(1100, Math.round(host.clientWidth * (devicePixelRatio || 1) * 1.3)),
      ),
    });
  async function show(i) {
    const k = ++seq;
    let c;
    try {
      c = await picture(i);
    } catch (error) {
      if (k !== seq) return;
      asked = S.page; // the number has to belong to the page that is still shown
      num.value = String(asked + 1);
      throw error;
    }
    if (k !== seq) return P.free(c);
    S.page = i;
    stage.sel = null;
    stage.setItems(boxes[i]);
    stage.setPicture(c, c.width, c.height);
    P.free(pic);
    pic = c;
    prev.disabled = i === 0;
    next.disabled = i === n - 1;
    if (opts.onpage) await opts.onpage(i);
  }
  Object.assign(S, {
    go,
    /** Resolves when no page is being turned any more, so that nothing is put on the page before. */
    async turned() {
      while (asked !== S.page) await turning.catch(() => {});
    },
    refresh: () => stage.setItems(boxes[S.page]),
    all: () => boxes.flatMap((l, page) => l.map(b => Object.assign({}, b, { page }))),
    destroy() {
      seq++;
      asked = S.page;
      stage.destroy();
      P.free(pic);
      P.close(doc);
    },
  });
  Object.defineProperty(S, 'picture', { get: () => pic, enumerable: true }); // Object.assign would copy today's value instead of the getter
  await go(0);
  return S;
};
