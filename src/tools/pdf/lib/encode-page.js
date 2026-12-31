'use strict';
// Pages as picture files.
const DC = window.DC;
const P = (DC.pdf ||= {});

/** The image engine writes the resolution into the file, and works where the browser cannot write a format. */
P.encodePage = (canvas, kind, quality, dpi) =>
  DC.img.encode(canvas, kind, { quality, dpi, background: '#ffffff' });
