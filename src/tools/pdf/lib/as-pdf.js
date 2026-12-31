'use strict';
// PDF files and pictures, all as PDF.
const DC = window.DC;
const P = (DC.pdf ||= {});

/** Any accepted file as PDF bytes. Pictures become one page of the given paper, turned to fit, never enlarged past 96 dpi. */
async function asPdf(f, ctx, paper = P.PAPER.a4) {
  if (f.kind === 'pdf') return P.openToChange(f, ctx);
  const im = await P.picture(f);
  const land = im.width > im.height;
  const [W, H] = land
    ? [Math.max(...paper), Math.min(...paper)]
    : [Math.min(...paper), Math.max(...paper)];
  const m = 18;
  const s = Math.min((W - 2 * m) / im.width, (H - 2 * m) / im.height, 0.75);
  const w = im.width * s;
  const h = im.height * s;
  return P.imagesToPdf(
    {
      pages: [
        {
          [im.kind === 'png' ? 'png' : 'jpeg']: im.bytes,
          ptW: W,
          ptH: H,
          left: (W - w) / 2,
          bottom: (H - h) / 2,
          width: w,
          height: h,
        },
      ],
    },
    null,
    { signal: ctx.signal },
  );
}
P.asPdf = asPdf;
