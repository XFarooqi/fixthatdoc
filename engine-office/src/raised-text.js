// Raised and lowered text (10⁶, H₂O) for results that know no such thing: plain text, Markdown and the cells of a table.
// Without the signs of this file, 10⁶ becomes 106, and an amount with the mark of a footnote, 500¹, becomes 5001.

const signs = (letters, others) =>
  Object.fromEntries([...letters].map((letter, place) => [letter, [...others][place]]));

const RAISED = signs('0123456789+-−–=()n', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻⁼⁽⁾ⁿ');
const LOWERED = signs('0123456789+-−–=()aehijklmnoprstuvx', '₀₁₂₃₄₅₆₇₈₉₊₋₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ');

const DIGIT = /\p{Nd}/u;
const WORD = /^\p{L}{2,}$/u; // as in "Vmax", which nobody would look for as Vₘₐₓ
const NEEDS_NO_SIGN = /[\s.,;:·*†‡]/;

function inSigns(text, table, mark) {
  const letters = [...text];
  if (letters.every(letter => table[letter] || NEEDS_NO_SIGN.test(letter)))
    return letters.map(letter => table[letter] ?? letter).join('');
  // Digits of other scripts have no raised form. A mark keeps them apart from the number before them.
  if (letters.some(letter => DIGIT.test(letter) && !table[letter])) return mark + text;
  // Letters stay as they are, as in "1st". Nobody takes them for a part of a number.
  return letters.map(letter => (DIGIT.test(letter) ? table[letter] : letter)).join('');
}

/** The text of a run of the document model, with raised and lowered digits as signs of their own. */
export function plainText({ x = '', sup, sub }) {
  if (sup) return inSigns(x, RAISED, '^');
  return sub && !WORD.test(x) ? inSigns(x, LOWERED, '_') : x;
}
