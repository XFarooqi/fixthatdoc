"""Judges the results of cases/smaller.mjs. Usage: smaller.py <samples> <results> [<words in the name of a case>]"""

import math
import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, check, draw, equal, run_checks, text_of, traces

PROGRAMS = ('poppler', 'mupdf')
DPI = 80


def likeness(one, other):
    """How alike two pages look, in decibels. Above 45 nobody sees a difference, below 20 everybody does."""
    error = ((one.astype(float) - other) ** 2).mean()
    return 99 if error == 0 else 10 * math.log10(255**2 / error)


def soft(page):
    """Without the grain of photos, which a picture with fewer pixels cannot have."""
    return np.asarray(Image.fromarray(page).filter(ImageFilter.GaussianBlur(1.5)))


def is_alike(path, sample, least, change=lambda page: page, *, is_soft=False):
    """Every page looks like the original, as two programs draw it. change: what the original should have become."""
    for program in PROGRAMS:
        before, after = (draw(file, program, DPI) for file in (SAMPLES / sample, path))
        equal(len(after), len(before), 'pages')
        for number, (old, new) in enumerate(zip(before, after, strict=True), 1):
            pages = (change(old), new)
            value = likeness(*(map(soft, pages) if is_soft else pages))
            assert value > least, f'page {number} in {program} differs: {value:.1f}'


def fonts(path):
    """The fonts of the text on every page. The same font may be stored once instead of several times."""
    pages = [page.get_text('dict')['blocks'] for page in pymupdf.open(path)]
    lines = [[line for block in page for line in block.get('lines', [])] for page in pages]
    return [{span['font'] for line in page for span in line['spans']} for page in lines]


def drawings(path):
    return [len(page.get_drawings()) for page in pymupdf.open(path)]


def is_smaller(path, sample, least):
    before = SAMPLES / sample
    assert path.stat().st_size < before.stat().st_size, 'the file is not smaller'
    for what in (text_of, fonts, drawings):
        equal(what(path), what(before), what.__name__)
    is_alike(path, sample, least)


def is_untouched(path, sample):
    assert path.read_bytes() == (SAMPLES / sample).read_bytes(), 'this is not the original'


def picture_widths(path):
    return [picture['width'] for page in pymupdf.open(path) for picture in page.get_image_info()]


# ---------- Compress PDF


@check('the recommended level looks like the original')
def _(result):
    is_smaller(result.file, 'colour.pdf', 30)


@check('the best looking level looks like the original')
def _(result):
    is_smaller(result.file, 'colour.pdf', 34)


@check('the smallest level still looks like the original')
def _(result):
    is_smaller(result.file, 'colour.pdf', 28)


@check('without a loss everything looks exactly the same')
def _(result):
    is_smaller(result.file, 'colour.pdf', 60)


@check('photos become smaller and small text stays sharp')
def _(result):
    is_smaller(result.file, 'photos.pdf', 28)
    size = result.file.stat().st_size
    assert size < (SAMPLES / 'photos.pdf').stat().st_size / 3, f'still {size} bytes'


@check('a scan becomes smaller and can still be read')
def _(result):
    is_smaller(result.file, 'scan.pdf', 30)
    (width,) = picture_widths(result.file)
    assert width / 595 * 72 >= 145, f'only {width} pixels wide'


@check('printing colours stay as they are')
def _(result):
    is_smaller(result.file, 'inks.pdf', 30)


@check('every kind of picture looks as before')
def _(result):
    is_smaller(result.file, 'pictures.pdf', 26)


@check('forms and links still work in a smaller file')
def _(result):
    form, twelve = result.files
    is_smaller(form, 'form.pdf', 60)
    is_smaller(twelve, 'twelve.pdf', 60)
    names = [
        [field.field_name for page in pymupdf.open(path) for field in page.widgets()]
        for path in (form, SAMPLES / 'form.pdf')
    ]
    equal(names[0], names[1], 'fields')
    equal([link['kind'] for link in pymupdf.open(twelve)[0].get_links()], [1, 2], 'links')


