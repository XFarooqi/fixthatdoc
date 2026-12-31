"""Judges the results of cases/marks.mjs. Usage: marks.py <samples> <results> [<words in the name of a case>]"""

import math
import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from places import (
    PROGRAMS,
    SAMPLES,
    check,
    draw,
    equal,
    is_colour,
    keeps_its_pages,
    near,
    part_of,
    place_of,
    run_checks,
    text_of,
    words_on,
)

DPI = 110


def around(place, margin=0.04):
    left, top, right, bottom = place
    return (left - margin, top - margin, right + margin, bottom + margin)


def arrow_is_right(page, points):
    """The arrow goes from the lower left up to the right. points: how many points the page is wide and high."""
    width, height = points
    left, top, right, _ = place_of(page, '#0000e0', (0.05, 0.19, 0.42, 0.33))
    pixel = 72 / DPI
    near((left, right), (0.08, 0.38), 4 * pixel / width, 'ends of the arrow')
    # The head is 13.5 points long and 0.84 times as wide, so one of its corners can be above the tip.
    angle = math.atan2(0.08 * height, 0.3 * width)
    above = max(0, 13.5 * 0.42 * math.cos(angle) - 13.5 * math.sin(angle))
    near(top, 0.22 - above / height, 2 * pixel / height, 'top of the arrow')
    tip = place_of(page, '#0000e0', (0.35, 0.2, 0.4, 0.32))
    tail = place_of(page, '#0000e0', (0.07, 0.2, 0.12, 0.32))
    assert tip[3] < 0.26 < tail[1], f'the arrow points the wrong way: {tip} {tail}'


def text_is_right(page, points):
    width, height = points
    left, top, _, bottom = place_of(page, '#ff8000', (0.45, 0.69, 0.75, 0.82), 70)
    near(left, 0.5, 4.5 / width, 'left end of the text')
    near((bottom - top) * height, 0.72 * 30, 2, 'height of a capital letter')
    assert 0.72 < top < 0.72 + 15 / height, f'the text begins at {top}'


def picture_is_right(page):
    shown, _ = part_of(page, (0.55, 0.82, 0.75, 0.9))
    size = (shown.shape[1], shown.shape[0])
    photo = Image.open(SAMPLES / 'photo.jpg').convert('RGB').resize(size)
    difference = np.abs(shown.astype(int) - np.asarray(photo))[3:-3, 3:-3].mean()
    assert difference < 14, f'the picture differs by {difference:.1f}'


def items_are_right(page):
    height, width = page.shape[:2]
    points = (width * 72 / DPI, height * 72 / DPI)
    pixel = 1 / min(width, height)
    for colour, place, reach in (
        ('#d00000', (0.1, 0.08, 0.3, 0.18), 1.6),
        ('#00a000', (0.6, 0.08, 0.8, 0.18), 1.6),
        ('#e000e0', (0.1, 0.2, 0.9, 0.2), 3.6),
        ('#ffff00', (0.08, 0.78, 0.38, 0.84), 1.6),
        ('#00b0b0', (0.6, 0.23, 0.9, 0.29), 3.4),
    ):
        area = (0.55, 0.21, 0.95, 0.32) if colour == '#00b0b0' else around(place)
        near(place_of(page, colour, area), place, reach * pixel, f'place of {colour}')
    arrow_is_right(page, points)
    text_is_right(page, points)
    picture_is_right(page)
    place_of(page, '#000000', (0.085, 0.782, 0.375, 0.838))  # the new words on the yellow cover


@check('every kind of item is where it was put, on every kind of page')
def _(result):
    keeps_its_pages(result.file, 'every-page.pdf')
    with pikepdf.open(result.file) as pdf:
        streams = [part for part in pdf.objects if isinstance(part, pikepdf.Stream)]
        photo = (SAMPLES / 'photo.jpg').read_bytes()
        stored = [part for part in streams if part.get('/Subtype') == '/Image']
        assert photo in [part.read_raw_bytes() for part in stored], 'the JPEG file was changed'
    for text in text_of(result.file):
        assert {'HXH', 'Retyped', 'selectable'} <= set(text.split()), text
    for program in PROGRAMS:
        for number, page in enumerate(draw(result.file, program, DPI), 1):
            try:
                items_are_right(page)
            except AssertionError as error:
                raise AssertionError(f'page {number} in {program}: {error}') from error


