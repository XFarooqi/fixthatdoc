// Passwords, limits and details of a document, and repairs. Damaged files have a table of their own, damaged.mjs.
// The files are made by samples/documents.py. The password of the lock-*.pdf files is "open me".
import { newTable } from './table.mjs';

const { cases, adder } = newTable();
export default cases;

const protect = adder('protect-pdf');
const unlock = adder('unlock-pdf');
const details = adder('pdf-metadata');
const repair = adder('repair-pdf');
const rotate = adder('rotate-pdf');

const TWELVE = 'twelve.pdf';
const LOCKS = ['rc4-40', 'rc4-128', 'aes-128', 'aes-256'];
const WAS_LOCKED = /was protected/;

// ---------- opening

// Turning the pages stands for every tool that changes a file. The first password is wrong, so it is asked again.
for (const lock of LOCKS)
  rotate(
    `a locked file is opened with its password (${lock})`,
    `lock-${lock}.pdf`,
    { by: 90 },
    { passwords: ['nope', 'open me'], notes: [WAS_LOCKED] },
  );
rotate(
  'a file with limits is opened without a password',
  'lock-owner.pdf',
  { by: 90 },
  { notes: [WAS_LOCKED] },
);
rotate(
  'a locked file stays closed without its password',
  'lock-aes-256.pdf',
  { by: 90 },
  { error: /is locked/ },
);
rotate(
  'a warning says that a signature will not count any more',
  'signed.pdf',
  { by: 90 },
  { notes: [/digital signature/] },
);

// ---------- protect

const SAFE = /Keep the password safe/;
const ANYONE = /anyone can read this file/;
const PASSWORD = 'päss ورڈ 1';

protect(
  'files are locked with a password in any letters',
  [TWELVE, 'form.pdf'],
  { password: PASSWORD, again: PASSWORD },
  { count: 2, notes: [SAFE] },
);
protect(
  'a file can be read but not copied, and hardly printed',
  TWELVE,
  { limits: true, print: 'low', owner: 'boss' },
  { notes: [ANYONE] },
);
protect(
  'limits without an owner password cannot be lifted with an empty one',
  TWELVE,
  { limits: true, print: 'none' },
  { notes: [ANYONE] },
);
protect(
  'a password to open and limits work together',
  TWELVE,
  {
    password: 'in',
    again: 'in',
    limits: true,
    print: 'none',
    copy: true,
    forms: false,
    owner: 'boss',
  },
  { notes: [/depend on the program/, SAFE] },
);
protect(
  'a locked file gets another password',
  'lock-aes-128.pdf',
  { password: 'new', again: 'new' },
  { passwords: ['open me'] },
);
protect('protection needs a password or limits', TWELVE, {}, { error: /Type a password/ });
protect('the password has to be typed twice', TWELVE, { password: 'a' }, { error: /not the same/ });
protect(
  'a slip in the second password is noticed',
  TWELVE,
  { password: 'a', again: 'b' },
  { error: /not the same/ },
);
protect(
  'limits need another password than the one to open',
  TWELVE,
  { password: 'a', again: 'a', limits: true, owner: 'a' },
  { error: /must differ/ },
);

// ---------- unlock

for (const lock of LOCKS)
  unlock(
    `a password is taken off (${lock})`,
    `lock-${lock}.pdf`,
    { password: 'open me' },
    { silent: true },
  );
unlock(
  'limits are taken off, and a free file is left out',
  ['lock-owner.pdf', TWELVE],
  {},
  { notes: [/left out: "twelve\.pdf"/] },
);
unlock(
  'a wrong password takes nothing off',
  'lock-aes-256.pdf',
  { password: 'bad' },
  { error: /is locked/ },
);
unlock('a free file needs no unlocking', TWELVE, {}, { error: /nothing to unlock/ });

// ---------- details

details('details are changed in both places where a file has them', 'extras.pdf', {
  title: 'Neuer Titel عنوان',
  author: '',
  keywords: 'a & b <c>',
});
details(
  'all details are removed, and the attached file is named',
  'extras.pdf',
  { mode: 'clear' },
  { notes: [/attached file/] },
);
details('a file without details gets a title', 'colour.pdf', { title: 'First title' });
details('no change is no result', 'colour.pdf', {}, { error: /Nothing was changed/ });

// ---------- repair

const FINE = /No damage was found/;
repair('a file that begins too late is repaired', 'junk-before.pdf');
repair('a file whose index is elsewhere is repaired', 'wrong-start.pdf');
repair('a file without its index is repaired', 'no-index.pdf');
repair('a file without damage is only written anew', TWELVE, {}, { notes: [FINE] });
repair(
  'a file with limits loses them in a repair, and a note says so',
  'lock-owner.pdf',
  {},
  { notes: [WAS_LOCKED, FINE] },
);
repair('a locked file can be repaired', 'lock-aes-256.pdf', {}, { passwords: ['open me'] });
repair('what is no PDF inside cannot be repaired', 'hopeless.pdf', {}, { error: /too damaged/ });
rotate(
  'what is no PDF inside is refused',
  'hopeless.pdf',
  { by: 90 },
  { error: /damaged and could not be opened/ },
);
