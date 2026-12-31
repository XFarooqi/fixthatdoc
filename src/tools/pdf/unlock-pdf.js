'use strict';
// Unlock PDF.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'unlock-pdf',
  name: 'Unlock PDF',
  icon: 'lock-open',
  desc: 'Remove a password you know, or lift limits',
  keywords: 'decrypt remove password open restrictions',
  accept: ['pdf'],
  action: 'Unlock',
  long: 'You need the password if the file asks for one when opened. This tool does not guess passwords. Unlock only files you have the right to change.',
  options: [
    {
      id: 'password',
      type: 'password',
      label: 'Password',
      def: '',
      help: 'Leave empty to be asked for each file.',
    },
  ],
  async run(files, o, ctx) {
    const free = [];
    const out = await P.each(files, ctx, async (f, c) => {
      if (o.password && f.password === undefined) f.password = o.password;
      const bytes = await P.open(f, c);
      if (!f.locked) {
        free.push(f);
        return [];
      }
      P.changeNotes(f, c, { quiet: true });
      return P.out(`${f.stem}-unlocked`, bytes, f.password ? 'Password removed' : 'Limits removed');
    });
    if (!out.length)
      throw new UserError(
        files.length === 1
          ? `"${files[0].name}" has no password and no limits, so there is nothing to unlock.`
          : 'None of these files is locked.',
      );
    if (free.length)
      ctx.note(`Not locked, so left out: ${free.map(f => `"${f.name}"`).join(', ')}.`);
    return out;
  },
});
