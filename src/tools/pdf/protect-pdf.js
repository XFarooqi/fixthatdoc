'use strict';
// Protect PDF: a password, and what readers may do without it.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

P.tool({
  id: 'protect-pdf',
  name: 'Protect PDF',
  icon: 'shield',
  desc: 'Lock a PDF with a password (AES-256)',
  keywords: 'add encrypt password lock secure permission restrict',
  accept: ['pdf'],
  action: 'Protect',
  options: [
    {
      id: 'password',
      type: 'password',
      label: 'Password to open',
      def: '',
      help: 'Needed every time the file is opened. Leave empty to set limits only.',
    },
    {
      id: 'again',
      type: 'password',
      label: 'Repeat the password',
      def: '',
      show: o => !!o.password,
    },
    { id: 'limits', type: 'check', label: 'Also limit printing, copying and editing', def: false },
    {
      id: 'print',
      type: 'seg',
      label: 'Printing',
      def: 'full',
      choices: [
        ['full', 'Allowed'],
        ['low', 'Low quality'],
        ['none', 'Not allowed'],
      ],
      show: o => o.limits,
    },
    {
      id: 'copy',
      type: 'check',
      label: 'Allow copying text and pictures',
      def: false,
      show: o => o.limits,
    },
    {
      id: 'edit',
      type: 'check',
      label: 'Allow editing and comments',
      def: false,
      show: o => o.limits,
    },
    { id: 'forms', type: 'check', label: 'Allow filling in forms', def: true, show: o => o.limits },
    {
      id: 'owner',
      type: 'password',
      label: 'Owner password',
      def: '',
      show: o => o.limits,
      help: 'Lifts the limits. Without one, a random password that nobody knows is used.',
    },
  ],
  async run(files, o, ctx) {
    const long = s => new TextEncoder().encode(s || '').length > 127;
    if (!o.password && !o.limits) throw new UserError('Type a password, or turn on the limits.');
    if (o.password && o.again !== undefined && o.password !== o.again)
      throw new UserError('The two passwords are not the same.');
    if (long(o.password) || long(o.owner))
      throw new UserError('A password can be at most 127 characters long.');
    if (o.limits && o.password && o.owner === o.password)
      throw new UserError(
        'The owner password must differ from the password to open, otherwise the limits have no effect.',
      );
    if (o.limits)
      ctx.note(
        o.password
          ? 'The limits on printing, copying and editing depend on the program that opens the file. Some programs ignore them. The password to open is real protection.'
          : 'There is no password to open, so anyone can read this file. The limits only work in programs that respect them, and many tools remove them in a second. Set a password to open for real protection.',
      );
    if (o.password)
      ctx.note(
        'Keep the password safe. Nobody can open the file or recover the password without it.',
      );
    const opts = {
      userPassword: o.password || '',
      ownerPassword:
        o.owner ||
        (o.limits
          ? [...crypto.getRandomValues(new Uint8Array(24))]
              .map(b => b.toString(16).padStart(2, '0'))
              .join('')
          : ''),
      print: o.limits ? o.print : 'full',
      copy: !o.limits || !!o.copy,
      annotate: !o.limits || !!o.edit,
      modify: !o.limits || o.edit ? 'all' : 'none',
      assemble: !o.limits || !!o.edit,
      fillForms: !o.limits || !!o.forms,
    };
    return P.each(files, ctx, async (f, c) => {
      const bytes = await P.openToChange(f, c, { quiet: true });
      c.progress(0.5, 'Encrypting');
      return P.out(
        `${f.stem}-protected`,
        await P.engine('encrypt', { bytes, opts }, null, P.job(c, [bytes])),
        o.password ? 'Password needed to open' : 'Limits only',
      );
    });
  },
});
