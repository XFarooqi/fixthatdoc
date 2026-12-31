"""Judges the results of cases/arrange.mjs. Usage: arrange.py <samples> <results> [<words in the name of a case>]"""

import re
import sys
from itertools import pairwise
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    check,
    draw,
    equal,
    near,
    run_checks,
    sizes_of,
    text_of,
    words_of,
)

A4, A4_ACROSS = (595, 842), (842, 595)
MM = 72 / 25.4


def sample(name):
    return pymupdf.open(SAMPLES / f'{name}.pdf')


def headings(path):
    """What stands on the pages: 7 for "Page 7 heading", "sheet 2" for a page of annex.pdf, None for others."""
    found = []
    for text in text_of(path):
        page, sheet = re.search(r'Page (\d+) heading', text), re.search(r'Annex (sheet \d+)', text)
        found.append(int(page[1]) if page else sheet[1] if sheet else None)
    return found


def bookmarks(path):
    return [tuple(entry[:3]) for entry in pymupdf.open(path).get_toc()]


def rotations(path):
    return [page.rotation for page in pymupdf.open(path)]


def links(page):
    """{ kind: link } of a page: 1 leads to a page, 2 to an address."""
    return {link['kind']: link for link in page.get_links()}


def fields(path):
    """The names of the fields on every page."""
    return [[field.field_name for field in page.widgets()] for page in pymupdf.open(path)]


def ink(picture):
    """The edges of what is drawn: left, top, right, bottom, in pixels."""
    rows, columns = np.nonzero(picture.min(axis=2) < 200)
    return columns.min(), rows.min(), columns.max() + 1, rows.max() + 1


def difference(one, other):
    """How different two pictures are on average. The second one gets the size of the first."""
    height, width = one.shape[:2]
    rows = np.arange(height) * other.shape[0] // height
    columns = np.arange(width) * other.shape[1] // width
    return np.abs(one.astype(int) - other[rows][:, columns]).mean()


# ---------- merge


@check('merged files keep their bookmarks and links')
def _(result):
    equal(headings(result.file), [1, 2, 3, 7, 'sheet 1', 'sheet 2', 'sheet 3', None], 'pages')
    wanted = [
        (1, 'twelve', 1),
        (2, 'Part one', 1),
        (3, 'Section A', 2),
        (2, 'Part two', 4),
        (1, 'annex', 5),
        (1, 'photo', 8),
    ]
    equal(bookmarks(result.file), wanted, 'bookmarks')
    document = pymupdf.open(result.file)
    to = links(document[0])
    equal(sorted(to), [1, 2], 'links')
    equal(to[1]['page'], 3, 'the link leads to page 7, which is the fourth now')
    ((number, *_),) = document[7].get_images(full=True)
    stored = document.extract_image(number)['image']
    assert stored == (SAMPLES / 'photo.jpg').read_bytes(), 'the photo was packed again'
    assert document[7].rect.width > document[7].rect.height, 'a wide photo needs a wide page'


@check('merged forms keep all their fields')
def _(result):
    places = [len(names) for names in fields(SAMPLES / 'form.pdf')]
    equal([len(names) for names in fields(result.file)], places * 2, 'places of fields')
    names = [name for page in fields(result.file) for name in page]
    assert {'person.name', 'person.name_2'} <= set(names), names
    with pikepdf.open(result.file) as pdf:
        values = {str(field.T): str(field.get('/V', '')) for field in pdf.Root.AcroForm.Fields}
    equal((values['colour'], values['colour_2']), ('/Off', '/green'), 'both answers')


@check('merged fields stay in their groups')
def _(result):
    first, second = fields(result.file)
    equal(sorted(first), ['person.name', 'person.town'], 'fields of the first file')
    groups = {name.split('.')[0] for name in second}
    assert len(groups) == 1 and groups != {'person'}, f'fields of the second file: {second}'
    equal(sorted(name.split('.')[1] for name in second), ['name', 'town'], 'their own names')


@check('every merged file starts on the front of a sheet')
def _(result):
    document = pymupdf.open(result.file)
    equal(
        [bool(page.get_text().strip()) for page in document],
        [True] * 3 + [False] + [True] * 3,
        'pages with words',
    )
    equal(document.embfile_get('data.txt'), b'attached text', 'attached file')
    first = document[4].get_text()
    assert 'visible layer' in first and 'hidden layer' not in first, first
    equal(len(document.get_ocgs()), 2, 'layers')
    equal(bookmarks(result.file), [], 'bookmarks that nobody wanted')


# ---------- split, extract, remove


def is_page(part):
    return isinstance(part, pikepdf.Dictionary) and part.get('/Type') == '/Page'


