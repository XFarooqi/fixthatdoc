"""Judges what was read from the pages of samples/scans.py.

Two other programs, MuPDF and Poppler, have to find the words of a searchable PDF where they are seen on the page.

scans.py <samples folder> <results folder> [words in the name of the case]
"""

import json
import re
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree

import docx
import numpy as np
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, check, pages_of, run_checks, simple

# Which share of the words has to be in the PDF at the right place.
PAGES = {
    'level': 1,
    'tilted+2': 1,
    'tilted-5': 1,
    'tilted+10': 1,
    'photo': 1,
    'pale': 0.99,
    'shadow': 1,
    'clockwise': 1,
    'upside-down': 0.99,
    'counterclockwise': 1,
    'invoice': 1,
    'form': 0.75,
    'stamp': 0.9,
    'fax': 0.97,
}


def words_in_mupdf(path):
    page = pymupdf.open(path)[0]
    for word in page.get_text('words'):
        box = (pymupdf.Rect(word[:4]) * page.rotation_matrix).normalize()
        yield (
            word[4],
            (box.x0 + box.x1) / 2 / page.rect.width,
            (box.y0 + box.y1) / 2 / page.rect.height,
        )


def words_in_poppler(path):
    command = ['pdftotext', '-bbox', path, '-']
    text = subprocess.run(command, capture_output=True, check=True, timeout=60).stdout
    page = next(ElementTree.fromstring(text).iter('{http://www.w3.org/1999/xhtml}page'))
    # pdftotext gives the size of a turned page as if it lay on its side.
    shown = pymupdf.open(path)[0].rect
    for word in page:
        x = (float(word.get('xMin')) + float(word.get('xMax'))) / 2
        y = (float(word.get('yMin')) + float(word.get('yMax'))) / 2
        yield word.text, x / shown.width, y / shown.height


def plain(text):
    return re.sub(r'^\W+|\W+$', '', text).lower() or text


def found_at_place(name, words):
    """Which words of the page are among the words of the PDF, each at its place."""
    truth = json.loads((SAMPLES / 'scans' / f'{name}.json').read_text(encoding='utf-8'))
    width, height = truth['size']
    back = np.linalg.inv(truth['matrix'])
    on_page = []
    for text, x, y in words:
        place = back @ [x * width, y * height, 1]
        on_page.append((plain(text), place[0] / place[2], place[1] / place[2]))
    right, missing = [], []
    for text, (left, top, end, bottom) in truth['words']:
        room = (bottom - top) / 2
        ok = any(
            word == plain(text) and left - room < x < end + room and top - room < y < bottom + room
            for word, x, y in on_page
        )
        (right if ok else missing).append(text)
    return right, missing


def truth_of(name):
    """The words of a page, without their places."""
    truth = json.loads((SAMPLES / 'scans' / f'{name}.json').read_text(encoding='utf-8'))
    return [word for text, _ in truth['words'] for word in simple(text).split()]


def assert_reads(text, words, share):
    """Whether so large a share of the words is in the text."""
    found = {plain(word) for word in simple(text).split()}
    missing = [word for word in words if plain(word) not in found]
    count = len(words) - len(missing)
    assert count >= share * len(words), f'{count} of {len(words)} words, not {missing[:12]}'


def assert_is_searchable(path, name):
    for program, read in (('MuPDF', words_in_mupdf), ('Poppler', words_in_poppler)):
        right, missing = found_at_place(name, read(path))
        count = len(right) + len(missing)
        is_enough = len(right) >= PAGES[name] * count
        assert is_enough, f'{program} finds {len(right)} of {count} words, not {missing[:12]}'


@check(*(f'scan {name}' for name in PAGES if name != 'fax'))
def words_are_found_where_they_are_seen(result):
    assert_is_searchable(result.files[0], result.name.removeprefix('scan '))


@check('scan clockwise with a text file')
def the_words_are_in_the_text_file_too(result):
    pdf, text = result.files
    assert_is_searchable(pdf, 'clockwise')
    assert_reads(text.read_text(encoding='utf-8-sig'), truth_of('clockwise'), 0.99)


@check('scan fax')
def a_fax_page_has_its_true_shape(result):
    assert_is_searchable(result.file, 'fax')
    [page] = pages_of(result.file)
    size = round(page.rect.width), round(page.rect.height)
    assert size == (595, 842), f'{size} points instead of A4'


END_OF_JPG = b'\xff\xd9'
UPPER_HALF = ['Service', '2026', 'reasonable']


@check('scan cut')
def the_upper_half_of_a_damaged_picture_is_searchable(result):
    [page] = pages_of(result.file)
    assert_reads(page.get_text(), UPPER_HALF, 1)
    [picture] = page.get_images()
    data = page.parent.extract_image(picture[0])['image']
    assert data.startswith(b'\x89PNG') or data.endswith(END_OF_JPG), 'the picture has no end either'


@check('picture cut')
def the_upper_half_of_a_damaged_picture_is_read(result):
    assert_reads(result.file.read_text(encoding='utf-8-sig'), UPPER_HALF, 1)


@check('picture form')
def doubtful_digits_are_marked(result):
    texts = {path.name: path.read_text(encoding='utf-8-sig') for path in result.files}
    assert '[?]' in texts['form.txt'], 'no doubtful digit is marked'
    assert len(texts) == 2, f'no list of numbers to check, only {list(texts)}'


@check('picture two pages, one upside down')
def both_pages_are_read(result):
    text = result.file.read_text(encoding='utf-8-sig')
    assert text.count('Service agreement') == 2, text[:300]
    assert_reads(text, truth_of('level'), 0.99)


@check('picture small', 'picture fax')
def small_letters_are_read(result):
    assert_reads(result.file.read_text(encoding='utf-8-sig'), truth_of('level'), 0.9)


@check('picture Arabic', 'picture Urdu')
def words_from_right_to_left_are_read(result):
    name = result.name.removeprefix('picture ').lower()
    assert_reads(result.file.read_text(encoding='utf-8-sig'), truth_of(name), 0.85)


@check('picture as Word file')
def the_text_is_in_a_word_file(result):
    text = '\n'.join(paragraph.text for paragraph in docx.Document(result.file).paragraphs)
    assert_reads(text, truth_of('level'), 0.99)


run_checks()
