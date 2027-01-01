'use strict';
// Repair PDF.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'repair-pdf',
  name: 'Repair PDF',
  icon: 'wrench',
  desc: 'Rebuild a PDF that will not open',
  keywords: 'fix broken corrupt damaged recover',
  accept: ['pdf'],
  action: 'Repair',
  run: (files, o, ctx) =>
    P.each(files, ctx, async (f, c) => {
      let r;
      c.progress(0.2, `Rebuilding ${f.name}`);
      const go = async x => {
        try {
          return await P.engine('repair', { bytes: x }, null, P.job(c, [x]));
        } catch (e) {
          if (e.damaged)
            throw new UserError(`"${f.name}" is too damaged. No page could be recovered.`);
          throw e.isRefusal ? P.named(e, f) : e;
        }
      };
      try {
        r = await go(await f.bytes());
      } catch (e) {
        if (e.name !== 'PasswordNeeded') throw e;
        r = await go(await P.openToChange(f, c));
      }
      const doc = await P.view(r.bytes, { repair: false });
      const n = doc.numPages;
      P.close(doc);
      const who = files.length > 1 ? `"${f.name}": ` : '';
      if (r.wasLocked)
        ctx.note(
          `"${
            f.name
          }" was protected. The result has no password; use Protect PDF to add one again.`,
        );
      const losses = r.damage ? P.losses(r.damage) : [];
      if (losses.length) ctx.note(who + losses.join(' '));
      if (r.damage?.isCutOff)
        ctx.note(
          `${who}The index of the file was missing or wrong, so it was rebuilt from the ${DC.plural(
            n,
            'page',
          )} that could be found. Check that no page is missing.`,
        );
      else if (r.isSound)
        ctx.note(`${who}No damage was found. The file was written again.`, 'fact');
      else if (!losses.length)
        ctx.note(
          `${who}The file had faults, which were put right. Nothing seems to be missing.`,
          'fact',
        );
      return P.out(`${f.stem}-repaired`, r.bytes, DC.plural(n, 'page'));
    }),
});
