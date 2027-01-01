'use strict';
// Says what is doubtful in recognised text: unread print, unsure numbers and words, bad pages. A bad result must not look good.
const DC = window.DC;
const O = (DC.office ||= {});

const LISTED = 12; // longer lists go into a file

const isNumber = word => /[\d\u0660-\u0669\u06f0-\u06f9]/.test(word.text);

/** '5th (page 1, first read as Sth)' */
function written({ text, doubt }, page = '') {
  const facts = [page, doubt.was && 'first read as ' + doubt.was].filter(Boolean);
  return facts.length ? `${text} (${facts.join(', ')})` : text;
}

const shortened = items =>
  items.slice(0, LISTED).join('; ') +
  (items.length > LISTED ? '; and ' + (items.length - LISTED) + ' more' : '');

/** In which part of the page most of the spots lie, for example "at the top right". */
function placeOf(spots) {
  const counts = new Map();
  for (const { x, y } of spots) {
    const row = ['top', 'middle', 'bottom'][Math.min(2, Math.max(0, Math.floor(y * 3)))];
    const column = ['left', 'centre', 'right'][Math.min(2, Math.max(0, Math.floor(x * 3)))];
    const place =
      row === 'middle' && column === 'centre' ? 'in the middle' : 'at the ' + row + ' ' + column;
    counts.set(place, (counts.get(place) || 0) + 1);
  }
  const [place, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (count === spots.length) return place;
  return count > spots.length / 2 ? 'mostly ' + place : 'in several places';
}

/** The error for a file in which nothing could be read. */
O.noTextIn = file =>
  new DC.UserError(
    `No text was found in "${file.name}". Check the language, and that the picture is sharp and shows printed text.`,
  );

/**
 * Notes for one file. pages: results of O.readPage with their number `no`. Returns { bad, extra }: a warning for the result
 * line, and the list of doubtful numbers as a file when it is too long for a note.
 */
O.ocrNotes = (ctx, file, options, pages, many) => {
  ctx.seen?.(file.name, pages); // for the tests
  const say = (text, kind) => O.note(ctx, file, text, many, kind);
  const isSingle = pages.length === 1;
  const names = list => DC.pdf.pageText(list.map(page => page.no - 1));
  const on = page => (isSingle ? '' : 'page ' + page.no);
  const isUrdu = /urd/.test(options.lang);
  const read = pages.filter(page => page.words.length);
  const empty = pages.filter(page => !page.words.length);
  const poor = read.filter(page => page.conf < (isUrdu ? 82 : 70));

  if (empty.length) say(isSingle ? 'No text was found.' : names(empty) + ': no text was found.');
  if (poor.length)
    say(
      (isSingle ? 'This was' : names(poor) + (poor.length === 1 ? ' was' : ' were')) +
        ' hard to read, so expect many wrong words. ' +
        (isUrdu
          ? 'Text in Nastaliq letters cannot be read by this tool. If that is what the page shows, do not use this result.'
          : 'Do not use the text without checking every line. A sharper scan with 300 dpi helps, and the right language.'),
    );
  else if (isUrdu)
    say(
      'This only works for Urdu in Naskh letters. If the page is printed in Nastaliq letters, do not use this result.',
    );

  const gaps = read.filter(page => page.unread.length);
  if (gaps.length)
    say(
      'Some letters or numbers could not be read and are missing in the result: ' +
        shortened(
          gaps.map(
            page =>
              [on(page), placeOf(page.unread)].filter(Boolean).join(', ') +
              ' (about ' +
              page.unread.length +
              ')',
          ),
        ) +
        '. Compare ' +
        (gaps.length === 1 ? 'this part' : 'these parts') +
        ' with the scan.',
    );

  const doubtful = read.flatMap(page =>
    page.words.filter(word => word.doubt).map(word => ({ ...word, page })),
  );
  const listed = words => shortened(words.map(word => written(word, on(word.page))));
  const numbers = doubtful.filter(word => isNumber(word) && word.doubt.why !== 'arabic-digits');
  const arabicDigits = doubtful.filter(word => word.doubt.why === 'arabic-digits');
  // On a poor page nearly every word would be in the list.
  const words = doubtful.filter(word => !isNumber(word) && !poor.includes(word.page));
  if (numbers.length)
    say(
      (numbers.length === 1 ? 'This number' : 'These numbers') +
        ' may have been read wrongly. Compare with the scan: ' +
        listed(numbers) +
        '.',
    );
  if (words.length)
    say(
      (words.length === 1 ? 'This word' : 'These words') +
        ' may have been read wrongly: ' +
        listed(words) +
        '.',
    );
  if (arabicDigits.length)
    say(
      'Numbers in Arabic digits are often read wrongly. Compare ' +
        (arabicDigits.length === 1 ? 'this one' : 'these') +
        ' with the scan: ' +
        listed(arabicDigits) +
        '.',
    );
  if (doubtful.length && options.hasText)
    say('Doubtful words and numbers are marked with [?] in the text.', 'fact');
  if (read.some(page => page.words.some(isNumber)))
    say(
      'Compare all amounts, ID numbers and dates with the scan before you use them. A wrong digit can look right.',
    );

  const lying = read.filter(page => page.turned);
  if (lying.length)
    say(
      (isSingle ? 'The page' : names(lying)) +
        (lying.length === 1 ? ' was' : ' were') +
        ' lying on the side or upside down. The text was read in the right direction' +
        (options.upright ? ', and the result shows the page upright.' : '.'),
      'fact',
    );

  const toCheck = [...numbers, ...arabicDigits];
  const isLong = numbers.length > LISTED || arabicDigits.length > LISTED;
  const list = toCheck.map(word => 'Page ' + word.page.no + ': ' + written(word) + '\r\n').join('');
  return {
    bad: poor.length ? 'poor result, not reliable' : '',
    extra: isLong ? O.out(DC.stem(file.name) + '-numbers-to-check.txt', list, 'txt') : null,
  };
};
