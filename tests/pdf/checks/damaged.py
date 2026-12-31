"""
Checks what became of the damaged files in cases/damaged.mjs: which pages are there, and whether other programs can
read them.
Usage: damaged.py <samples folder> <results folder> [words in the name of the case]
"""

import subprocess
import sys
from pathlib import Path

import pikepdf

sys.path.insert(0, str(Path(__file__).parent))
from common import check, equal, run_checks, text_of

ALL = ('page 1', 'page 2', 'page 3', 'page 4')
FIRST = (*ALL, 'page 5')

# The drawing of page 1 in lost-parts.pdf, which no program can unpack. The tools keep it and tell the user.
UNREADABLE = (
    r'for object 8 0: .*unknown compression method$'
    r'|\(content stream object 8 0\): errors while decoding content stream$'
    r'|: stream will be re-processed without filtering to avoid data loss$'
)


def is_sound(path, password=''):
    """qpdf finds nothing wrong with the file."""
    command = ['qpdf', '--check', f'--password={password}', str(path)]
    report = subprocess.run(command, check=False, capture_output=True, text=True, timeout=60)
    equal(report.returncode, 0, report.stdout + report.stderr)


def has_pages(result, *texts, password=''):
    is_sound(result.file, password)
    for program in ('poppler', 'mupdf'):
        equal(text_of(result.file, program, password), list(texts), f'pages in {program}')


TURNED = {
    'a page that is lost is reported': ('page 1', 'page 2', 'page 4'),
    'a broken download gives the pages that are there, and says how many are lost': FIRST,
    'a broken download without its list of pages gives the pages that are there': FIRST,
    'a list of pages that leads back into itself has every page once': ALL,
    'pages that nobody counted are kept': ALL,
    'pages that do not say that they are pages are kept': ALL,
    'a file without its index is read': ALL,
    'a file with wrong lengths is read': ALL,
    'a file with a senseless part is read': ALL,
    'pages with a senseless rotation can be turned': ALL,
    'a word in a text does not make a file count as protected': ALL,
}

for name, pages in TURNED.items():

    @check(name)
    def _(result, pages=pages):
        has_pages(result, *pages)
        with pikepdf.open(result.file) as pdf:
            equal([int(page.obj.Rotate) for page in pdf.pages], [90] * len(pages), 'rotation')


@check('a lost page is reported when files are merged')
def _(result):
    has_pages(result, 'page 1', 'page 2', 'page 4', *ALL)


@check('a page whose drawing is lost is reported', known_fault=UNREADABLE)
def _(result):
    equal(text_of(result.file)[2:], ['page 3', 'page 4'], 'pages that can be read')


@check('pages that nobody counted can be cropped')
def _(result):
    has_pages(result, *ALL)
    with pikepdf.open(result.file) as pdf:
        widths = [float(page.cropbox[2] - page.cropbox[0]) for page in pdf.pages]
        assert max(widths) < 200, f'not cropped to the text: {widths}'


for file, pages in {
    'no-index': ALL,
    'wrong-lengths': ALL,
    'cut-off': FIRST,
    'deep-nesting': ALL,
}.items():

    @check(f'a damaged file can be protected ({file})')
    def _(result, pages=pages):
        has_pages(result, *pages, password='secret')
        try:
            pikepdf.open(result.file).close()
        except pikepdf.PasswordError:
            return
        raise AssertionError('it opens without a password')


@check('the next file can be redacted after one that could not be checked')
def _(result):
    has_pages(result, 'page 1', 'page 2', '', 'page 4')


@check('a repaired file has the pages that could be found')
def _(result):
    has_pages(result, *FIRST)


@check('a repair says which parts are lost', known_fault=UNREADABLE)
def _(result):
    equal(text_of(result.file)[2:], ['page 3', 'page 4'], 'pages that can be read')


@check('a repair puts small faults right')
def _(result):
    has_pages(result, *ALL)


run_checks()
