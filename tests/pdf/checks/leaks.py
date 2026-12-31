"""
Checks the cases in cases/leaks.mjs: what was under a box, or on a page that was taken away, is nowhere in the file.
Usage: leaks.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    boxes_of,
    boxes_that_are_not_black,
    changed_pixels,
    check,
    equal,
    has_text,
    is_gone,
    is_picture,
    looks_as_before,
    run_checks,
    text_of,
    traces,
)

NAME = ['Zubair', 'Qamar']
STAYS = 'Terms of the branch'
LOST_PAGE = 'a page that is no longer in the document does not come back: '


def is_cut(result, sample):
    """The name is gone, there are black boxes, and everything else is as it was."""
    is_gone(result, NAME)
    has_text(result, *([STAYS] * len(text_of(result.file))))
    looks_as_before(result, sample, boxes_of(sample, 'name'))


@check('a pattern goes with the area that it fills')
def _(result):
    is_cut(result, 'leak-pattern')
    with pikepdf.open(result.file) as pdf:
        streams = [item for item in pdf.objects if isinstance(item, pikepdf.Stream)]
        left = [item for item in streams if '/PatternType' in item or '/Width' in item]
        equal(len(left), 0, 'patterns and pictures in the file')


@check('a drawing that cannot be cut becomes a picture')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert is_picture(pdf.pages[0]), 'the page is not a picture'
    with pikepdf.open(result.file) as pdf:
        kinds = [str(item.get('/ShadingType', '')) for item in streams_of(pdf)]
        equal([kind for kind in kinds if kind], [], 'coloured triangles in the file')
    equal(boxes_that_are_not_black(result.file, boxes_of('leak-mesh', 'name')), [], 'boxes')


def streams_of(pdf):
    return [item for item in pdf.objects if isinstance(item, pikepdf.Stream)]


@check('a drawing ends at the edge of a box')
def _(result):
    boxes = boxes_of('leak-drawing', 'name')
    equal(boxes_that_are_not_black(result.file, boxes), [], 'boxes')
    # The new ends of the lines look a little different, so a strip around the box is not compared.
    around = [
        {
            **box,
            'x': box['x'] - 0.02,
            'y': box['y'] - 0.02,
            'w': box['w'] + 0.04,
            'h': box['h'] + 0.04,
        }
        for box in boxes
    ]
    equal(
        changed_pixels(SAMPLES / 'leak-drawing.pdf', result.file, around, tolerance=24),
        {},
        'pixels',
    )
    left, top, right, bottom = 66 + 1, 842 - 730 + 1, 330 - 1, 842 - 690 - 1
    with pymupdf.open(result.file) as document:
        drawings = document[0].get_drawings()
    points = [
        point
        for drawing in drawings
        if drawing['type'] == 's'
        for piece in drawing['items']
        for point in piece[1:]
        if isinstance(point, pymupdf.Point)
    ]
    assert len(points) > 10, 'the rest of the drawing was lost'
    inside = [point for point in points if left < point.x < right and top < point.y < bottom]
    equal(inside, [], 'points under the box')


@check('a font that only the hidden text uses goes with it')
def _(result):
    is_cut(result, 'leak-tree')


@check('three boxes hide together what each hides only in part')
def _(result):
    is_cut(result, 'leak-three-boxes')


@check('marks and remarks do not say what a box hides')
def _(result):
    is_cut(result, 'leak-marks')
    has_text(result, 'Listed in the resources')
    with pikepdf.open(result.file) as pdf:
        content = b' '.join(part.read_bytes() for part in pdf.pages[0].obj.Contents)
    assert b'MCID 1' in content, 'the page has lost the number that the structure needs'


@check('broken instructions do not hold what a box hides')
def _(result):
    is_cut(result, 'leak-broken')


@check('a box stands in its place when groups stay open or close too often')
def _(result):
    is_cut(result, 'leak-unbalanced')


@check('the value of a group goes with the chosen button')
def _(result):
    is_gone(result, ['ZubairQamar'])
    with pikepdf.open(result.file) as pdf:
        (group,) = pdf.Root.AcroForm.Fields
        assert '/V' not in group or group.V == '/Off', f'the group still has the value {group.V}'
        equal(
            [str(key) for button in group.Kids for key in button.AP.N],
            ['/Another', '/Off', '/Nobody', '/Off'],
            'buttons',
        )


@check('a signature goes with its certificates and keeps its look')
def _(result):
    is_cut(result, 'leak-signature')
    has_text(result, 'Signed')
    with pikepdf.open(result.file) as pdf:
        for key in ('/Perms', '/DSS'):
            assert key not in pdf.Root, f'{key} is still there'
        assert not pdf.Root.get('/AcroForm', {}).get('/SigFlags'), (
            'the file still says it is signed'
        )


@check('what a cropped page does not show goes as well')
def _(result):
    is_cut(result, 'leak-cropped')
    with pikepdf.open(result.file) as pdf:
        content = b' '.join(part.read_bytes() for part in pdf.pages[0].obj.Contents)
        assert b'(Crosses the border)' in content, 'letters at the border were lost'
        assert b'1 0 0 RG\n72 300 m' not in content, (
            'a line outside of the visible part is still there'
        )
        (picture,) = [item for item in streams_of(pdf) if item.get('/Subtype') == '/Image']
        pixels = np.asarray(pikepdf.PdfImage(picture).as_pil_image().convert('L'))
    assert pixels[:250].std() > 1, 'the visible part of the picture was lost'
    equal(int(np.ptp(pixels[280:])), 0, 'shades in the hidden part of the picture')


@check('a note tells about a second stamp with the same drawing')
def _(result):
    has_text(result, STAYS)
    with pikepdf.open(result.file) as pdf:
        stamps = [note for note in pdf.pages[0].obj.Annots if note.Subtype == '/Stamp']
    equal(len(stamps), 1, 'stamps')


@check('a search finds words in the drawings of stamps and signatures')
def _(result):
    is_gone(result, NAME)
    has_text(result, STAYS)


@check('a note names the other places of a single word')
def _(result):
    equal(traces(result.file, ['Zubair', 'Somebody']), [], 'traces')
    has_text(result, STAYS, 'Received by Qamar', STAYS, STAYS)


@check('the viewer stops before the end of a page')
def _(result):
    is_gone(result, NAME)
    has_text(result, STAYS)
    equal(boxes_that_are_not_black(result.file, boxes_of('leak-gives-up', 'name')), [], 'boxes')


@check('a page is black under a box in the picture, even if the viewer stops before its end')
def _(result):
    is_gone(result, NAME)
    equal(boxes_that_are_not_black(result.file, boxes_of('leak-gives-up', 'name')), [], 'boxes')
    with pikepdf.open(result.file) as pdf:
        assert is_picture(pdf.pages[0]), 'the page is not a picture'


# ---------- pages that are no longer in the document


def has_pages(result, *titles):
    """The pages are there in this order, and nothing of any other page."""
    texts = [text for file in result.files for text in text_of(file)]
    equal(len(texts), len(titles), 'pages')
    for text, title in zip(texts, titles, strict=True):
        assert title in text, f'"{text}" instead of "{title}"'
    others = [title for title in ('First page', 'Second page', 'Third page') if title not in titles]
    for file in result.files:
        equal(traces(file, [*NAME, *others]), [], 'traces')


@check(LOST_PAGE + 'extracted pages')
def _(result):
    has_pages(result, 'First page')


@check(LOST_PAGE + 'removed pages')
def _(result):
    has_pages(result, 'First page', 'Third page')


@check(LOST_PAGE + 'split')
def _(result):
    has_pages(result, 'First page', 'Second page', 'Third page')


@check(LOST_PAGE + 'new order')
def _(result):
    has_pages(result, 'Third page', 'First page')


@check(LOST_PAGE + 'merged')
def _(result):
    has_pages(result, *(['First page', 'Second page', 'Third page'] * 2))


@check(LOST_PAGE + 'redacted')
def _(result):
    has_pages(result, 'First page', 'Second page', 'Third page')
    assert STAYS not in text_of(result.file)[0], 'the text under the box is still there'


run_checks()
