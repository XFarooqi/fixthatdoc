// Diagrams of Word and PowerPoint (SmartArt).
import { all, kid } from './xmlzip.js';

/** The texts in the boxes of a diagram, from the part of the file that holds its data. */
function textsOf(data) {
  const texts = all(data, 'pt').map(point =>
    all(kid(point, 't'), 'p')
      .map(line =>
        all(line, 't')
          .map(part => part.textContent)
          .join(''),
      )
      .join(' ')
      .trim(),
  );
  return texts.filter(Boolean);
}

/** What stands in the place of a diagram that cannot be drawn, so that its texts are not lost. */
export function diagramLabel(data) {
  const texts = textsOf(data);
  return texts.length ? `[diagram: ${texts.join(' | ')}]` : '[diagram]';
}
