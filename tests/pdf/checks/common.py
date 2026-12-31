"""
What the checks share. They look at the files that tests/lib/cases.mjs saved with other programs than the app itself
uses: Poppler, MuPDF and pikepdf.

A check is a function with the name of its case:
    @check('pages without a box stay as they were')
    def _(result): ...
"""

import html
import json
import re
import subprocess
import sys
import tempfile
import unicodedata
import warnings
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf
from pikepdf.exceptions import PdfParsingError
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).parents[2] / 'lib'))
import results
from results import SAMPLES, run_checks  # noqa: F401

pymupdf.TOOLS.mupdf_display_errors(False)


def equal(got, wanted, what):
    assert got == wanted, f'{what}: {got!r} instead of {wanted!r}'


def is_sound(path, known_fault=None):
    """Other programs open the file without a complaint and count the same pages. known_fault: see check()."""
    try:
        with pikepdf.open(path) as pdf:
            faults = [str(fault) for fault in pdf.check_pdf_syntax()]
            faults = [fault for fault in faults if not re.search(known_fault or '$^', fault)]
            count = len(pdf.pages)
    except pikepdf.PasswordError:
        return  # the check of the case knows the password
    equal(faults, [], 'faults in the file')
    with pymupdf.open(path) as document:
        equal(len(document), count, 'pages in MuPDF')
    command = ['pdfinfo', path]
    read = subprocess.run(command, check=False, capture_output=True, text=True, timeout=60)
    assert read.returncode == 0 and 'rror' not in read.stderr, 'Poppler: ' + read.stderr[:300]


def check(*names, known_fault=None):
    """
    Marks the function that judges the results of these cases. Whatever it looks for, every PDF has to be sound.
    known_fault: an expression for the only complaint that is right, because the tool keeps a broken part and says so.
    """

    def remember(function):
        def judge(result):
            for file in result.files:
                if file.suffix == '.pdf':
                    is_sound(file, known_fault)
            function(result)

        results.check(*names)(judge)
        return function

    return remember


def boxes_of(sample, title):
    """Boxes that the sample script has saved: [{ page, x, y, w, h }], as parts of the page that is shown."""
    boxes = json.loads((SAMPLES / f'{sample}.boxes.json').read_text())[title]
    assert boxes, f'no boxes "{title}"'
    return boxes


def near(got, wanted, reach, what):
    assert np.abs(np.subtract(got, wanted)).max() <= reach, f'{what}: {got} instead of {wanted}'


# ---------- text


def plain(text):
    """Text without what only the look of it needs: joined letters, marks for the direction, double spaces."""
    text = unicodedata.normalize('NFKC', text)
    text = ''.join(sign for sign in text if unicodedata.category(sign) != 'Cf')
    return ' '.join(text.split())


def text_of(path, program='poppler', password=None):
    """The text of every page."""
    if program == 'mupdf':
        with pymupdf.open(path) as document:
            if password:
                assert document.authenticate(password)
            return [plain(page.get_text()) for page in document]
    command = ['pdftotext', '-raw', *(['-upw', password] if password else []), str(path), '-']
    read = subprocess.run(command, check=True, capture_output=True, text=True, timeout=60)
    return [plain(page) for page in read.stdout.split('\f')[:-1]]


def strings_in(value, depth=0):
    """All strings and names of an object, but not of other objects it points to."""
    if isinstance(value, pikepdf.String):
        for code in ('latin1', 'utf-8', 'utf-16'):
            yield bytes(value).decode(code, 'ignore')
    elif isinstance(value, pikepdf.Name):
        yield str(value)
    elif depth > 50:
        return
    elif isinstance(value, (pikepdf.Dictionary, pikepdf.Stream)):
        entries = value.stream_dict if isinstance(value, pikepdf.Stream) else value
        for key, entry in entries.items():
            yield str(key)
            yield from strings_of_entry(entry, depth)
    elif isinstance(value, pikepdf.Array):
        for entry in value:
            yield from strings_of_entry(entry, depth)


def strings_of_entry(entry, depth):
    if isinstance(entry, pikepdf.Object) and not entry.is_indirect:
        yield from strings_in(entry, depth + 1)


