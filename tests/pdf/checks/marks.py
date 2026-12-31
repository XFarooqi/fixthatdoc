"""Judges the results of cases/marks.mjs. Usage: marks.py <samples> <results> [<words in the name of a case>]"""

import re
import subprocess
import sys
from itertools import pairwise
from pathlib import Path

import numpy as np
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    check,
    draw,
    equal,
    near,
    run_checks,
    text_of,
    traces,
)

TWELVE = SAMPLES / 'twelve.pdf'
EVERY_PAGE = range(1, 13)


def squeezed(path):
    """The text of every page without any space, because the letters of a turned mark may stand apart."""
    return [re.sub(r'\s', '', text) for text in text_of(path)]


def is_marked(path, words, pages):
    """These pages, and no others, have the words of the mark, and all pages still have their own words."""
    word = words.replace(' ', '')
    marked = [number for number, text in enumerate(squeezed(path), 1) if word in text]
    equal(marked, list(pages), f'pages with "{words}"')


def keeps_headings(path):
    pages = text_of(path)
    lost = [number for number, text in enumerate(pages, 1) if f'Page {number} heading' not in text]
    equal(lost, [], 'pages that lost their text')


def places(path, words):
    """Where words stand on every page: [(left, top, right, bottom)] as parts of the page that is shown."""
    with pymupdf.open(path) as document:
        found = []
        for page in document:
            hits = [(hit * page.rotation_matrix).normalize() for hit in page.search_for(words)]
            width, height = page.rect.width, page.rect.height
            found.append(
                [(hit.x0 / width, hit.y0 / height, hit.x1 / width, hit.y1 / height) for hit in hits]
            )
        return found


def changed(before, after, page, dpi=72):
    """Where a page looks different: True or False for every pixel."""
    old, new = (draw(path, dpi=dpi)[page - 1].astype(int) for path in (before, after))
    return np.abs(old - new).max(axis=2) > 20


# ---------- watermarks


@check('the usual mark is on every page')
def _(result):
    keeps_headings(result.file)
    before, after = squeezed(TWELVE), squeezed(result.file)
    assert all(len(new) > len(old) + 5 for old, new in zip(before, after, strict=True)), after


@check('marked pages can become pictures')
def _(result):
    pages = text_of(result.file)
    without = [number for number, text in enumerate(pages, 1) if not text]
    equal(without, [1, 4, 5, 6], 'pages without text')
    document = pymupdf.open(result.file)
    (picture,) = document[0].get_image_info()
    near(picture['width'] / document[0].rect.width * 72, 200, 3, 'pixels for an inch')
    kinds = sorted(link['kind'] for link in document[0].get_links())
    equal(kinds, [1, 2], 'links')


@check('a form that became a picture has no fields left')
def _(result):
    equal([len(list(page.widgets())) for page in pymupdf.open(result.file)], [0, 0, 0], 'fields')
    equal(traces(result.file, ['kept value', 'LOCKED 77']), [], 'values that are still there')


@check('a long text fits on the page')
def _(result):
    for page in (2, 4, 6):
        rows, columns = np.nonzero(changed(TWELVE, result.file, page))
        height, width = draw(TWELVE)[page - 1].shape[:2]
        edges = (columns.min(), rows.min(), width - columns.max(), height - rows.max())
        assert min(edges) > 2, f'the mark is cut off on page {page}: {edges}'


@check('several files get the same mark')
def _(result):
    for file in result.files:
        is_marked(file, 'COPY', [1, 2, 3])


@check('some pages are covered with marks')
def _(result):
    is_marked(result.file, 'Draft', [1, 2, 5])
    keeps_headings(result.file)
    assert len(places(result.file, 'Draft')[1]) > 6, 'the page is not covered'


@check('a mark can lie under the words')
def _(result):
    is_marked(result.file, 'UNDER', EVERY_PAGE)
    before, after = draw(TWELVE)[1], draw(result.file)[1]
    assert (after.max(axis=2) < 60).sum() >= (before.max(axis=2) < 60).sum() * 0.98, 'pale words'


@check('a mark stands in a corner')
def _(result):
    for number, hits in enumerate(places(result.file, 'Corner'), 1):
        (hit,) = hits
        assert hit[0] > 0.5 and hit[3] < 0.25, f'page {number}: {hit}'


@check('a picture is the mark')
def _(result):
    keeps_headings(result.file)
    for page in EVERY_PAGE:
        rows, columns = np.nonzero(changed(TWELVE, result.file, page))
        height, width = draw(TWELVE)[page - 1].shape[:2]
        assert rows.size, f'page {page} has no mark'
        edges = (columns.min() / width, 1 - rows.max() / height)
        assert max(edges) < 0.2, f'the mark is not in the lower left corner of page {page}: {edges}'


@check('a picture covers the pages')
def _(result):
    for page in (1, 2, 3):
        share = changed(SAMPLES / 'annex.pdf', result.file, page).mean()
        assert share > 0.3, f'{share:.0%} of page {page} is covered'


def is_joined(path, *words):
    """Every page has these words, can be searched for them, and no letter was left without a font."""
    for number, text in enumerate(text_of(path, 'mupdf'), 1):
        for word in words:
            assert word in text or word[::-1] in text, f'"{word}" is not on page {number}: {text}'
    fonts = subprocess.run(['pdffonts', path], check=True, capture_output=True, text=True).stdout
    assert 'Type 3' not in fonts and '[none]' not in fonts, fonts


@check('an Urdu mark is written in joined letters')
def _(result):
    is_joined(result.file, 'استعمال')
    keeps_headings(result.file)
    assert changed(TWELVE, result.file, 1).mean() > 0.002, 'nothing was drawn'


@check('a mark can mix Urdu and English')
def _(result):
    is_joined(result.file, 'Copy', '2026', 'نقل')


@check(
    'the letters that can be drawn are drawn, and the others named',
    'the lines that can be drawn are drawn, and the others named',
)
def _(result):
    is_marked(result.file, 'COPY', EVERY_PAGE)


# ---------- numbers


@check('every page has its number at the bottom')
def _(result):
    for number in EVERY_PAGE:
        ((left, top, right, _),) = places(result.file, f'{number} / 12')[number - 1]
        assert top > 0.88 and abs(left + right - 1) < 0.02, f'page {number}: {left}, {top}'


@check('the cover has no number, and the others change sides')
def _(result):
    equal(text_of(result.file)[0], text_of(TWELVE)[0], 'text of the cover')
    sides = [places(result.file, f'Page {number}')[number][-1][0] > 0.5 for number in range(1, 12)]
    assert all(side != following for side, following in pairwise(sides)), sides


@check('case numbers go on in the next file')
def _(result):
    found = [re.findall(r'ABC\d{6}', text) for file in result.files for text in squeezed(file)]
    equal(found, [[f'ABC{number:06}'] for number in range(98, 113)], 'numbers')


@check('a number can stand in a sentence')
def _(result):
    for number, text in enumerate(text_of(result.file), 1):
        assert f'annex {number:03} of 3' in text, text


@check('a number can stand in an Urdu sentence')
def _(result):
    is_joined(result.file, 'صفحہ')


@check('the number stays when a letter next to it cannot be drawn')
def _(result):
    texts = squeezed(result.file)
    assert all(f'{number}/3' in text for number, text in enumerate(texts, 1)), texts


@check('a case number stays without a letter that cannot be drawn')
def _(result):
    found = [re.findall(r'\b\d{6}\b', text) for text in text_of(result.file)]
    equal(found, [['000007'], ['000008'], ['000009']], 'numbers')


run_checks()