@check('details can be removed on the way')
def _(result):
    equal(traces(result.file, ['Somebody', 'With extras']), [], 'details')
    equal(text_of(result.file), text_of(SAMPLES / 'extras.pdf'), 'text')


@check('a locked file is unlocked and made smaller')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert not pdf.is_encrypted
    equal(text_of(result.file), text_of(SAMPLES / 'twelve.pdf'), 'text')


@check('photos get below a size in KB')
def _(result):
    is_smaller(result.file, 'photos.pdf', 26)
    size = result.file.stat().st_size
    assert 320_000 <= size <= 400_000, f'{size} bytes'  # not 1024, so that every form accepts it


@check('photos get below a size in MB')
def _(result):
    is_smaller(result.file, 'photos.pdf', 28)
    size = result.file.stat().st_size
    assert 700_000 <= size <= 1_000_000, f'{size} bytes'


@check('a size that cannot be reached is not claimed')
def _(result):
    is_smaller(result.file, 'colour.pdf', 20)


@check('a file that is small enough is not touched')
def _(result):
    is_untouched(result.file, 'annex.pdf')


@check('pages do not become larger pictures')
def _(result):
    is_untouched(result.file, 'twelve.pdf')


@check('pages become grey pictures')
def _(result):
    equal(text_of(result.file), ['', '', ''], 'text')
    assert result.file.stat().st_size < (SAMPLES / 'photos.pdf').stat().st_size
    is_grey(result.file)
    is_alike(result.file, 'photos.pdf', 30, in_grey, is_soft=True)


# ---------- Greyscale PDF


def is_grey(path):
    for program in PROGRAMS:
        for number, page in enumerate(draw(path, program, DPI), 1):
            spread = int((page.max(axis=2).astype(int) - page.min(axis=2)).max())
            assert spread <= 6, f'page {number} still has a colour in {program}: {spread}'


def in_grey(page):
    """What the eye makes of the colours: green looks much brighter than blue."""
    return np.asarray(Image.fromarray(page).convert('L').convert('RGB'))


def became_grey(result, sample, least):
    is_grey(result.file)
    is_alike(result.file, sample, least, in_grey)
    equal(text_of(result.file), text_of(SAMPLES / sample), 'text')


@check('all colours of a page become grey')
def _(result):
    became_grey(result, 'colour.pdf', 24)


@check('printing colours become grey')
def _(result):
    became_grey(result, 'inks.pdf', 20)


@check('grey stays grey')
def _(result):
    became_grey(result, 'grey.pdf', 50)


@check('a page with links and turned pages become grey')
def _(result):
    became_grey(result, 'twelve.pdf', 35)
    equal([link['kind'] for link in pymupdf.open(result.file)[0].get_links()], [1, 2], 'links')


@check('every kind of picture becomes grey')
def _(result):
    is_grey(result.file)
    is_alike(result.file, 'pictures.pdf', 20, in_grey)


@check('a form becomes grey and can still be filled in')
def _(result):
    is_grey(result.file)
    with pikepdf.open(result.file) as pdf:
        colours = [str(field.DA) for field in pdf.pages[0].Annots if '/DA' in field]
        equal(
            [words for words in colours if ' rg' in words or ' k' in words], [], 'colours of text'
        )
        values = {str(field.T): str(field.get('/V', '')) for field in pdf.pages[0].Annots}
    equal((values['times'], values['city']), ('Fresh serif words', 'KHI'), 'values')


@check('comments and fields become grey')
def _(result):
    is_grey(result.file)
    is_alike(result.file, 'on-top.pdf', 25, in_grey)
    equal([len(list(page.annots())) for page in pymupdf.open(result.file)], [1, 1], 'comments')


@check('a colour that a program calculates becomes grey')
def _(result):
    became_grey(result, 'colour-program.pdf', 24)


run_checks()
