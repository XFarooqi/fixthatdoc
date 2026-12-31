// Document -> Markdown, as CommonMark (spec.commonmark.org, version 0.31) with the tables of GitHub.
import { toBase64 } from './base64.js';
import { blocksOf, gridOf, isSafeLink, linesOfCell, markOf, textOfRuns } from './blocks.js';
import { plainText } from '../raised-text.js';

const isCodeFont = ({ font }) => /cour|consol|mono/i.test(font || '');

/** Signs that have a meaning in the middle of a text. A single ~ has none, two of them strike out what is between them. */
function escaped(text) {
  const signs = /~[^~]+~/.test(text) ? /[\\`*_[\]<>|~]/g : /[\\`*_[\]<>|]/g;
  return text.replace(signs, '\\$&').replace(/&(?=#?\w+;)/g, '\\&'); // an entity such as &copy;
}

/** Signs that turn a line into something else when it begins with them: a list, a heading, a quotation or a line. */
const escapedStart = line =>
  line
    .trimStart() // four spaces would make it program code
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^[#>+=-]/, '\\$&');

const LINE_BREAK = '  \n';
const escapedStarts = text => text.split(LINE_BREAK).map(escapedStart).join(LINE_BREAK);

/** Program code between backticks. It needs more of them outside than there are inside. */
function code(text, isInCell) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = '`'.repeat(longest + 1);
  const space = /^`|`$/.test(text) ? ' ' : '';
  return fence + space + (isInCell ? text.replaceAll('|', '\\|') : text) + space + fence;
}

const encodedSign = sign => '%' + sign.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase();

const LOOK = ['b', 'i', 'href', 'isCode'];

/** Runs that look the same in Markdown, joined. Otherwise the signs around them would meet: "**to****tal**". */
function joinedRuns(runs) {
  const joined = [];
  for (const run of runs) {
    const next = { ...run, b: Boolean(run.b), i: Boolean(run.i), isCode: isCodeFont(run) };
    const isText = run.x !== undefined && !run.img;
    if (isText) next.x = plainText(run);
    const last = joined.at(-1);
    if (last?.isText && isText && LOOK.every(key => last[key] === next[key])) last.x += next.x;
    else joined.push({ ...next, isText });
  }
  return joined;
}

function runMarkdown({ x = '', br, tab, img, b, i, href, isCode }, isInCell) {
  if (br) return isInCell ? '<br>' : LINE_BREAK;
  if (tab) return ' ';
  if (img) return `![${escaped(img.alt || '')}](data:${img.mime};base64,${toBase64(img.data)})`;
  const [, before, text, after] = /^(\s*)(.*?)(\s*)$/s.exec(x);
  if (!text) return x;
  let result = isCode ? code(text, isInCell) : escaped(text);
  if (b && !isCode) result = `**${result}**`;
  if (i && !isCode) result = `*${result}*`;
  if (isSafeLink(href)) result = `[${result}](${href.replace(/[()\s<>]/g, encodedSign)})`;
  return before + result + after;
}

const runsMarkdown = (runs, isInCell = false) =>
  joinedRuns(runs)
    .map(run => runMarkdown(run, isInCell))
    .join('');

const withoutBold = runs => runs.map(run => ({ ...run, b: false }));

const textOfCell = cell =>
  linesOfCell(cell, {
    write: runs => runsMarkdown(runs, true),
    bar: ' \\| ',
    rowEnd: '<br>',
  })
    .join('<br>')
    .replace(/\n/g, ' ')
    .trim();

function tableMarkdown(table) {
  const [first, ...others] = gridOf(table, textOfCell);
  const line = cells => `| ${cells.join(' | ')} |`;
  return [first, first.map(() => '---'), ...others].map(line).join('\n');
}

function boxMarkdown({ box, rows }) {
  const { blocks } = rows[0].cells[0];
  if (box === 'pre') {
    const lines = blocks.map(({ runs }) => textOfRuns(runs).replace(/\u00a0/g, ' ')).join('\n');
    const fence = lines.includes('```') ? '````' : '```';
    return [fence, lines, fence].join('\n');
  }
  const content = blocksMarkdown(blocks);
  if (box !== 'quote') return content;
  return content
    .split('\n')
    .map(line => '> ' + line)
    .join('\n');
}

/**
 * Items of lists. Markdown only knows bullets, "1." and "1)", and it counts by itself from the number of the first item. Any other
 * label, such as "1.1" or "(a)", is written as text, because a contract refers to its clauses by these labels.
 */
class ListItems {
  #open = []; // the lists that are open, from outside to inside: { level, sign, number, indent }

  /** Ends all lists: something else follows. */
  end() {
    this.#open = [];
  }

  /** An item as { before, text }. `before` stands between it and the item above. Nothing for a label that has to be text. */
  add({ list, runs }) {
    const level = list.level || 0;
    const { label, isPlainBullet } = markOf(list);
    const [, digits, sign] = /^(\d{1,9})([.)])$/.exec(isPlainBullet ? '' : label) ?? [];
    if (!list.bullet && !digits) return null;
    const open = this.#open;
    while (open.length && open.at(-1).level > level) open.pop();
    const last = open.at(-1)?.level === level ? open.pop() : undefined;
    const kind = sign ?? '-';
    const number = digits && Number(digits);
    const indent = open.reduce((sum, outer) => sum + outer.width, 0);
    const mark = digits ? label + ' ' : '- ';
    open.push({ level, kind, number, width: Math.max(3, mark.length) });
    const signs = isPlainBullet || digits ? [] : [{ x: label + ' ' }];
    const text = ' '.repeat(indent) + mark + this.#content([...signs, ...runs]);
    return { before: this.#gap(last, { kind, number }), text };
  }

  #content(runs) {
    const text = escapedStarts(runsMarkdown(runs));
    const [box] = /^[☑☐] /.exec(text) ?? [];
    return box ? (box === '☑ ' ? '[x] ' : '[ ] ') + text.slice(box.length) : text;
  }

  #gap(last, { kind, number }) {
    if (!number) return '\n';
    // Between two lists of the same kind there has to be something, or the second one goes on counting.
    if (last?.kind === kind && number !== last.number + 1) return '\n\n<!-- -->\n\n';
    // A list that does not begin with 1 needs an empty line before it.
    return last?.kind === kind || number === 1 ? '\n' : '\n\n';
  }
}

function blockMarkdown(block) {
  if (block.t === 'hr') return '---';
  if (block.t === 'table') return block.box ? boxMarkdown(block) : tableMarkdown(block);
  if (block.t !== 'p') return '';
  if (block.heading)
    return '#'.repeat(block.heading) + ' ' + runsMarkdown(withoutBold(block.runs)).trim();
  const label = block.list ? escaped(markOf(block.list).label) + ' ' : '';
  const text = label + runsMarkdown(block.runs);
  return text.trim() && escapedStarts(text);
}

function blocksMarkdown(blocks) {
  const lists = new ListItems();
  let result = '';
  let isInList = false;
  for (const block of blocks) {
    const item = block.t === 'p' && block.list && !block.heading ? lists.add(block) : null;
    if (item) {
      result += (result && (isInList ? item.before : '\n\n')) + item.text;
      isInList = true;
      continue;
    }
    const text = blockMarkdown(block);
    if (!text) continue;
    result += (result && '\n\n') + text;
    isInList = false;
    lists.end();
  }
  return result;
}

export const toMarkdown = model => blocksMarkdown(blocksOf(model)) + '\n';
