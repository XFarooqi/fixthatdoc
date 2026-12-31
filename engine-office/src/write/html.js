// Document -> HTML. Text is always escaped and links are limited to safe kinds, so the result needs no sanitiser.
import { numberText } from '../list-numbers.js';
import { hasRTL } from '../writing.js';
import { toBase64 } from './base64.js';
import { blocksOf, isSafeLink, markOf, textOfRuns } from './blocks.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escaped = text => String(text).replace(/[&<>"]/g, sign => ENTITIES[sign]);

const TAGS = { sup: 'sup', sub: 'sub', b: 'strong', i: 'em', s: 's' };

function picture({ alt, w, mime, data }) {
  const width = Math.round(w / 0.75); // points to pixels
  return `<img alt="${escaped(alt || '')}" style="max-width:100%;width:${width}px" src="data:${mime};base64,${toBase64(data)}">`;
}

function runHtml(run) {
  if (run.br) return run.br === 'page' ? '' : '<br>';
  if (run.tab) return '&emsp;';
  if (run.img) return picture(run.img);
  let html = escaped(run.x || '');
  if (!html) return '';
  for (const [key, tag] of Object.entries(TAGS)) if (run[key]) html = `<${tag}>${html}</${tag}>`;
  if (run.u && !run.href) html = `<u>${html}</u>`;
  const color = run.color && run.color !== '000000' && !run.href ? `color:#${run.color};` : '';
  const ground = run.hl ? `background:#${run.hl};` : '';
  if (color || ground) html = `<span style="${color + ground}">${html}</span>`;
  return isSafeLink(run.href) ? `<a href="${escaped(run.href)}">${html}</a>` : html;
}

const runsHtml = runs => runs.map(runHtml).join('');
const isRtl = block => block.rtl ?? hasRTL(textOfRuns(block.runs));
const direction = block => (isRtl(block) ? ' dir="rtl"' : '');

function attributes(block) {
  const { align } = block;
  const isUsual = align === 'left' && !isRtl(block);
  const isKnown = ['center', 'end', 'justify', 'right', 'left'].includes(align);
  return direction(block) + (isKnown && !isUsual ? ` style="text-align:${align}"` : '');
}

/** The numbers that HTML can count, as [format, type, highest]. It writes 28 as "ab" and Word as "bb", so letters end at z. */
const COUNTED = [
  ['decimal', '', Infinity],
  ['lowerLetter', ' type="a"', 26],
  ['upperLetter', ' type="A"', 26],
  ['lowerRoman', ' type="i"', 3999],
  ['upperRoman', ' type="I"', 3999],
];
const NO_MARK = { tag: 'ul', attribute: ' style="list-style:none"' };

/**
 * The list that an item needs: { tag, attribute, number, label }. The browser writes numbers such as "1.", "a." or "iv." itself.
 * Any other label, such as "1.1", "(a)" or "Article I.", becomes text, because a contract refers to its clauses by these labels.
 */
function kindOf({ list }) {
  const { label, isPlainBullet } = markOf(list);
  if (isPlainBullet) return { tag: 'ul', attribute: '' };
  const { value } = list;
  for (const [format, attribute, highest] of COUNTED)
    if (value > 0 && value <= highest && label === numberText(value, format) + '.')
      return { tag: 'ol', attribute, number: value };
  return { ...NO_MARK, label };
}

const levelOf = ({ list }) => list.level || 0;

/** The items of a level as [item, items below it]. An item can be missing above others, for example on another page. */
function itemsOf(blocks, level) {
  const items = [];
  for (const block of blocks) {
    if (levelOf(block) <= level) items.push([block, []]);
    else if (items.length) items.at(-1)[1].push(block);
    else items.push([undefined, [block]]);
  }
  return items;
}

