'use strict';
// PDF details: title, author and so on.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

const PROPS = [
  ['title', 'Title'],
  ['author', 'Author'],
  ['subject', 'Subject'],
  ['keywords', 'Keywords'],
  ['creator', 'Made with (program)'],
  ['producer', 'PDF producer'],
];

const dateText = s => {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?/.exec(s || '');
  if (!m) return s || '';
  const [year, month, day] = m.slice(1, 4).map(Number);
  return DC.dateText(year, month, day, m[4] && `${m[4]}:${m[5] || '00'}`) || s;
};

/** What the file says about itself and cannot be changed here. */
const factsOf = ({ meta: m, pages }) =>
  [
    DC.plural(pages.length, 'page'),
    m.created && `Created on ${dateText(m.created)}`,
    m.modified && `Last changed on ${dateText(m.modified)}`,
    m.other.length && `Other details: ${m.other.join(', ')}`,
    m.files && DC.plural(m.files, 'attached file'),
  ]
    .filter(Boolean)
    .map(fact => el('li', {}, fact));

P.tool({
  id: 'pdf-metadata',
  name: 'PDF properties',
  icon: 'tags',
  desc: 'See, change or remove title, author and other details',
  keywords: 'metadata properties author title info privacy strip',
  accept: ['pdf'],
  max: 1,
  action: 'Update properties',
  options: [
    {
      id: 'mode',
      type: 'seg',
      label: 'What to do',
      def: 'edit',
      choices: [
        ['edit', 'Change details'],
        ['clear', 'Remove all details'],
      ],
    },
  ],
  async view(host, files, api) {
    const i = await P.info(await P.open(files[0], api));
    const m = i.meta;
    const inputs = {};
    const list = el(
      'div',
      { class: 'pdf-list' },
      PROPS.map(([k, name]) =>
        el(
          'div',
          { class: 'f' },
          el('label', { class: 'lb', for: `pm-${k}` }, name),
          (inputs[k] = el('input', {
            type: 'text',
            id: `pm-${k}`,
            value: m[k],
            dir: 'auto',
            autocomplete: 'off',
            oninput: () => api.changed(),
          })),
        ),
      ),
    );
    const gone = el(
      'p',
      { class: 'pdf-hint' },
      'The title, author, dates and all other details will be removed, also inside pictures.',
    );
    host.append(list, gone, el('ul', { class: 'pdf-hint pdf-facts' }, factsOf(i)));
    const mode = () => {
      const c = api.opts.mode === 'clear';
      list.hidden = c;
      gone.hidden = !c;
    };
    api.onOpts(mode);
    mode();
    return {
      data: () =>
        api.opts.mode === 'clear'
          ? {}
          : Object.fromEntries(
              PROPS.filter(([k]) => inputs[k].value !== m[k]).map(([k]) => [k, inputs[k].value]),
            ),
    };
  },
  async run([f], o, ctx) {
    const bytes = await P.openToChange(f, ctx);
    const clear = o.mode === 'clear';
    const set = clear
      ? {}
      : Object.fromEntries(
          PROPS.filter(([k]) => typeof o[k] === 'string').map(([k]) => [k, o[k].trim()]),
        );
    if (!clear && !Object.keys(set).length) throw new UserError('Nothing was changed yet.');
    const r = await P.engine(
      'edit',
      { bytes, steps: [{ op: 'meta', set, clear }] },
      null,
      P.job(ctx, [bytes]),
    );
    const i = await P.info(r.bytes, ctx);
    if (clear) {
      if (PROPS.some(([k]) => i.meta[k]) || i.meta.created || i.meta.modified || i.meta.xmp)
        throw new Error('some details could not be removed');
      if (i.signedNames) ctx.note('Comments on the pages still show who wrote them.');
      if (i.meta.files)
        ctx.note(
          `The ${DC.plural(i.meta.files, 'attached file')} inside the PDF ${
            i.meta.files === 1 ? 'was' : 'were'
          } not changed.`,
        );
    } else
      for (const [k, v] of Object.entries(set))
        if (i.meta[k] !== v) throw new Error(`"${k}" was not stored correctly`);
    return [
      P.out(
        f.stem + (clear ? '-clean' : '-details'),
        r.bytes,
        clear ? 'All details removed' : `${DC.plural(Object.keys(set).length, 'detail')} changed`,
      ),
    ];
  },
});
