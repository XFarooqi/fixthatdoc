"""Judges the results of cases/forms.mjs. Usage: forms.py <samples> <results> [<words in the name of a case>]"""

import sys
from pathlib import Path

import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from places import PROGRAMS, SAMPLES, check, draw, equal, near, run_checks, text_of

TEXTS = {
    'person.name': 'Sample Person',
    'postcode': '54000',
    'account': '1234 5678',
    'total': '99.50',
    'side': 'Sideways',
    'upright': 'Upright',
    'offset': 'Offset',
    'title': 'Prof',
}
PRINTED = {
    **TEXTS,
    'account': '5',  # every letter has a cell of its own
    'city': 'Karachi',
    'twice': 'Both',
    'remarks': 'Second paragraph.',
    'bare': 'kept value',
    'office': 'LOCKED 77',
}
BOXES = {  # the lower left corner of each box or button of 16 points on page 1
    'news': (160, 470),
    'red': (160, 440),
    'green': (230, 440),
    'blue': (300, 440),
    'Yes': (160, 410),
    'No': (230, 410),
}


def is_printed(path):
    """Every answer stands inside of its own field, however the page is turned or cropped."""
    before, after = pymupdf.open(SAMPLES / 'form.pdf'), pymupdf.open(path)
    for old, new in zip(before, after, strict=True):
        for field in old.widgets():
            if field.field_name not in PRINTED:
                continue
            words = PRINTED[field.field_name]
            found = [
                place
                for place in new.search_for(words)
                if (field.rect + (-1, -1, 1, 1)).contains((place.tl + place.br) / 2)
            ]
            assert found, f'"{words}" is not in the field {field.field_name}'
            if field.field_name == 'total':
                near(found[0].x1, field.rect.x1 - 2, 1.6, 'right end of the total')


def ticked(path):
    """The boxes and buttons that show a blue mark, as two programs draw them."""
    shown = []
    for program in PROGRAMS:
        page = draw(path, program, 144)[0].astype(int)
        colours = {name: page[(842 - y - 8) * 2, (x + 8) * 2] for name, (x, y) in BOXES.items()}
        shown.append({name for name, (red, _, blue) in colours.items() if blue > 150 and red < 90})
    equal(shown[0], shown[1], 'marks in two programs')
    return shown[0]


def fields_of(pdf):
    return {str(field.T): field for field in pdf.Root.AcroForm.Fields}


def states(field):
    return [str(place.AS) for place in field.Kids]


def letters_in_cells(path):
    """The letters of the account number and the middle of each, in points."""
    blocks = pymupdf.open(path)[0].get_text('rawdict')['blocks']
    lines = [line for block in blocks for line in block.get('lines', [])]
    letters = [letter for line in lines for span in line['spans'] for letter in span['chars']]
    found = []
    for letter in letters:
        left, top, right, bottom = letter['bbox']
        is_inside = 160 < left < 400 and 590 < 842 - (top + bottom) / 2 < 610
        if is_inside and letter['c'].strip():
            found.append((letter['c'], (left + right) / 2))
    return found


@check('all kinds of fields are filled in')
def _(result):
    is_printed(result.file)
    equal(ticked(result.file), {'news', 'green', 'No'}, 'marks')
    with pikepdf.open(result.file) as pdf, pikepdf.open(SAMPLES / 'form.pdf') as before:
        fields = fields_of(pdf)
        equal(sorted(fields), sorted(fields_of(before)), 'fields')
        equal({name: str(fields[name].V) for name in TEXTS}, TEXTS, 'values')
        equal(str(fields['city'].V), 'KHI', 'value behind a town')
        equal([str(day) for day in fields['days'].V], ['Tue', 'Sat'], 'days')
        equal(str(fields['colour'].V), '/green', 'button')
        equal(states(fields['colour']), ['/Off', '/green', '/Off'], 'buttons')
        equal(str(fields['member'].V), '/No', 'box')
        equal(states(fields['member']), ['/Off', '/No'], 'boxes with the same name')
        assert '\n' in str(fields['remarks'].V), 'the lines of the remarks were joined'
        assert '/NeedAppearances' not in pdf.Root.AcroForm
    letters = letters_in_cells(result.file)
    equal(''.join(letter for letter, _ in letters), '12345678', 'letters in cells')
    cells = [0, 1, 2, 3, 5, 6, 7, 8]  # the fifth is empty
    wanted = [160 + 20 * (cell + 0.5) for cell in cells]
    near([middle for _, middle in letters], wanted, 1.2, 'middles of the cells')


