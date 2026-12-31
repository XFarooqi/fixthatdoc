// Digital signatures. Every change of a file breaks them, and the certificate in them has the name of the person who
// signed, in some countries even a personal number. So after a redaction none of them is left.
import { N, PDFDict } from './doc.js';
import { dropDeadFields, fields, kind, up } from './forms.js';
import { flattenAnnots } from './overlay.js';

/** Where the catalog keeps signatures, or certificates to check them with. */
const IN_CATALOG = ['Perms', 'DSS'];
/** What a field says about the signature that is wanted there. */
const WISHES = ['Lock', 'SV'];

/**
 * Removes all signatures. What one of them looks like becomes a part of the page. Fields that nobody has signed yet
 * stay. Returns the number of signatures, and whether anything had to be changed.
 */
export function dropSignatures(doc) {
  const { catalog } = doc;
  const signatures = fields(doc).filter(({ dict }) => kind(dict) === 'signature');
  const signed = signatures.filter(({ dict }) => up(dict, 'V') instanceof PDFDict);
  let changes = signed.length;
  const drop = (holder, keys) => {
    for (const key of keys.filter(name => holder.has(N(name)))) {
      holder.delete(N(key));
      changes++;
    }
  };
  for (const { dict, widgets } of signatures)
    for (const holder of [dict, ...widgets.map(widget => widget.dict)]) drop(holder, WISHES);
  const boxes = new Set(signed.flatMap(({ widgets }) => widgets.map(({ dict }) => dict)));
  for (const page of boxes.size ? doc.getPages() : [])
    flattenAnnots(doc, page, (type, box) => boxes.has(box));
  for (const { dict } of signed) dict.delete(N('V'));
  if (signed.length) dropDeadFields(doc, { withSignatures: true });
  drop(catalog, IN_CATALOG);
  const form = catalog.lookup(N('AcroForm'));
  if (form instanceof PDFDict) drop(form, ['SigFlags']);
  return { count: signed.length, isChanged: changes > 0 };
}
