'use strict';
// Opening PDF files: passwords, damage, and what the user has to know about a file.
const DC = window.DC;
const { UserError } = DC;
const P = (DC.pdf ||= {});

/**
 * The bytes of a file without its lock. Asks for the password when there is one. A damaged file comes back repaired,
 * and the user is told what is missing. ctx: what a run gets, or the api of a view.
 */
P.open = async (src, ctx = {}) => {
  const quoted = `"${src.name}"`;
  let password = src.password;
  for (;;) {
    try {
      const bytes = await src.bytes();
      const opened = await P.engine('open', { bytes, password, isSound: src.isSound }, null, {
        signal: ctx.signal,
        move: [bytes],
      });
      if (opened.locked) src.password = password || '';
      src.locked = opened.locked;
      src.signed = opened.signed;
      src.isSound = !opened.isChanged && !opened.damage;
      if (opened.damage) warnOfDamage(quoted, opened.damage, ctx);
      return opened.bytes;
    } catch (error) {
      if (error.damaged)
        throw new UserError(
          `${quoted} is damaged and could not be opened. Try the Repair PDF tool.`,
        );
      if (error.isRefusal) throw P.named(error, src);
      if (error.name !== 'PasswordNeeded') throw error;
    }
    const isWrong = !!password;
    password = await ctx.askPassword?.(src.name, isWrong);
    if (typeof password !== 'string')
      throw new UserError(`${quoted} is locked. It can only be used with its password.`);
  }
};

/** A refusal of the engine, with the name of the file. */
P.named = (error, src) => new UserError(error.message.replace(/^This PDF/, () => `"${src.name}"`));

function warnOfDamage(quoted, damage, ctx) {
  const losses = P.losses(damage);
  const what = losses.length ? 'More' : 'Pages';
  const unsure = damage.isCutOff ? [`${what} may be missing, so check the result.`] : [];
  const text = [`${quoted} is damaged.`, ...losses, ...unsure].join(' ');
  if (ctx.note) ctx.note(text);
  else ctx.say?.(text, 'warn');
}

/** What is known to be missing from a damaged file, as sentences. */
P.losses = ({ missing, total, empty, pictures }) => {
  const sentences = [];
  if (missing)
    sentences.push(
      `${missing} of its ${total} pages cannot be read and ${
        missing === 1 ? 'is' : 'are'
      } missing.`,
    );
  if (empty.length)
    sentences.push(
      `${P.pageText(empty)} cannot be read and ${empty.length === 1 ? 'is' : 'are'} empty.`,
    );
  if (pictures.length) sentences.push(`Pictures are missing on ${P.pageText(pictures, 'page')}.`);
  return sentences;
};

/** Same, for tools that write a new version: says what cannot survive the rewrite. */
P.openToChange = async (src, ctx, o) => {
  const b = await P.open(src, ctx);
  P.changeNotes(src, ctx, o);
  return b;
};

P.changeNotes = (src, ctx, { quiet = false, tellsSignatures = true } = {}) => {
  const who = `"${src.name}"`;
  if (src.signed && tellsSignatures)
    ctx.note(
      `${
        who
      } carries a digital signature. Any change makes that signature invalid, so the result must be signed again.`,
    );
  if (src.locked && !quiet)
    ctx.note(`${who} was protected. The result has no password; use Protect PDF to add one again.`);
};

/** Notes for things that a newly assembled file cannot carry over. */
P.report = (ctx, r) => {
  if (r.droppedLinks)
    ctx.note(
      `${DC.plural(r.droppedLinks, 'link')} pointed to pages that are not in the result and ${
        r.droppedLinks === 1 ? 'was' : 'were'
      } removed.`,
    );
  if (r.renamedFields && r.renamedFields.length)
    ctx.note(
      `Form fields with the same name were renamed so each keeps its own value: ${r.renamedFields
        .slice(0, 4)
        .join(', ')}${
        r.renamedFields.length > 4 ? ` and ${r.renamedFields.length - 4} more` : ''
      }.`,
      'fact',
    );
  if ((r.notes || []).some(n => /accessib/.test(n)))
    ctx.note(
      'The new file has no accessibility tags for screen readers. All text is still there.',
      'fact',
    );
  if ((r.notes || []).some(n => /XFA/.test(n)))
    ctx.note(
      'The Adobe XFA layer of a form was left out. The normal form fields are kept.',
      'fact',
    );
};

P.out = (name, bytes, note) => ({
  name: `${name.replace(/\.pdf$/i, '')}.pdf`,
  blob: DC.blob(bytes, 'pdf'),
  note,
});

/** Any picture file -> { bytes, kind, width, height }, with the original bytes where a PDF can hold them. */
P.picture = src => DC.img.forPdf(src);

P.src = f => (f instanceof DC.Src ? f : DC.Src.from(f));
