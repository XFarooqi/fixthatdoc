"""
Checks what the tools that arrange pages made of the cases in cases/pages.mjs.
Usage: pages.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from pathlib import Path

import pikepdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    changed_pixels,
    check,
    equal,
    letter_sizes,
    pages_that_differ,
    run_checks,
    sizes_of,
    text_of,
    words_of,
)

A4, A5 = (595.3, 841.9), (419.5, 595.3)


def is_near(got, wanted, distance, what):
    assert abs(got - wanted) <= distance, f'{what}: {got:.2f} instead of {wanted:.2f}'


def have_sizes(result, *wanted):
    """The sizes of all pages, in points. A point more or less does not matter."""
    sizes = sizes_of(result.file)
    equal(len(sizes), len(wanted), 'pages')
    for number, (size, right) in enumerate(zip(sizes, wanted, strict=True), 1):
        is_near(size[0], right[0], 1, f'width of page {number}')
        is_near(size[1], right[1], 1, f'height of page {number}')


def scale_of(before, after):
    """How much larger the words of a page have become. They must all have moved together."""
    equal([word[0] for word in after], [word[0] for word in before], 'words')
    first_before, first_after = before[0], after[0]
    scale = (first_after[3] - first_after[1]) / (first_before[3] - first_before[1])
    for old, new in zip(before, after, strict=True):
        for side in (1, 2, 3, 4):
            shift = first_after[side] - first_before[side] * scale
            is_near(new[side], old[side] * scale + shift, 1, f'place of "{new[0]}"')
    return scale


# ---------- unusual pages


@check('numbers stand in their place on pages that end while they are turned or scaled')
def _(result):
    strip = [{'page': page, 'x': 0.4, 'y': 0.94, 'w': 0.2, 'h': 0.05} for page in range(5)]
    equal(changed_pixels(SAMPLES / 'open-state.pdf', result.file, strip), {}, 'other changes')
    for number, words in enumerate(words_of(result.file), 1):
        shown = words[-3:]
        equal([word[0] for word in shown], [str(number), '/', '5'], 'number')
        is_near((shown[0][1] + shown[-1][3]) / 2, 595 / 2, 3, f'middle of number {number}')
        equal(letter_sizes(result.file, number - 1, r'/ 5'), [10], f'size of number {number}')


@check('a watermark stands in its place on pages that end while they are turned or scaled')
def _(result):
    for number, words in enumerate(words_of(result.file), 1):
        marks = [word for word in words if word[0] == 'Copy']
        equal(len(marks), 1, f'marks on page {number}')
        _, left, top, right, bottom = marks[0]
        assert left > 595 / 2 and right < 595, f'page {number}: from {left:.0f} to {right:.0f}'
        assert 0 < top < bottom < 842 / 4, f'page {number}: from {top:.0f} to {bottom:.0f}'


@check('pages that end while they are turned or scaled go to other paper as they look')
def _(result):
    have_sizes(result, *[A5] * 5)
    pages = zip(words_of(SAMPLES / 'open-state.pdf'), words_of(result.file), strict=True)
    for number, (before, after) in enumerate(pages, 1):
        is_near(scale_of(before, after), 595.3 / 841.9, 0.01, f'scale of page {number}')


@check('pages that end while they are turned or scaled go on a sheet as they look')
def _(result):
    before = [word for page in words_of(SAMPLES / 'open-state.pdf') for word in page]
    after = [word for page in words_of(result.file) for word in page]
    equal([word[0] for word in after], [word[0] for word in before], 'words')
    scales = [(new[4] - new[2]) / (old[4] - old[2]) for old, new in zip(before, after, strict=True)]
    is_near(min(scales), max(scales), 0.02, 'scales of the pages')


@check('every page has the size of the new paper, also when it counts in larger units')
def _(result):
    have_sizes(result, A4, A4, A4)
    with pikepdf.open(result.file) as pdf:
        units = [float(page.obj.get('/UserUnit', 1)) for page in pdf.pages]
        equal(units, [1, 1, 1], 'units, which many programs do not know')
    pages = zip(words_of(SAMPLES / 'larger-units.pdf'), words_of(result.file), strict=True)
    for number, (before, after) in enumerate(pages, 1):
        is_near(scale_of(before, after), 1, 0.01, f'scale of page {number}')


@check('numbers have the same size on pages that count in larger units')
def _(result):
    sizes = [letter_sizes(result.file, page, r'/ 3') for page in (0, 1, 2)]
    equal(sizes, [[10], [10], [10]], 'sizes of the numbers')


@check('a blank page has the size of the page before it, also when that counts in larger units')
def _(result):
    have_sizes(result, A4, A4, A4)


# ---------- layers


def hides_layers(path, *pages):
    """The pages look as they do in the sample, where two of three layers are off."""
    equal(pages_that_differ(path, pages), [], 'pages that look different')
    text = ' '.join(text_of(path, 'mupdf'))
    assert 'Offer, page' in text, 'the text is lost'


@check('hidden layers stay hidden in extracted pages')
def _(result):
    hides_layers(result.file, ('hidden-layers', 2), ('hidden-layers', 3))


@check('hidden layers stay hidden when pages are removed')
def _(result):
    hides_layers(result.file, ('hidden-layers', 2), ('hidden-layers', 3))


@check('hidden layers stay hidden in merged files')
def _(result):
    others = [('open-state', page) for page in range(1, 6)]
    hides_layers(result.file, *others, *[('hidden-layers', page) for page in (1, 2, 3)])


@check('hidden layers stay hidden in split files')
def _(result):
    for number, path in enumerate(result.files, 1):
        hides_layers(path, ('hidden-layers', number))


@check('hidden layers stay hidden on sheets with several pages')
def _(result):
    for program in ('poppler', 'mupdf'):
        text = ' '.join(text_of(result.file, program))
        assert 'Offer, page 3' in text, f'{program}: the text is lost'
        assert 'DRAFT' not in text and 'remarks' not in text, f'{program}: a hidden layer is shown'


# ---------- forms

ANSWERS = {'name': 'Sana Malik', 'agree': '/Yes', 'kind': '/New', 'number': '77-4410'}


def fields_of(path):
    """{ name: (value, pages where it stands) } of all fields at the top of the list."""
    with pikepdf.open(path) as pdf:
        numbers = {page.objgen: number for number, page in enumerate(pdf.pages, 1)}
        fields = {}
        for field in pdf.Root.AcroForm.Fields:
            places = field.get('/Kids', [field])
            name = str(field.T)
            assert name not in fields, f'two fields with the name "{name}"'
            fields[name] = (str(field.V), sorted({numbers[place.P.objgen] for place in places}))
            for place in places:
                on_page = [entry.objgen for entry in place.P.Annots]
                assert place.objgen in on_page, f'"{name}" is not on its page'
        return fields


@check('a page that is used twice keeps its answers in both places')
def _(result):
    equal(
        pages_that_differ(result.file, [('answers', 1), ('answers', 2), ('answers', 1)]),
        [],
        'pages',
    )
    fields = fields_of(result.file)
    copies = {name + '_2': (value, [3]) for name, value in ANSWERS.items()}
    originals = {name: (value, [1]) for name, value in ANSWERS.items()}
    originals['number'] = (ANSWERS['number'], [1, 2])
    equal(fields, originals | copies, 'fields')


@check('a file that is merged with itself keeps all answers')
def _(result):
    pages = [('answers', page) for page in (1, 2, 1, 2)]
    equal(pages_that_differ(result.file, pages), [], 'pages that look different')
    values = sorted(value for value, _ in fields_of(result.file).values())
    equal(values, sorted([*ANSWERS.values()] * 2), 'values')


@check('a page keeps its answers without the other page')
def _(result):
    equal(pages_that_differ(result.file, [('answers', 2)]), [], 'pages that look different')
    equal(fields_of(result.file), {'number': (ANSWERS['number'], [1])}, 'fields')


# ---------- bookmarks


@check('bookmarks in very many levels are carried over')
def _(result):
    equal(text_of(result.file), ['chapter 2', 'chapter 3'], 'pages')
    with pikepdf.open(result.file) as pdf:
        pages = [page.objgen for page in pdf.pages]
        entry, levels = pdf.Root.Outlines, 0
        while '/First' in entry:
            entry = entry.First
            levels += 1
            if '/Dest' in entry:
                assert entry.Dest[0].objgen in pages, f'"{entry.Title}" leads to a lost page'
    assert levels > 15000, f'only {levels} levels are left'


run_checks()
