import { openPdf, rewrite, writePdf } from './open.js';
import { qpdfAvailable, qpdfRun } from './qpdf.js';
const yn = v => (v ? 'y' : 'n');
/** AES-256 (R6). If only one password is given the other gets a random value, so the file never opens or unlocks by accident. */
export async function encrypt(
  bytes,
  {
    userPassword = '',
    ownerPassword = '',
    print = 'full',
    modify = 'none',
    copy = false,
    annotate = false,
    fillForms = true,
    assemble = false,
    encryptMetadata = true,
  } = {},
) {
  if (!userPassword && !ownerPassword) throw new Error('Set at least one password');
  const rnd = () =>
    [...crypto.getRandomValues(new Uint8Array(24))]
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  const perms = [
    `--print=${print}`,
    `--extract=${yn(copy)}`,
    `--annotate=${yn(annotate)}`,
    `--form=${yn(fillForms)}`,
    `--assemble=${yn(assemble)}`,
    `--modify-other=${yn(modify === 'all')}`,
    '--accessibility=y',
  ];
  if (!encryptMetadata) perms.push('--cleartext-metadata');
  if (!qpdfAvailable()) {
    // pdf-lib fork writes R6 too, but needs WebCrypto
    const { doc } = await openPdf(bytes);
    doc.encrypt({
      userPassword,
      ownerPassword: ownerPassword || rnd(),
      permissions: {
        printing: print === 'full' ? 'highResolution' : print === 'low' ? 'lowResolution' : false,
        modifying: modify === 'all',
        copying: copy,
        annotating: annotate,
        fillingForms: fillForms,
        contentAccessibility: true,
        documentAssembly: assemble,
      },
    });
    return writePdf(doc);
  }
  return rewrite(bytes, [
    '--encrypt',
    '--user-password=' + userPassword,
    '--owner-password=' + (ownerPassword || rnd()),
    '--bits=256',
    ...perms,
    '--',
    '@in',
    '@out',
  ]);
}
export async function encryptionInfo(bytes, password = '') {
  try {
    return (await qpdfRun(bytes, ['--password=' + password, '--show-encryption', '@in'])).log.join(
      '\n',
    );
  } catch (e) {
    return e.message;
  }
}
