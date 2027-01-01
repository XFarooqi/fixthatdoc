'use strict';
// Merge PDF.
const DC = window.DC;
const { el, UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'merge-pdf',
  name: 'Merge PDF',
  icon: 'combine',
  desc: 'Join several PDFs and pictures into one',
  keywords: 'combine join append bind together',
  accept: ['pdf', 'image'],
  min: 1,
  order: true,
  action: 'Merge',
  options: [
    {
      id: 'marks',
      type: 'check',
      label: 'Add a bookmark for each file',
      def: true,
      help: 'Bookmarks inside the files are always kept.',
    },
    {
      id: 'even',
      type: 'check',
      label: 'Start every file on a right-hand page',
      def: false,
      help: 'Adds a blank page after files with an odd number of pages, for double-sided printing.',
    },
  ],
  async view(host, files, api) {
    const keep = api.opts.$ranges || (api.opts.$ranges = new Map());
    const list = el('ul', { class: 'pdf-rows' });
    if (files.length < 2)
      host.append(el('p', { class: 'pdf-hint' }, 'Add the other files, then put them in order.'));
    host.append(
      list,
      el('p', { class: 'pdf-hint' }, `Leave "Pages" empty to use the whole file. ${DC.PAGES_HELP}`),
    );
    for (const f of files) {
      const info = el('small', {}, f.kind === 'pdf' ? 'Reading…' : 'Picture, becomes one page');
      const row = el('li', {}, el('span', { class: 'nm' }, el('b', {}, f.name), info));
      list.append(row);
      if (f.kind !== 'pdf') continue;
      row.append(
        el('input', {
          type: 'text',
          placeholder: 'All pages',
          value: keep.get(f.id) || '',
          'aria-label': `Pages of ${f.name}`,
          oninput: e => {
            keep.set(f.id, e.target.value);
            api.changed();
          },
        }),
      );
      const read = async ask => {
        try {
          const b = await P.open(f, ask ? api : {});
          const i = await P.info(b);
          info.textContent = DC.plural(i.pages.length, 'page');
        } catch (e) {
          info.replaceChildren(
            f.locked === false || !/locked/.test(e.message) ? e.message : 'Locked. ',
            /locked/.test(e.message) ? P.btn('Enter password', 'lock-open', () => read(true)) : '',
          );
        }
      };
      read(false);
    }
    return { data: () => ({ ranges: files.map(f => keep.get(f.id) || '') }) };
  },
  async run(files, o, ctx) {
    if (files.length < 2 && !(o.ranges && o.ranges[0]))
      throw new UserError('Add at least two files to merge.');
    const src = [];
    const plan = [];
    for (let i = 0; i < files.length; i++) {
      ctx.progress((i / files.length) * 0.6, `Reading ${files[i].name}`);
      const bytes = await P.asPdf(files[i], ctx);
      const info = await P.info(bytes, ctx);
      let list;
      try {
        list = P.pages((o.ranges || [])[i], info.pages.length);
      } catch (e) {
        throw e instanceof UserError ? new UserError(`"${files[i].name}": ${e.message}`) : e;
      }
      if (o.even && plan.length % 2) {
        const p = src.length ? src[src.length - 1].last : info.pages[0];
        plan.push({ blank: [p.w, p.h] });
      }
      list.forEach(page => plan.push({ src: i, page }));
      src.push({ bytes, name: files[i].stem, last: info.pages[list[list.length - 1]] });
      await ctx.tick();
    }
    ctx.progress(0.7, `Joining ${DC.plural(plan.length, 'page')}`);
    const r = await P.engine(
      'build',
      {
        files: src.map(s => ({ bytes: s.bytes, name: s.name })),
        plan,
        opts: { bookmarksPerFile: !!o.marks },
      },
      null,
      P.job(
        ctx,
        src.map(s => s.bytes),
      ),
    );
    P.report(ctx, r.report);
    return [P.out(`${files[0].stem}-merged`, r.bytes, DC.plural(plan.length, 'page'))];
  },
});