@check('text is covered, marked, wrapped and aligned')
def _(result):
    keeps_its_pages(result.file, 'letter.pdf')
    page = pymupdf.open(result.file)[0]
    text = page.get_text()
    assert 'Sample Person' in text and 'Other Person' in text, text
    picture = draw(result.file, 'mupdf', 150)[0]
    left, _, right, _ = place_of(picture, '#ffe94d', reach=40)
    near((left, right), (0.11, 0.36), 0.004, 'ends of the yellow mark')
    place_of(picture, '#000000', (0.12, 0.14, 0.34, 0.157), 50)  # words under the mark stay dark
    covered, _ = part_of(picture, (0.115, 0.102, 0.4, 0.107))
    assert covered.min() > 250, 'the cover is not white'

    words = words_on(page)
    width = page.rect.width
    near(words['right'].x1 / width, 0.8, 0.004, 'end of the text on the right')
    middle = (words['centred'].x0 + words['centred'].x1) / 2
    near(middle / width, 0.65, 0.004, 'middle of the text')
    near(words['left'].x0 / width, 0.5, 0.004, 'start of the text on the left')
    assert words['box'].y0 > words['left'].y0 + 5, 'the text does not wrap'
    assert words['after'].y0 - words['box'].y0 > 20, 'the empty line is lost'
    ends = [words[word].x1 for word in ('words', 'wrap', 'this', 'little')]
    assert max(ends) <= 0.8 * width + 1, f'words outside of the box: {ends}'


@check('half transparent items have one shade')
def _(result):
    page = draw(result.file, 'mupdf', 144)[0].astype(int)
    height, width = page.shape[:2]

    def at(x, y):
        return page[int(y * height), int(x * width)]

    middle, edge = at(0.25, 0.25), at(0.106, 0.25)
    near(edge, middle, 6, 'colour of the edge')
    near(middle, (255, 128, 128), 5, 'half red')
    arrow, _ = part_of(page, (0.5, 0.2, 0.8, 0.3))
    assert arrow[:, :, 0].min() > 120, 'the arrow is darker where its parts meet'
    near(at(0.105, 0.505), (255, 255, 255), 3, 'the clear corner of the picture')
    ink = place_of(page, '#858ab8', (0.1, 0.5, 0.4, 0.585), 20)  # half of the ink colour
    assert ink[2] - ink[0] > 0.2, f'the signature is only at {ink}'


@check('a later item lies on top')
def _(result):
    for program in PROGRAMS:
        page = draw(result.file, program)[0]
        height, width = page.shape[:2]
        equal(page[int(0.3 * height), int(0.45 * width)].tolist(), [0, 0, 255], program)


@check('fields stay on top of a box, and a note says so')
def _(result):
    page = draw(result.file, 'mupdf', 144)[0]
    box, _ = part_of(page, (0.2, 0.3, 0.6, 0.35))
    red = is_colour(box, '#ff0000').mean()
    assert 0.3 < red < 0.99, f'{red:.2f} of the box is red'
    assert pymupdf.open(result.file)[0].search_for('LOCKED 77'), 'the field is lost'


@check('text that leaves the page is reported')
def _(result):
    assert 'one' in text_of(result.file)[0].split()


@check('Arabic and Urdu are joined and read from the right')
def _(result):
    text = text_of(result.file, 'mupdf')[0]
    for words in ('مرحبا بالعالم', 'یہ اردو ہے'):
        assert words in text, text
    page = draw(result.file, 'mupdf', 144)[0]
    joined, _ = part_of(page, (0.5, 0.1, 0.9, 0.16))
    columns = np.nonzero((joined.min(axis=2) < 128).any(axis=0))[0]
    # Letters that stand alone would leave a gap after nearly every one of the 12.
    gaps = int((np.diff(columns) > 3).sum())
    assert gaps <= 7, f'{gaps} gaps in the words'
    assert columns.max() > 0.95 * joined.shape[1], 'the text does not begin on the right'


@check('a signed file is changed with a warning', 'a locked file is unlocked and changed')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert not pdf.is_encrypted
    assert 'more' in text_of(result.file)[0].split()


run_checks()