@check('a file is split into ranges, also backwards')
def _(result):
    equal([headings(file) for file in result.files], [[1, 2, 3], [5], [12, 11, 10]], 'pages')


@check('a file is split after every five pages')
def _(result):
    wanted = [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10], [11, 12]]
    equal([headings(file) for file in result.files], wanted, 'pages')


@check('every page becomes a file')
def _(result):
    equal([headings(file) for file in result.files], [[number] for number in range(1, 13)], 'pages')
    before = SAMPLES / 'twelve.pdf'
    equal([rotations(file)[0] for file in result.files], rotations(before), 'rotations')
    equal([sizes_of(file)[0] for file in result.files], sizes_of(before), 'sizes')
    assert b'heading' not in result.files[0].read_bytes()
    with pikepdf.open(result.files[0]) as pdf:
        pages = [part for part in pdf.objects if is_page(part)]
        equal(len(pages), 1, 'pages in the file, also those that nobody sees')


@check('parts stay below a size')
def _(result):
    limit = 20_000  # a form that counts in thousands has to accept the files, too
    sizes = [file.stat().st_size for file in result.files]
    assert max(sizes) <= limit, sizes
    assert min(sizes[:-1]) > limit * 0.8, f'parts that are half empty: {sizes}'
    sheets = [heading for file in result.files for heading in headings(file)]
    equal(sheets, [f'sheet {number}' for number in range(1, 301)], 'pages')


@check('pages are extracted in the order that was typed')
def _(result):
    equal(headings(result.file), [8, 1, 2], 'pages')


@check('every extracted page gets a file')
def _(result):
    equal([headings(file) for file in result.files], [[4], [6]], 'pages')


@check('pages are removed with their bookmarks')
def _(result):
    equal(headings(result.file), [1, 3, 5, 7, 9, 11], 'pages')
    wanted = [(1, 'Part one', 1), (2, 'Section B', 3), (1, 'Part two', 4), (2, 'Section C', 5)]
    equal(bookmarks(result.file), wanted, 'bookmarks')
    equal(links(pymupdf.open(result.file)[0])[1]['page'], 3, 'the link still leads to page 7')


# ---------- organise, rotate


@check('pages of several files are put in order and turned')
def _(result):
    equal(headings(result.file), ['sheet 3', 5, None, 1, 1, None], 'pages')
    equal(rotations(result.file), [0, 180, 0, 0, 180, 0], 'rotations')
    equal(sizes_of(result.file)[2], A4, 'the blank page is as large as the one before it')
    document = pymupdf.open(result.file)
    assert not document[2].get_text() and not document[2].get_images(), 'the page is not blank'
    ((_, mask, *_),) = document[5].get_images(full=True)
    assert mask, 'the signature is not see-through any more'


@check('without a plan all pages stay in their order')
def _(result):
    equal(headings(result.file), ['sheet 1', 'sheet 2', 'sheet 3', *range(1, 13)], 'pages')


@check('all pages are turned')
def _(result):
    twelve, annex = result.files
    equal(rotations(twelve), [90] * 4 + [180] + [90] * 7, 'rotations')
    equal(rotations(annex), [90] * 3, 'rotations of the second file')
    equal(bookmarks(twelve), bookmarks(SAMPLES / 'twelve.pdf'), 'bookmarks')


@check('only pages that stand upright are turned')
def _(result):
    # Page 5 is turned, so it lies across when it is shown. Page 4 was turned by hand.
    wanted = [270, 270, 270, 180, 90, 270, 270, 0, 270, 270, 270, 270]
    equal(rotations(result.file), wanted, 'rotations')


# ---------- crop


@check('a frame cuts all pages alike')
def _(result):
    before = sizes_of(SAMPLES / 'twelve.pdf')
    wanted = [(width * 0.5, height * 0.4) for width, height in before]
    near(sizes_of(result.file), wanted, 0.6, 'sizes')
    dpi = 144
    pages = zip(draw(SAMPLES / 'twelve.pdf', dpi=dpi), draw(result.file, dpi=dpi), strict=True)
    for number, (whole, part) in enumerate(pages, 1):
        height, width = whole.shape[:2]
        top, left = round(height * 0.2), round(width * 0.1)
        wanted = whole[top : top + part.shape[0], left : left + part.shape[1]]
        assert difference(part, wanted) < 2.5, f'page {number} shows another part'


@check('pages are cropped to what is on them')
def _(result):
    margin = 5 * MM
    for number, page in enumerate(draw(result.file), 1):
        height, width = page.shape[:2]
        left, top, right, bottom = ink(page)
        margins = (left, top, width - right, height - bottom)
        near(margins, [margin] * 4, 2.5, f'margins of page {number}')


