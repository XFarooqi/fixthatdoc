"""Judges the results of cases/pictures.mjs. Usage: pictures.py <samples> <results> [<words in the name of a case>]"""

import json
import re
import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, check, draw, equal, near, run_checks, text_of

TWELVE = SAMPLES / 'twelve.pdf'
RED, GREEN, ORANGE = (0, 1), (1, 0), (0, 2)  # (the strongest part of a colour, the weakest)


def pixels(image):
    """An image as it looks on white paper."""
    image = image.convert('RGBA')
    paper = Image.new('RGBA', image.size, 'white')
    paper.alpha_composite(image)
    return np.asarray(paper.convert('RGB')).astype(int)


def is_like(picture, page, reach, what):
    """The picture shows the page. reach: the average difference of the colours that is allowed, of 255."""
    near(picture.shape[:2], page.shape[:2], 1, f'size of {what}')
    height, width = (min(sides) for sides in zip(picture.shape[:2], page.shape[:2], strict=True))
    difference = np.abs(picture[:height, :width] - page[:height, :width].astype(int)).mean()
    assert difference < reach, f'{what} looks different: {difference:.1f}'


# ---------- PDF to image


@check('pages become JPG files')
def _(result):
    pages = draw(TWELVE, dpi=96)
    for file, number in zip(result.files, (1, 4, 5, 6), strict=True):
        image = Image.open(file)
        equal((image.format, file.stem), ('JPEG', f'twelve-{number:02}'), 'format and name')
        equal(tuple(round(value) for value in image.info['dpi']), (96, 96), 'resolution')
        is_like(pixels(image), pages[number - 1], 2, f'page {number}')


@check('a page becomes a PNG file')
def _(result):
    image = Image.open(result.file)
    equal(image.format, 'PNG', 'format')
    is_like(pixels(image), draw(SAMPLES / 'colour.pdf', 'mupdf')[0], 6, 'the page')


@check('a page becomes a WebP file')
def _(result):
    image = Image.open(result.file)
    equal(image.format, 'WEBP', 'format')
    is_like(pixels(image), draw(SAMPLES / 'colour.pdf', 'mupdf', 150)[0], 6, 'the page')


@check('printing colours look the same in a picture')
def _(result):
    # Every program turns inks into light in its own way, so this only finds colours that are turned around.
    is_like(pixels(Image.open(result.file)), draw(SAMPLES / 'inks.pdf', 'mupdf')[0], 16, 'the page')


# ---------- Extract images


def picture_on(page):
    """The place of the picture on a page and what is drawn there, enlarged to its real number of pixels."""
    (about,) = [info for info in page.get_image_info() if info['width'] >= 80]
    place = pymupdf.Rect(about['bbox'])
    sizes = pymupdf.Matrix(about['width'] / place.width, about['height'] / place.height)
    drawn = page.get_pixmap(matrix=sizes, clip=place, alpha=False)
    rows = np.frombuffer(drawn.samples, 'uint8').reshape(drawn.height, drawn.width, 3)
    return (about['width'], about['height']), rows


def pages_with_new_pictures(pages):
    """A picture that several pages show comes out once, for the first of them."""
    known, numbers = set(), []
    for number, page in enumerate(pages, 1):
        shown = {info['xref'] for info in page.get_image_info(xrefs=True)}
        if 0 in shown or shown - known:  # 0: a picture inside the instructions, which has no number
            numbers.append(number)
        known |= shown
    return numbers


@check('every kind of picture comes out')
def _(result):
    titles = json.loads((SAMPLES / 'pictures.titles.json').read_text())
    pages = pymupdf.open(SAMPLES / 'pictures.pdf')
    seen = {int(re.search(r'-p(\d+)-', file.stem)[1]): file for file in result.files}
    equal(sorted(seen), pages_with_new_pictures(pages), 'pages with a picture')
    wrong = []
    for number, title in enumerate(titles, 1):
        if number not in seen or 'stencil' in title or title == 'measured colours':
            continue  # a stencil has no colour of its own, and no two programs agree about such measured colours
        size, wanted = picture_on(pages[number - 1])
        image = Image.open(seen[number])
        if image.size != size:
            wrong.append((title, image.size))
        elif is_straight(title):
            height, width = wanted.shape[:2]
            got = pixels(image.resize((width, height)))
            difference = np.abs(got - wanted).mean()
            if difference > 14:
                wrong.append((title, round(difference)))
    equal(wrong, [], 'pictures that look different')


