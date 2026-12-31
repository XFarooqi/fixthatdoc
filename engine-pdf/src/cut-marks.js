// Marks around parts of the drawing instructions, on a page that is cut. They can carry a second version of the text,
// notes of the program that made the file and anything else. Only what the rest of the file needs stays: the number for
// the structure of the document, the name of a layer, and how a single sign is read.
import { operands, source } from './content.js';

/** Names for marks that every program knows. Others could tell something. */
const STANDARD_TAG = new RegExp(
  '^/(Artifact|Span|OC|Tx|ReversedChars|Document|Part|Art|Sect|Div|BlockQuote|Caption|TOCI?|Index|NonStruct|Private|' +
    'P|H[1-6]?|L|LI|Lbl|LBody|Table|T[RHD]|THead|TBody|TFoot|Quote|Note|Reference|BibEntry|Code|Link|Annot|' +
    'Ruby|R[BTP]|Warichu|W[TP]|Figure|Formula|Form)$',
);

export class MarkCutter {
  constructor(cutter) {
    this.cutter = cutter;
    this.open = []; // { change, tag, number, sign, hasLost } for every group around the current instruction
  }

  /** MP and DP, a mark that has no content. */
  point(place) {
    this.shorten(place, ['MP', 'DP']);
  }

  /** BMC and BDC. */
  begin(place) {
    this.open.push({ ...this.shorten(place, ['BMC', 'BDC']), hasLost: false });
  }

  /** EMC. Programs that read a page aloud use descriptions of marked content, so they must not outlive the drawing. */
  end() {
    const group = this.open.pop();
    if (!group) return;
    const { owner, area } = this.cutter;
    if (group.hasLost && group.number !== null) area.silenced.push([owner, group.number]);
    if (group.hasLost || !group.sign) return;
    const number = group.number === null ? '' : `/MCID ${group.number} `;
    group.change.text = `${group.tag} <<${number}/ActualText ${source(group.sign)}>> BDC`;
  }

  endAll() {
    while (this.open.length) this.end();
  }

  /** Something was taken out of every group that is open. */
  lose() {
    for (const group of this.open) group.hasLost = true;
  }

  shorten(place, [plain, withNumber]) {
    const [tag, properties] = operands(this.cutter.bytes, place.start, place.end);
    if (tag === '/OC' && typeof properties === 'string') return { number: null, sign: null };
    const number = this.numberOf(properties);
    const known = STANDARD_TAG.test(tag) ? tag : '/Span';
    const text =
      number === null ? `${known} ${plain}` : `${known} <</MCID ${number}>> ${withNumber}`;
    return {
      change: this.cutter.replace(place, text),
      tag: known,
      number,
      sign: signOf(properties),
    };
  }

  /** The number that the structure of the document knows a mark by. Its properties can also stand in the resources. */
  numberOf(properties) {
    const number =
      properties instanceof Map ? properties.get('/MCID') : this.cutter.numberOfMark(properties);
    return Number.isInteger(number) ? number : null;
  }
}

/**
 * Office programs tell with a mark how a letter of an Urdu or Arabic font is read. Without it a search does not find the
 * words that stay on the page. That is one sign or two, so a name does not fit in; anything longer is not kept.
 */
function signOf(properties) {
  const text = properties instanceof Map ? properties.get('/ActualText') : null;
  if (!(text instanceof Uint8Array)) return null;
  const isWide = text[0] === 0xfe && text[1] === 0xff;
  return text.length <= (isWide ? 6 : 2) ? text : null;
}
