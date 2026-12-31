"""What several checks of this folder need. The rest comes from tests/lib/results.py."""

import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import pymupdf

sys.path.insert(0, str(Path(__file__).parents[2] / 'lib'))
from results import SAMPLES, check, run_checks  # noqa: F401, for the checks

INCH = 72
MARKS = re.compile(r'[\u200b-\u200f\u202a-\u202e\u2066-\u2069\u0640]')


def rows_of(text):
    """The lines of a text in this file, without the indent."""
    return [line.strip() for line in text.strip().splitlines()]


def lines_of(text):
    """The lines with something in them, and with single spaces."""
    return [' '.join(line.split()) for line in text.splitlines() if line.strip()]


def simple(text):
    """The same words in the simplest letters: a PDF has ligatures, shapes of Arabic letters and small raised digits."""
    letters = unicodedata.normalize('NFKC', MARKS.sub('', text)).replace('−', '-')
    return ' '.join(letters.split())


def without_spaces(text):
    return ''.join(simple(text).split())


def pages_of(path):
    return list(pymupdf.open(path))


def mupdf_text(path):
    return simple(' '.join(page.get_text() for page in pages_of(path)))


def poppler_text(path):
    command = ['pdftotext', '-layout', path, '-']
    output = subprocess.run(command, capture_output=True, check=True, timeout=60).stdout
    return simple(output.decode())


def assert_shows(path, *texts):
    """Two programs find these texts in the PDF. Each text has to stand in one line."""
    for program, found in (('MuPDF', mupdf_text(path)), ('Poppler', poppler_text(path))):
        for text in texts:
            assert simple(text) in found, f'{program} does not find "{text}" in {found[:500]!r}'


def is_color(number, wanted):
    """Whether a colour of MuPDF looks like the wanted one, for example 0xC00000. Its parts are rounded in a PDF."""
    parts = zip(number.to_bytes(3), wanted.to_bytes(3), strict=True)
    return all(abs(part - other) < 3 for part, other in parts)


def assert_hides(path, *texts):
    found = mupdf_text(path) + poppler_text(path)
    for text in texts:
        assert simple(text) not in found, f'"{text}" is in the PDF'


def assert_has_own_fonts(path):
    """Every font is in the file, cut down to the letters in use, and says which letters its shapes stand for."""
    output = subprocess.run(['pdffonts', path], capture_output=True, check=True, timeout=60).stdout
    fonts = output.decode().splitlines()[2:]
    assert fonts, 'the PDF has no fonts'
    for font in fonts:
        assert ' yes yes yes' in font and 'Type 3' not in font, f'a font is not complete: {font}'