def shown_strings(stream):
    """The strings that drawing instructions show, as one text. Moves between letters make no gap."""
    shown = []
    try:
        with warnings.catch_warnings(action='ignore'):
            instructions = pikepdf.parse_content_stream(stream)
        for operands, operator in instructions:
            if str(operator) in ('Tj', 'TJ', "'", '"'):
                shown += [part for operand in operands for part in parts_of(operand)]
    except (pikepdf.PdfError, PdfParsingError, TypeError, UnicodeDecodeError):
        pass  # something else than drawing instructions
    return ''.join(shown)


def parts_of(operand):
    parts = operand if isinstance(operand, pikepdf.Array) else [operand]
    return [bytes(part).decode('latin1') for part in parts if isinstance(part, pikepdf.String)]


def traces(path, words, password=''):
    """
    Where a file still has one of the words: in the bytes as they are, in any string or name, in any stream after it
    was unpacked, in the text that a page shows. In capitals or not, and in every way that PDF has to write text.
    """
    wanted = [plain(word).casefold() for word in words]
    ways = [
        code
        for word in words
        for code in (word.encode(), word.encode('utf-16-be'), word.encode('utf-16-le'))
    ]
    found = set()

    def look(text, place):
        text = plain(text).casefold()
        found.update((word, place) for word in wanted if word in text)

    def look_at_bytes(data, place):
        lowered = data.lower()
        found.update((repr(way), place) for way in ways if way.lower() in lowered)
        look(html.unescape(data.decode('utf-8', 'ignore')), place)

    look_at_bytes(Path(path).read_bytes(), 'the bytes of the file')
    with pikepdf.open(path, password=password) as pdf:
        for item in pdf.objects:
            place = f'object {item.objgen[0]}'
            for text in strings_in(item):
                look(text, place)
            if not isinstance(item, pikepdf.Stream):
                continue
            try:
                look_at_bytes(item.read_bytes(), place)
            except pikepdf.PdfError:
                look_at_bytes(item.read_raw_bytes(), place)  # a picture with a packing of its own
            if item.get('/Subtype') != '/Image' and item.get('/Type') not in ('/XRef', '/ObjStm'):
                look(shown_strings(item), place + ', as it is shown')
    for program in ('poppler', 'mupdf'):
        for number, text in enumerate(text_of(path, program, password), 1):
            look(text, f'page {number} in {program}')
            look(text.replace(' ', ''), f'page {number} in {program}, without spaces')
    return sorted(found)


# ---------- looks


def draw(path, program='poppler', dpi=72, password=None):
    """Every page as an array of pixels."""
    if program == 'mupdf':
        with pymupdf.open(path) as document:
            if password:
                assert document.authenticate(password)
            pictures = [page.get_pixmap(dpi=dpi, alpha=False) for page in document]
            return [
                np.frombuffer(picture.samples, 'uint8').reshape(picture.height, picture.width, 3)
                for picture in pictures
            ]
    with tempfile.TemporaryDirectory() as folder:
        command = ['pdftoppm', '-cropbox', '-r', str(dpi), '-png']
        command += [*(['-upw', password] if password else []), str(path), folder + '/page']
        subprocess.run(command, check=True, capture_output=True, timeout=120)
        return [
            np.asarray(Image.open(page).convert('RGB')) for page in sorted(Path(folder).iterdir())
        ]


def rectangle(box, shape, margin):
    """The rows and columns of a box in a picture. A negative margin makes it smaller."""
    height, width = shape[:2]
    top, left = box['y'] * height - margin, box['x'] * width - margin
    bottom, right = (box['y'] + box['h']) * height + margin, (box['x'] + box['w']) * width + margin
    return (
        slice(max(0, round(top)), max(0, round(bottom))),
        slice(max(0, round(left)), max(0, round(right))),
    )


def words_of(path):
    """
    The words of every page with their places: [[(word, left, top, right, bottom)]], in points from the upper left
    corner of the page as it is shown.
    """
    with pymupdf.open(path) as document:
        return [
            [
                (word[4], *(pymupdf.Rect(word[:4]) * page.rotation_matrix).normalize())
                for word in page.get_text('words')
            ]
            for page in document
        ]


def letter_sizes(path, page, wanted):
    """The sizes of the letters in all pieces of text that match an expression, in points as they are shown."""
    with pymupdf.open(path) as document:
        blocks = document[page].get_text('dict')['blocks']
        spans = [
            span for block in blocks for line in block.get('lines', []) for span in line['spans']
        ]
        return [round(span['size'], 1) for span in spans if re.search(wanted, span['text'])]