@check('flat answers become a part of the page')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert '/AcroForm' not in pdf.Root
    equal([list(page.widgets()) for page in pymupdf.open(result.file)], [[], [], []], 'fields')
    is_printed(result.file)
    equal(ticked(result.file), {'news', 'green', 'No'}, 'marks')


@check('one answer leaves the rest as it was')
def _(result):
    equal(ticked(result.file), {'news'}, 'marks')
    with pikepdf.open(result.file) as pdf, pikepdf.open(SAMPLES / 'form.pdf') as before:
        after, old = fields_of(pdf), fields_of(before)
        equal(str(after['bare'].V), 'kept value', 'value')
        looks = [fields['office'].AP.N.read_bytes() for fields in (after, old)]
        assert looks[0] == looks[1], 'a field that nobody touched looks different'
    for program in PROGRAMS:
        assert 'kept value' in text_of(result.file, program)[0], 'a value without a look'


@check('one of two boxes with the same name', 'a plain yes ticks the first of two boxes')
def _(result):
    equal(ticked(result.file), {'Yes'}, 'marks')
    with pikepdf.open(result.file) as pdf:
        equal(str(fields_of(pdf)['member'].V), '/Yes', 'value')


@check('answers can be changed')
def _(result):
    equal(ticked(SAMPLES / 'filled.pdf'), {'news', 'green', 'No'}, 'marks before')
    equal(ticked(result.file), {'blue', 'Yes'}, 'marks')
    with pikepdf.open(result.file) as pdf:
        fields = fields_of(pdf)
        equal(states(fields['member']), ['/Yes', '/Off'], 'boxes with the same name')
        equal(states(fields['colour']), ['/Off', '/Off', '/blue'], 'buttons')
        equal(str(fields['news'].V), '/Off', 'value of an empty box')


@check('answers can be taken back')
def _(result):
    equal(ticked(result.file), {'green'}, 'marks')
    with pikepdf.open(result.file) as pdf:
        fields = fields_of(pdf)
        equal(states(fields['member']), ['/Off', '/Off'], 'boxes with the same name')
        equal([str(fields[name].V) for name in ('member', 'news')], ['/Off', '/Off'], 'values')
        equal(str(fields['colour'].V), '/green', 'the answer that nobody touched')


@check('old looks are drawn anew', 'old looks do not get into flat pages')
def _(result):
    for program in PROGRAMS:
        text = text_of(result.file, program)[0]
        for words in ('new value', 'kept value', 'LOCKED 77'):
            assert words in text, f'{program} does not find "{words}"'
        assert 'stale look' not in text, f'{program} finds the old look'
        equal('New Name' in text, 'anew' in result.name, f'the new name in {program}')
    with pikepdf.open(result.file) as pdf:
        form = pdf.Root.get('/AcroForm')
        # Otherwise the programs draw the fields anew, and the look in the file is not what they show.
        assert form is None or '/NeedAppearances' not in form, 'the looks do not count'
        equal(form is None, 'flat' in result.name, 'a file without fields')


@check('the second form inside of a file is taken out')
def _(result):
    with pikepdf.open(result.file) as pdf:
        assert '/XFA' not in pdf.Root.AcroForm
        equal(str(fields_of(pdf)['person.name'].V), 'X', 'value')


@check('an answer that is too long is reported and kept')
def _(result):
    with pikepdf.open(result.file) as pdf:
        value = str(fields_of(pdf)['total'].V)
    assert value.startswith('a very long text') and value.endswith('tiny letters'), value


run_checks()
