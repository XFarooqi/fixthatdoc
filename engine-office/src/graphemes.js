// Splits a text into what a reader sees as single characters. A word that is too wide for its line may only be cut between
// them: an accent stays with its letter, and an emoji of several parts stays whole.

const MARK_OR_JOINED = [
  '\\p{M}', // accents, vowel signs, variation selectors
  '\\p{Emoji_Modifier}', // colours of the skin
  '[\\u200C\\u0E33\\u0EB3]', // the zero-width non-joiner, and the vowel "am" of Thai and Lao
  '\\u200D[^]?', // a joiner holds on to both sides
  '[\\u{E0020}-\\u{E007F}]', // the letters inside the flags of England, Scotland and Wales
].join('|');
const KOREAN_SYLLABLE = '[\\u1100-\\u115F]+[\\u1160-\\u11A7]*[\\u11A8-\\u11FF]*';
const CHARACTER = new RegExp(
  `\\r\\n|\\p{Regional_Indicator}{2}|(?:${KOREAN_SYLLABLE}|[^])(?:${MARK_OR_JOINED})*`,
  'gu',
);

/** For Firefox before version 125, which has no Intl.Segmenter. */
export const graphemesByPattern = text => text.match(CHARACTER) || [];

const bySegmenter = text => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(segmenter.segment(text), part => part.segment);
};

export const graphemes = globalThis.Intl?.Segmenter ? bySegmenter : graphemesByPattern;
