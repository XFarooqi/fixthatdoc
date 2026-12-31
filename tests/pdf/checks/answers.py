"""Judges the results of cases/answers.mjs. Usage: answers.py <samples> <results> [<words in a name>]"""

import sys
from pathlib import Path

import numpy as np
import pikepdf
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, check, draw, equal, run_checks, text_of

VALUES = [
    'Fresh serif words',
    '1,250.00',
    'AB12 34',
    'A longer remark',
    'second one.',
    'Karachi',
    'Tue',
    '****',
    'Right already',
    'Müller (Köln) €5',
    'Sideways',
]
OLD = ['Old words', 'ZZ', 'Lahore', 'should be gone', 'abcd', '????']
NAMES = [
    *('times', 'right', 'comb', 'long', 'city', 'days', 'secret', 'same', 'signs'),
    *('emptied', 'turned', 'ticked', 'look only'),
]


def squeezed(text):
    return ''.join(text.split())


def shows_the_values(path):
    """Two programs read all values on the page and nothing of the old looks."""
    for program in ('poppler', 'mupdf'):
        text = squeezed(' '.join(text_of(path, program)))
        missing = [value for value in VALUES if squeezed(value) not in text]
        equal(missing, [], f'values that {program} does not find')
        equal([word for word in OLD if squeezed(word) in text], [], f'old words in {program}')


@check('flat answers are the values', 'flat answers are the values, also in Urdu')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert '/AcroForm' not in pdf.Root
    shows_the_values(result.file)
    if 'Urdu' in result.name:
        for program in ('poppler', 'mupdf'):
            assert 'کراچی' in text_of(result.file, program)[0], f'no Urdu in {program}'


@check(
    'one new answer brings all looks up to date',
    'one new answer brings all looks up to date, also in Urdu',
)
def _(result):
    sample = SAMPLES / ('old-looks-urdu.pdf' if 'Urdu' in result.name else 'old-looks.pdf')
    with pikepdf.open(result.file) as after, pikepdf.open(sample) as before:
        fields, old = (
            {str(field.T): field for field in pdf.Root.AcroForm.Fields} for pdf in (after, before)
        )
        wanted = {name: str(field.get('/V', '')) for name, field in old.items()} | {
            'emptied': 'now full'
        }
        equal({name: str(field.get('/V', '')) for name, field in fields.items()}, wanted, 'values')
        assert '/NeedAppearances' not in after.Root.AcroForm, 'the looks do not count'
        equal([str(fields[name].AS) for name in ('ticked', 'look only')], ['/On', '/On'], 'boxes')
        same = fields['same'].AP.N.read_bytes() == old['same'].AP.N.read_bytes()
        assert same, 'a look that was right has changed'
    shows_the_values(result.file)
    for words in ('now full', *(['کراچی'] if 'Urdu' in result.name else [])):
        assert words in text_of(result.file)[0], f'"{words}" is not shown'


@check('a sheet shows the values')
def _(result):
    shows_the_values(result.file)


@check('a picture shows the values')
def _(result):
    """The picture has ink where the values are, and none in the field that was emptied."""
    picture = np.asarray(Image.open(result.file).convert('L'))
    scale = picture.shape[0] / 842

    def ink(left, bottom, right, top):
        rows = slice(round((842 - top + 3) * scale), round((842 - bottom - 3) * scale))
        return (picture[rows, round((left + 3) * scale) : round((right - 3) * scale)] < 140).mean()

    assert ink(160, 400, 300, 420) == 0, 'the emptied field shows something'
    for name, place in {
        'times': (160, 780, 270, 804),
        'right': (250, 750, 300, 770),
        'comb': (160, 720, 320, 740),
        'long': (160, 660, 360, 710),
        'city': (160, 590, 200, 610),
        'signs': (160, 430, 260, 450),
        'turned': (500, 600, 520, 760),
        'look only': (160, 340, 176, 356),
    }.items():
        assert ink(*place) > 0.03, f'the field "{name}" is empty: {ink(*place):.3f}'


@check(
    'fields keep their values when a file gets smaller',
    'fields keep their values on turned pages',
    'fields keep their values next to page numbers',
    'fields keep their values under a watermark',
    'fields keep their values on another paper',
    'fields keep their values in grey',
    'fields keep their values in a protected file',
    'fields keep their values outside a black box',
)
def _(result):
    with pikepdf.open(result.file) as after, pikepdf.open(SAMPLES / 'old-looks.pdf') as before:
        fields, wanted = (
            {str(field.T): str(field.get('/V', '')) for field in pdf.Root.AcroForm.Fields}
            for pdf in (after, before)
        )
        equal(sorted(fields), sorted(NAMES), 'fields')
        equal(fields, wanted, 'values')
        is_told = bool(after.Root.AcroForm.get('/NeedAppearances', False))
    if not is_told:  # then the stored looks have to be right
        shows_the_values(result.file)
    assert draw(result.file)[0].min() < 100, 'the page is empty'


run_checks()