def is_straight(title):
    """Pictures come out as they are stored, not as the page turns them."""
    return title not in ('mirrored', 'upside down', 'on its side', 'slanted')


@check('the original JPG file comes out')
def _(result):
    with pikepdf.open(SAMPLES / 'colour.pdf') as pdf:
        stored = [part for part in pdf.objects if isinstance(part, pikepdf.Stream)]
        pictures = [part for part in stored if part.get('/Subtype') == '/Image']
        sizes = sorted((int(picture.Width), int(picture.Height)) for picture in pictures)
        jpegs = [
            picture.read_raw_bytes()
            for picture in pictures
            if picture.get('/Filter') == '/DCTDecode'
        ]
    equal(sorted(Image.open(file).size for file in result.files), sizes, 'sizes')
    found = [file.read_bytes() for file in result.files if file.suffix == '.jpg']
    assert jpegs[0] in found, 'the JPG file was packed again'


# ---------- Compare PDF


def report(result):
    return result.files[1].read_text()


def share_of(sheet, words, colour):
    """How much of the place behind some words has a colour."""
    page = pymupdf.open(sheet[0])[sheet[1]]
    parts = []
    for place in page.search_for(words):
        drawn = page.get_pixmap(dpi=144, clip=place, alpha=False)
        rows = np.frombuffer(drawn.samples, 'uint8').reshape(-1, 3).astype(int)
        strongest, weakest = colour
        parts.append((rows[:, strongest] - rows[:, weakest] > 25).mean())
    assert parts, f'"{words}" is not on sheet {sheet[1] + 1}'
    return max(parts)


@check('changed words and drawings are marked')
def _(result):
    lines = [line.strip() for line in report(result).splitlines() if line.strip()]
    wanted = [
        'Old version: twelve.pdf',
        'New version: twelve-new.pdf',
        '3 pages with changes. Words removed: 2. Words added: 6. Areas that look different: 1.',
        'Old page 2, new page 2',
        'removed: some words',
        'added: A new sentence was added here.',
        'Old page 3, new page 3',
        '1 area looks different',
        'Old page 10 (not in the new version)',
    ]
    equal(lines, wanted, 'list of changes')
    sheets = result.files[0]
    equal(len(text_of(sheets)), 3, 'sheets')
    assert share_of((sheets, 0), 'some words', RED) > 0.6
    assert share_of((sheets, 0), 'new sentence', GREEN) > 0.6
    assert share_of((sheets, 0), 'heading', RED) < 0.1
    third = draw(sheets)[1].astype(int)
    left, right = np.array_split(third, 2, axis=1)
    orange = [(half[:, :, 0] - half[:, :, 2] > 150).sum() for half in (left, right)]
    assert min(orange) > 50, f'no frames around the new drawing: {orange}'


@check('only words are compared')
def _(result):
    assert '2 pages with changes. Words removed: 2. Words added: 6.' in report(result)
    assert 'looks different' not in report(result), report(result)
    equal(len(text_of(result.files[0])), 2, 'sheets')


@check('only looks are compared')
def _(result):
    text = report(result)
    changed = re.findall(r'^Old page (\d+)', text, re.MULTILINE)
    equal(changed, ['2', '3', '10'], 'pages that look different')
    assert not re.search(r'^  (removed|added|changed):', text, re.MULTILINE), text
    equal(len(text_of(result.files[0])), 12, 'sheets')


@check('equal files have no differences')
def _(result):
    assert 'No differences found' in result.file.read_text()


run_checks()
