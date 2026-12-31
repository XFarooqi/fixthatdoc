'use strict';
// A layer over the page on which new items are drawn with a pointer.
const DC = window.DC;
const { el } = DC;
const E = (DC.pdfEdit ||= {});

const AREAS = ['text', 'cover', 'pick']; // tools that mark an area with a frame
const FRAME = { stroke: '#0f7a75', width: 1.5 };

E.DrawLayer = class {
  /**
   * lookOf(tool): colours and so on of the next item. ondrawn({ tool, item, at, isMoved }): item is what was drawn, in points
   * of the page, `at` where the pointer went down, and isMoved is false when the page was only tapped.
   */
  constructor(board, { lookOf, ondrawn }) {
    Object.assign(this, { board, lookOf, ondrawn, tool: 'select' });
    this.node = el('div', {
      class: 'pe-ink',
      hidden: true,
      onpointerdown: event => this.start(event),
    });
    board.stage.frame.append(this.node);
  }

  use(tool) {
    this.tool = tool;
    this.node.hidden = tool === 'select';
  }

  start(event) {
    const { tool } = this;
    const page = this.board.sizeNow;
    const onPage = ([x, y], frame) => [
      DC.clamp(x / frame.width, 0, 1) * page.w,
      DC.clamp(y / frame.height, 0, 1) * page.h,
    ];
    const itemOf = (points, latest, frame) =>
      this.itemFrom(
        tool,
        points.map(point => onPage(point, frame)),
        { isStraight: latest.shiftKey, pixel: page.w / frame.width },
      );
    E.track(this.node, event, {
      move: (points, latest, frame) =>
        this.show(tool, itemOf(points, latest, frame), page.w / frame.width),
      end: (points, latest, isMoved, frame) => {
        this.node.replaceChildren();
        if (latest.type === 'pointercancel') return;
        const at = onPage(points[0], frame);
        this.ondrawn({ tool, item: itemOf(points, latest, frame), at, isMoved });
      },
    });
  }

  /** pixel: the size of a pixel of the screen in points. */
  itemFrom(tool, points, { isStraight, pixel }) {
    const look = this.lookOf(tool) || {};
    if (tool === 'pen') {
      const stroke = E.thin(points, 0.35 * pixel);
      return { type: tool, ...look, ...E.boxed([stroke], (look.width || 2) / 2) };
    }
    const [from] = points;
    const to = points.at(-1);
    if (tool === 'line' || tool === 'arrow') {
      const end = E.straight(from, to, isStraight);
      return { ...E.setEnds({ type: tool }, from, end, 1, 1), ...look };
    }
    return {
      type: tool,
      ...look,
      x: Math.min(from[0], to[0]),
      y: Math.min(from[1], to[1]),
      w: Math.abs(from[0] - to[0]),
      h: Math.abs(from[1] - to[1]),
    };
  }

  /** Shows what would be drawn if the pointer were lifted now. */
  show(tool, item, pixel) {
    const { w: width, h: height } = this.board.sizeNow;
    const parts = AREAS.includes(tool) ? [frameOf(item, pixel)] : E.shape(item, item.w, item.h);
    const group = E.svgEl('g', { transform: `translate(${item.x} ${item.y})` });
    group.append(...E.svgParts(parts, item.opacity ?? 1));
    const svg = E.svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: `t-${tool}` });
    svg.append(group);
    this.node.replaceChildren(svg);
  }
};

function frameOf({ w, h }, pixel) {
  const d = [['M', 0, 0], ['L', w, 0], ['L', w, h], ['L', 0, h], ['Z']];
  return { d, stroke: FRAME.stroke, width: FRAME.width * pixel };
}