def sizes_of(path):
    """Width and height of every page as it is shown, in points."""
    with pymupdf.open(path) as document:
        return [(round(page.rect.width, 1), round(page.rect.height, 1)) for page in document]


def pages_that_differ(path, wanted, tolerance=8):
    """
    [(program, page)] for all pages that do not look like the page they should be. wanted: [(sample, page from 1)],
    one for every page of the file.
    """
    wrong = []
    for program in ('poppler', 'mupdf'):
        samples = {sample: draw(SAMPLES / f'{sample}.pdf', program) for sample, _ in wanted}
        pages = draw(path, program)
        equal(len(pages), len(wanted), f'pages in {program}')
        for number, (page, (sample, original)) in enumerate(zip(pages, wanted, strict=True), 1):
            before = samples[sample][original - 1]
            if page.shape != before.shape or np.abs(page.astype(int) - before).max() > tolerance:
                wrong.append((program, number))
    return wrong


def blurred(page):
    """Every pixel gets the average of the 9 by 9 around it."""
    return np.asarray(Image.fromarray(page).filter(ImageFilter.BoxBlur(4)))


ROUGH = (
    40  # of 255. A page that became a picture has other edges, a missing word makes twice as much
)


def changed_pixels(before, after, boxes=(), tolerance=8, *, is_rough=False):
    """
    { (program, page): number of pixels } for all pages that look different outside the boxes, as Poppler and MuPDF
    draw them. tolerance: how much a colour may differ, of 255. is_rough: compares a blurred view of the pages, for
    pages that were turned into pictures.
    """
    if is_rough:
        tolerance = ROUGH
    margin = 7 if is_rough else 2
    changed = {}
    for program in ('poppler', 'mupdf'):
        old_pages, new_pages = draw(before, program), draw(after, program)
        equal(len(new_pages), len(old_pages), f'pages in {program}')
        for number, (old, new) in enumerate(zip(old_pages, new_pages, strict=True)):
            equal(new.shape, old.shape, f'size of page {number + 1} in {program}')
            if is_rough:
                old, new = blurred(old), blurred(new)
            difference = np.abs(old.astype(int) - new.astype(int)).max(axis=2)
            for box in boxes:
                if box['page'] == number:
                    difference[rectangle(box, difference.shape, margin)] = 0
            count = int((difference > tolerance).sum())
            if count:
                changed[program, number + 1] = count
    return changed


def boxes_that_are_not_black(path, boxes, dpi=144):
    """[(program, page)] for all boxes that are not black from edge to edge."""
    wrong = []
    for program in ('poppler', 'mupdf'):
        pages = draw(path, program, dpi)
        for box in boxes:
            page = pages[box['page']]
            inside = page[rectangle(box, page.shape, -2)]
            if not inside.size or inside.max() > 30:
                wrong.append((program, box['page'] + 1))
    return wrong


# ---------- a redacted file


def is_gone(result, words):
    equal(traces(result.file, words), [], 'traces')


def has_text(result, *lines):
    """Text that must still be there, by page. A line is the text of a page or a part of it."""
    for program in ('poppler', 'mupdf'):
        pages = text_of(result.file, program)
        equal(len(pages), len(lines), f'pages in {program}')
        for number, (text, wanted) in enumerate(zip(pages, lines, strict=True), 1):
            for line in [wanted] if isinstance(wanted, str) else wanted:
                assert line in text, f'page {number} in {program} has lost "{line}": "{text[:200]}"'


def looks_as_before(result, sample, boxes, tolerance=8, pictures=()):
    """
    Black boxes, and no other change. pictures: numbers of pages that had to become a picture. Their letters have
    other edges now, so a blurred view of them is compared.
    """
    before = SAMPLES / f'{sample}.pdf'
    changed = changed_pixels(before, result.file, boxes, tolerance)
    changed = {place: count for place, count in changed.items() if place[1] not in pictures}
    rough = changed_pixels(before, result.file, boxes, is_rough=True) if pictures else {}
    changed |= {place: count for place, count in rough.items() if place[1] in pictures}
    equal(changed, {}, 'pixels that changed outside the boxes')
    equal(boxes_that_are_not_black(result.file, boxes), [], 'boxes that are not black')


def is_picture(page):
    """Is the whole page one picture, without any text?"""
    return not page.obj.Resources.get('/Font') and len(page.get_images()) == 1
