// Pictures that float beside the text. A float is { img, w, h, x, y, alignX, alignY, relX, relY, behind }: relX and relY say what the
// place is measured from ('page', 'column', 'margin', 'paragraph', 'line'), and alignX or alignY can stand in for x or y.

/** Where something of this size begins, in a room that begins at `start`. */
function alignedAt(align, start, room, size) {
  if (align === 'center') return start + (room - size) / 2;
  if (align === 'right' || align === 'bottom') return start + (room - size);
  return start;
}

/** A place where at least a part of the picture is on the paper. */
function onPaper(place, size, length) {
  if (place + size > 0 && place < length) return place;
  return Math.max(0, Math.min(place, length - size));
}

function placeFloat({ float, x: textX, y: textY }, { paper, w, h }) {
  const { relX, relY, alignX, alignY } = float;
  const followsText = /^(paragraph|line)$/.test(relY);
  const [startX, roomX] = relX === 'page' ? [0, w] : [paper.ml, w - paper.ml - paper.mr];
  const [startY, roomY] = relY === 'page' ? [0, h] : [paper.mt, h - paper.mt - paper.mb];
  const fromX = relX === 'column' ? textX : startX;
  const fromY = followsText ? textY : startY;
  const x = alignX ? alignedAt(alignX, fromX, roomX, float.w) : fromX + (float.x || 0);
  let y = alignY ? alignedAt(alignY, fromY, roomY, float.h) : fromY + (float.y || 0);
  // Like in Word, a picture beside the last lines of a page moves up as far as it has to.
  if (followsText && y + float.h > h) y = Math.max(0, h - float.h);
  const place = { x: onPaper(x, float.w, w), y: onPaper(y, float.h, h) };
  return { k: 'img', ...place, w: float.w, h: float.h, img: float.img };
}

/** Puts the floating pictures at their places on the page. Those behind the text are drawn first. */
export function placeFloats(page) {
  const behind = [];
  const others = [];
  for (const item of page.items) {
    if (item.k !== 'float') others.push(item);
    else (item.float.behind ? behind : others).push(placeFloat(item, page));
  }
  page.items = behind.concat(others);
}
