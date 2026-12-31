"""
Checks the fonts of the files in cases/fonts.mjs: no table of a font may tell about the word that was taken out, and
everything else looks and reads as before.
Usage: fonts.py <samples folder> <results folder> [words in the name of the case]
"""

import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, boxes_of, changed_pixels, check, equal, run_checks, text_of, traces
from font_letters import names_of, problems_of

SECRET = 'Vorquam Zeltix'
REST = 'The claim is settled in time and a letter follows. All others may read the file.'
ACCENTED = ('Žörvàq Ëltîx', 'Crème brûlée après midi, déjà vu Über den Höhen')
CYRILLIC = ('Жорвакс Эльтиц', 'Дело решено в срок и письмо отправлено')

# What each file shows: the covered word, and the text of every page that stays.
FILES = {
    'TrueType, codes in the order of first use': 'truetype_first_use',
    'TrueType with the usual codes, and widths only for used letters': 'truetype_win_ansi',
    'two bytes for a letter, glyphs in the order of first use': 'type0_first_use',
    'two bytes for a letter, glyphs with the numbers of the full font': 'type0_full_numbers',
    'two bytes for a letter, and a table from the codes to the glyphs': 'type0_with_map',
    'a font file that two fonts share': 'one_file_for_two_fonts',
    'PostScript outlines with names of letters': 'cff_names',
    'PostScript outlines with numbers, and a list of them': 'cff_numbers',
    'PostScript outlines that use subroutines': 'cff_subroutines',
    'an OpenType file': 'opentype',
    'a Type 1 font': 'type1',
    'a font of drawings': 'type3',
    'a font that a page without a box uses as well': 'two_pages',
    'a font that is only used in a piece of page': 'in_a_form',
    'the font of a covered form field': 'in_a_field',
    'a file made by LibreOffice': 'libreoffice',
    'a file made by LibreOffice with an OpenType font': 'libreoffice_opentype',
    'a file made by Cairo': 'cairo',
    'a file made by Cairo with PostScript outlines': 'cairo_opentype',
    'a file made by Cairo with a Type 1 font': 'cairo_type1',
    'a file made by PyMuPDF with small fonts': 'pymupdf',
    'a page that PyMuPDF laid out from HTML': 'pymupdf_html',
    'a file made by reportlab with Cyrillic letters': 'reportlab',
    'accented letters made of others, TrueType': 'parts_truetype',
    'accented letters made of others, PostScript outlines': 'parts_cff',
    'accented letters made of others, Type 1': 'parts_type1',
    'a font of drawings that show letters of another font': 'drawn_with_text',
}
TEXTS = {
    'one_file_for_two_fonts': (SECRET, REST + ' żół'),
    'two_pages': (SECRET, REST, 'Second page with a box for the job'),
    'in_a_field': (SECRET, 'The claim is settled in time and a letter follows.'),
    'reportlab': CYRILLIC,
    'parts_truetype': ACCENTED,
    'parts_cff': ACCENTED,
    'parts_type1': ACCENTED,
}


def looks_and_reads_as_before(result, file, secret, *pages):
    sample = f'font_{file}'
    original = SAMPLES / f'{sample}.pdf'
    assert secret in text_of(original)[0], 'the sample does not show the word'
    for program in ('poppler', 'mupdf'):
        equal(text_of(result.file, program), list(pages), f'text in {program}')
    boxes = boxes_of(sample, 'secret')
    changed = changed_pixels(original, result.file, boxes)
    # Poppler rounds the places of letters in another way when the largest letter of a font is gone.
    changed = {page: count for page, count in changed.items() if page[0] != 'poppler'}
    changed |= changed_pixels(original, result.file, boxes, is_rough=True)
    equal(changed, {}, 'other pixels')
    equal(traces(result.file, [secret]), [], 'the word')
    report = subprocess.run(
        ['qpdf', '--check', str(result.file)], check=False, capture_output=True, text=True
    )
    equal(report.returncode, 0, report.stdout + report.stderr)


def prefixes(path):
    return {name.split('+')[0] for name in names_of(path) if '+' in name}


for title, file in FILES.items():

    @check(title)
    def _(result, file=file):
        looks_and_reads_as_before(result, file, *TEXTS.get(file, (SECRET, REST)))
        equal(problems_of(result.file), [], 'what the fonts know')
        # The first part of a name can be computed from the letters, so it has to be a new one.
        old = prefixes(SAMPLES / f'font_{file}.pdf')
        equal(prefixes(result.file) & old, set(), 'old names of fonts')
        names = names_of(result.file)
        equal(len({name.split('+')[0] for name in names}), len(names), 'different names')


@check('a font for typing keeps its letters, and the user is told')
def _(result):
    looks_and_reads_as_before(result, 'font_for_typing', SECRET, REST + ' may file')
    equal(names_of(result.file), {'ABCDEE+Sample'}, 'fonts')


@check('a damaged font stays, the other one is rebuilt, and the user is told')
def _(result):
    looks_and_reads_as_before(result, 'damaged', SECRET, REST + ' The claim is settled')
    equal(names_of(result.file), {'AAAAAB+Sample', 'AAAAAA+Sample'}, 'fonts')


@check('a font with codes from a public table stays, and the user is told')
def _(result):
    equal(text_of(result.file, 'mupdf')[1], REST, 'text of the page without a box')
    changed = changed_pixels(SAMPLES / 'font_public_table.pdf', result.file)
    assert ('mupdf', 2) not in changed and ('poppler', 2) not in changed, 'the other page changed'
    equal(names_of(result.file), {'AAAAAH+Sample'}, 'fonts')


run_checks()
