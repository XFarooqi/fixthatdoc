"""Judges the results of cases/signatures.mjs. Usage: signatures.py <samples> <results> [<words in a name>]"""

import sys
from pathlib import Path

import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from places import (
    PROGRAMS,
    SAMPLES,
    check,
    draw,
    equal,
    keeps_its_pages,
    near,
    place_of,
    run_checks,
    text_of,
)

DPI = 144


def pictures_in(path):
    with pikepdf.open(path) as pdf:
        streams = [part for part in pdf.objects if isinstance(part, pikepdf.Stream)]
        return [int(part.Width) for part in streams if part.get('/Subtype') == '/Image']


@check('a drawn signature is on all pages, the date on some')
def _(result):
    keeps_its_pages(result.file, 'every-page.pdf')
    first = None
    for number, page in enumerate(draw(result.file, 'mupdf', DPI), 1):
        left, top, right, bottom = place_of(page, '#1b2a6b', (0.55, 0.8, 1, 1), 50)
        size = ((right - left) * page.shape[1], (bottom - top) * page.shape[0])
        first = first or size
        near(size, first, 3, f'size on page {number}')
        near((left + right) / 2, 0.75, 0.012, f'middle on page {number}')
    dated = [number for number, text in enumerate(text_of(result.file), 1) if '2026' in text]
    equal(dated, [2, 3, 4], 'pages with the date')
    equal(pictures_in(result.file), pictures_in(SAMPLES / 'every-page.pdf'), 'pictures')
    strokes = [path for path in pymupdf.open(result.file)[0].get_drawings() if path.get('color')]
    assert strokes, 'the signature has no lines'


@check('a picture of a signature')
def _(result):
    for program in PROGRAMS:
        page = draw(result.file, program, DPI)[0]
        left, _, right, _ = place_of(page, '#0a1478', reach=50)
        # The line in the picture of 300 pixels goes from 8 to 292.
        near((left, right), (0.5 + 0.3 * 8 / 300, 0.5 + 0.3 * 292 / 300), 0.012, program)


@check('a file with a digital signature is signed with a warning')
def _(result):
    place_of(draw(result.file)[0], '#1b2a6b', (0.55, 0.8, 1, 1), 50)


@check('a picture on 300 pages is stored once')
def _(result):
    equal(pictures_in(result.file).count(300), 2, 'the picture and its transparency')
    more = result.file.stat().st_size - (SAMPLES / 'long.pdf').stat().st_size
    assert more < 120_000, f'300 pages grew by {more} bytes'
    place_of(draw(result.file, 'mupdf')[299], '#0a1478', reach=50)


run_checks()
