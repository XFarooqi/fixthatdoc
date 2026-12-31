// What fonts tell about a word that was taken out. The word is the first text in the font, so the tables of the font
// begin with its letters. The samples come from samples/fonts.py. checks/fonts.py reads every table of every font.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { samples } from '../../lib/browser.mjs';

const boxesOf = file =>
  JSON.parse(readFileSync(join(samples, `font_${file}.boxes.json`), 'utf8')).secret;

const cover = (name, file, more = {}) => ({
  name,
  tool: 'redact-pdf',
  files: [`font_${file}.pdf`],
  options: { rects: boxesOf(file) },
  never: [/font/i],
  ...more,
});

/** Every kind of font, and the files that common programs write. */
const rebuilt = {
  truetype_first_use: 'TrueType, codes in the order of first use',
  truetype_win_ansi: 'TrueType with the usual codes, and widths only for used letters',
  type0_first_use: 'two bytes for a letter, glyphs in the order of first use',
  type0_full_numbers: 'two bytes for a letter, glyphs with the numbers of the full font',
  type0_with_map: 'two bytes for a letter, and a table from the codes to the glyphs',
  one_file_for_two_fonts: 'a font file that two fonts share',
  cff_names: 'PostScript outlines with names of letters',
  cff_numbers: 'PostScript outlines with numbers, and a list of them',
  cff_subroutines: 'PostScript outlines that use subroutines',
  opentype: 'an OpenType file',
  type1: 'a Type 1 font',
  type3: 'a font of drawings',
  two_pages: 'a font that a page without a box uses as well',
  in_a_form: 'a font that is only used in a piece of page',
  in_a_field: 'the font of a covered form field',
  libreoffice: 'a file made by LibreOffice',
  libreoffice_opentype: 'a file made by LibreOffice with an OpenType font',
  cairo: 'a file made by Cairo',
  cairo_opentype: 'a file made by Cairo with PostScript outlines',
  cairo_type1: 'a file made by Cairo with a Type 1 font',
  pymupdf: 'a file made by PyMuPDF with small fonts',
  pymupdf_html: 'a page that PyMuPDF laid out from HTML',
  reportlab: 'a file made by reportlab with Cyrillic letters',
  parts_truetype: 'accented letters made of others, TrueType',
  parts_cff: 'accented letters made of others, PostScript outlines',
  parts_type1: 'accented letters made of others, Type 1',
  drawn_with_text: 'a font of drawings that show letters of another font',
};

/** Fonts that cannot be rebuilt. The user has to know that. */
const kept = [
  cover('a font for typing keeps its letters, and the user is told', 'font_for_typing', {
    notes: [
      /^The font "Sample" could not be cleaned, because form fields need all letters for typing\. Its letters may still give hints about removed words\. To be sure, print this PDF to a new PDF file, and redact that one\.$/,
    ],
    never: [],
  }),
  cover('a damaged font stays, the other one is rebuilt, and the user is told', 'damaged', {
    notes: [
      /^The font "Sample" could not be cleaned, because the data is damaged or of a rare kind\./,
    ],
    never: [],
  }),
  cover('a font with codes from a public table stays, and the user is told', 'public_table', {
    notes: [
      /^The font "Sample" could not be cleaned, because a table of characters is not in the file\./,
    ],
    never: [],
  }),
];

export default [...Object.entries(rebuilt).map(([file, name]) => cover(name, file)), ...kept];