/** Items that follow each other, with those of deeper levels inside them. */
function listHtml(blocks, level = 0) {
  let html = '';
  let open; // the list that the last item belongs to
  for (const [item, inner] of itemsOf(blocks, level)) {
    const kind = item ? kindOf(item) : NO_MARK;
    const isSameList = open?.tag === kind.tag && open.attribute === kind.attribute;
    let number = '';
    if (!isSameList) {
      if (open) html += `</${open.tag}>`;
      const start = kind.number > 1 ? ` start="${kind.number}"` : '';
      html += `<${kind.tag}${kind.attribute}${start}${item ? direction(item) : ''}>`;
    } else if (kind.number && kind.number !== open.number + 1) number = ` value="${kind.number}"`;
    open = kind;
    const label = kind.label ? escaped(kind.label) + ' ' : '';
    html += item ? `<li${number}${attributes(item)}>${label}${runsHtml(item.runs)}` : '<li>';
    html += (inner.length ? listHtml(inner, level + 1) : '') + '</li>';
  }
  return html + `</${open.tag}>`;
}

function paragraphHtml(block) {
  const html = runsHtml(block.runs);
  const { heading } = block;
  if (heading)
    return `<h${heading}${attributes(block)}>${html.replace(/<\/?strong>/g, '')}</h${heading}>\n`;
  return html ? `<p${attributes(block)}>${html}</p>\n` : '';
}

const lineOfCode = block => escaped(textOfRuns(block.runs)).replace(/\u00a0/g, ' ');

/** A frame around text: program code, a quotation or a box. */
function boxHtml({ box, rows }) {
  const { blocks } = rows[0].cells[0];
  if (box === 'pre') return `<pre>${blocks.map(lineOfCode).join('\n')}</pre>\n`;
  if (box === 'quote') return `<blockquote>${blocksHtml(blocks)}</blockquote>\n`;
  return `<div class="box">${blocksHtml(blocks)}</div>\n`;
}

function cellHtml({ blocks, colspan, rowspan, shade }, tag) {
  const spans =
    (colspan > 1 ? ` colspan="${colspan}"` : '') + (rowspan > 1 ? ` rowspan="${rowspan}"` : '');
  const style = shade ? ` style="background:#${shade}"` : '';
  const [first] = blocks;
  const isOneText = blocks.length === 1 && first.t === 'p' && !first.list;
  const content = isOneText ? runsHtml(first.runs) : blocksHtml(blocks);
  return `<${tag}${spans}${style}>${content}</${tag}>`;
}

function tableHtml({ rows, rtl }) {
  const rowHtml = ({ cells, header }) =>
    `<tr>${cells.map(cell => cellHtml(cell, header ? 'th' : 'td')).join('')}</tr>\n`;
  return `<table${rtl ? ' dir="rtl"' : ''}>${rows.map(rowHtml).join('')}</table>\n`;
}

function blocksHtml(blocks) {
  let html = '';
  for (let at = 0; at < blocks.length; at++) {
    const block = blocks[at];
    if (block.t === 'p' && block.list) {
      const from = at;
      while (blocks[at + 1]?.t === 'p' && blocks[at + 1].list) at++;
      html += listHtml(blocks.slice(from, at + 1));
    } else if (block.t === 'p') html += paragraphHtml(block);
    else if (block.t === 'hr') html += '<hr>\n';
    else if (block.t === 'table') html += block.box ? boxHtml(block) : tableHtml(block);
  }
  return html;
}

const STYLE =
  'body{font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem;line-height:1.45}' +
  'table{border-collapse:collapse;margin:1rem 0}td,th{border:1px solid #bbb;padding:.3rem .6rem;vertical-align:top}' +
  'img{max-width:100%}pre{background:#f3f4f6;padding:.6rem;white-space:pre-wrap}' +
  'blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:1rem;color:#555}';

/** `full`: a whole page, and not only its content. */
export function toHtml(model, { full = true } = {}) {
  const content = blocksHtml(blocksOf(model));
  if (!full) return content;
  const { lang, title } = model.meta || {};
  return (
    `<!doctype html>\n<html${lang ? ` lang="${escaped(lang)}"` : ''}><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${escaped(title || 'Document')}</title><style>${STYLE}</style></head><body>\n${content}</body></html>`
  );
}