# ---------- sheets


def words_on(path):
    return sorted(word for text in text_of(path) for word in text.split())


@check('four pages go on a sheet')
def _(result):
    equal(words_on(result.file), words_on(SAMPLES / 'twelve.pdf'), 'words')
    sheets = [re.findall(r'Page (\d+) heading', text) for text in text_of(result.file)]
    wanted = [['1', '2', '3', '4'], ['5', '6', '7', '8'], ['9', '10', '11', '12']]
    equal([sorted(sheet, key=int) for sheet in sheets], wanted, 'pages on the sheets')
    equal([page for _, _, page in bookmarks(result.file)], [1, 1, 2, 2, 3], 'bookmarks')


@check('the values of a form are printed on the sheets')
def _(result):
    first = text_of(result.file)[0]
    assert 'kept value' in first and 'LOCKED 77' in first, first
    equal(fields(result.file), [[], []], 'fields')


@check('sheets are filled from the right and downwards')
def _(result):
    equal(sorted(sizes_of(result.file)[0]), [612, 792], 'size of a letter')
    width = sizes_of(result.file)[0][0]
    words = words_of(result.file)[0]
    corner = {}
    for (before, *_), (word, left, top, *_) in pairwise(words):
        if before == 'Page' and word.isdigit():
            corner[int(word)] = (left, top)
    assert corner[1][0] > width / 2, 'the first page stands on the right'
    assert corner[2][1] > corner[1][1] and abs(corner[2][0] - corner[1][0]) < 60, corner


@check('a booklet can be folded')
def _(result):
    middle = sizes_of(result.file)[0][0] / 2
    sides = [
        {word: left > middle for word, left, *_ in page if word.isdigit()}
        for page in words_of(result.file)
    ]
    equal(sides, [{'1': True}, {'2': False, '3': True}], 'which page stands on the right')


@check('a value that no font can draw is named')
def _(result):
    text = text_of(result.file)[0]
    assert 'Fresh serif words' in text and 'Old words' not in text, text
    ((width, height),) = sizes_of(result.file)
    assert width > height, 'this is no sheet for two pages'
    equal([name for page in fields(result.file) for name in page], [], 'fields')


# ---------- resize


@check('pages go to other paper with their links')
def _(result):
    before = SAMPLES / 'twelve.pdf'
    equal(words_on(result.file), words_on(before), 'words')
    wanted = [(792, 612) if width > height else (612, 792) for width, height in sizes_of(before)]
    equal(sizes_of(result.file), wanted, 'sizes')
    document = pymupdf.open(result.file)
    link = links(document[0])[1]
    words = document[0].search_for('Body text number')[0]
    assert abs(link['from'] & words) > 0.9 * abs(words), 'the link does not cover its words'
    heading = document[6].search_for('Page 7 heading')[0]
    near(link['to'].y, heading.y0, 8, 'where the link leads to on page 7')
    for number in (4, 5, 6):
        left, top, *_ = ink(draw(result.file)[number - 1])
        assert min(left, top) >= 10 * MM - 1, f'margin of page {number}'


@check('forms go to smaller paper')
def _(result):
    before = SAMPLES / 'form.pdf'
    sizes = sizes_of(result.file)
    near(sizes[:2], [(420, 595), (595, 420)], 1, 'sizes')
    equal(fields(result.file), fields(before), 'fields')
    large, small = draw(before, 'mupdf', 120), draw(result.file, 'mupdf', 120)
    for number in (0, 1):
        assert difference(small[number], large[number]) < 6, f'page {number + 1} looks different'


@check('patterns and gradients go to larger paper')
def _(result):
    near(sizes_of(result.file), [(420 * MM, 700 * MM)], 1, 'size')
    for program in ('poppler', 'mupdf'):
        (large,), (small,) = draw(result.file, program, 36), draw(SAMPLES / 'colour.pdf', program)
        height = round(small.shape[0] * large.shape[1] / small.shape[1])
        top = (large.shape[0] - height) // 2
        inside = large[top : top + height]
        assert difference(inside, small) < 6, f'{difference(inside, small):.1f} in {program}'


@check('pages that are not scaled are cut off')
def _(result):
    near(sizes_of(result.file)[0], (420, 595), 1, 'size')
    old, new = (
        pymupdf.open(path)[0].search_for('compare')[0]
        for path in (SAMPLES / 'twelve.pdf', result.file)
    )
    near(new.height, old.height, 0.2, 'size of the letters')


run_checks()
