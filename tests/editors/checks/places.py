"""
What the checks of the editors share. Colours are ways to find things: the tables give every item a colour of its own.
Pages are arrays of pixels, places are (left, top, right, bottom) as fractions of the page as it is shown.
"""

import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parents[2] / 'pdf' / 'checks'))
from common import SAMPLES, check, draw, equal, near, run_checks, text_of  # noqa: F401

PROGRAMS = ('mupdf', 'poppler')


def is_colour(pixels, colour, reach=60):
    wanted = [int(colour[at : at + 2], 16) for at in (1, 3, 5)]
    return np.abs(pixels.astype(int) - wanted).max(axis=-1) < reach


def part_of(page, area):
    height, width = page.shape[:2]
    left, top, right, bottom = area
    rows = slice(max(0, round(top * height)), round(bottom * height))
    columns = slice(max(0, round(left * width)), round(right * width))
    return page[rows, columns], (rows.start, columns.start)


def place_of(page, colour, area=(0, 0, 1, 1), reach=60):
    """The place that holds all pixels of a colour inside an area."""
    part, (first_row, first_column) = part_of(page, area)
    rows, columns = np.nonzero(is_colour(part, colour, reach))
    assert rows.size, f'nothing has the colour {colour}'
    height, width = page.shape[:2]
    return (
        (columns.min() + first_column) / width,
        (rows.min() + first_row) / height,
        (columns.max() + first_column + 1) / width,
        (rows.max() + first_row + 1) / height,
    )


def instructions_of(page):
    contents = page.get('/Contents', pikepdf.Array())
    parts = contents if isinstance(contents, pikepdf.Array) else [contents]
    return b'\n'.join(part.read_bytes() for part in parts)


def pictures_of(page):
    drawings = page.obj.Resources.get('/XObject', {})
    return {
        name: drawing.read_raw_bytes()
        for name, drawing in drawings.items()
        if drawing.get('/Subtype') == '/Image'
    }


def keeps_its_pages(path, sample):
    """The pages have their own instructions, boxes and pictures, byte for byte. The editor only adds something."""
    with pikepdf.open(SAMPLES / sample) as before, pikepdf.open(path) as after:
        equal(len(after.pages), len(before.pages), 'pages')
        for number, (old, new) in enumerate(zip(before.pages, after.pages, strict=True), 1):
            assert instructions_of(old).strip() in instructions_of(new), f'page {number} changed'
            for key in ('/MediaBox', '/CropBox', '/Rotate'):
                equal(repr(new.obj.get(key)), repr(old.obj.get(key)), f'{key} of page {number}')
            after_pictures = pictures_of(new)
            for name, data in pictures_of(old).items():
                assert after_pictures.get(name) == data, (
                    f'the picture {name} of page {number} changed'
                )
    for old, new in zip(text_of(SAMPLES / sample), text_of(path), strict=True):
        equal(set(old.split()) - set(new.split()), set(), 'words that are lost')


def words_on(page):
    """The place of each word on a page of PyMuPDF. When a word is there twice, the last one."""
    return {word[4]: pymupdf.Rect(word[:4]) for word in page.get_text('words')}
