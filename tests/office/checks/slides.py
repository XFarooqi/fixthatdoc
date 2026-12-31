"""Compares what became of the files of samples/slides.py with what PowerPoint shows for them.

slides.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from pathlib import Path

import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    INCH,
    assert_has_own_fonts,
    assert_hides,
    assert_shows,
    check,
    pages_of,
    rows_of,
    run_checks,
)

LINES = {
    'lists': [
        """
        1. Scope
        a) first part
        b) second part
        2. Price
        a) begins again
        without a number
        3. Payment
        7. other start
        8. goes on
        I. other kind
        no number
        I. after that""",
        """
        4 arabicPlain
        (D) alphaUcParenBoth
        iv. romanLcPeriod
        ث- arabic1Minus
        ✓ a tick
        ➢ an arrow
        § a section""",
    ],
    'texts': [
        """
        Sales up → profit up
        Voilà à la carte
        Paid ✓
        Area (1/2)bh
        Slide 5 of 05/06/2026
        Total 12,50,000"""
    ],
    'layouts': [
        """
        Two columns
        • Left column • Right column""",
        """
        Dark slide
        • White on black""",
    ],
    'covered': [
        """
        Under glass
        Under a marker
        White on glass"""
    ],
    'table_style': ['Item Rate\nRice 250\nSugar -99.50\nSum 150.50'],
    'covered_strict': ['Under glass\nUnder a marker\nWhite on glass'],
    'pointed': [
        'All of it has\nto be in the\nshape, from\nfirst to last',
        'All of it has\nto be in the\nshape, from\nfirst to last',
        'All of it has to be in\nthe shape, from\nfirst to last',
    ],
    'diagrams': [
        'Plan the work\nCheck the sums',
        '[diagram: Plan the work | Check the sums]',
    ],
}
# The way in which a text runs: to the right, down, to the left, up.
RIGHT, DOWN, LEFT, UP = (1, 0), (0, 1), (-1, 0), (0, -1)
DIRECTIONS = {
    'Runs vert': DOWN,
    'Runs vert270': UP,
    'On its head': LEFT,
    'Turned and flipped': RIGHT,
    'G1': DOWN,
    'G2': DOWN,
    'M1': RIGHT,
    'M2': RIGHT,
    'V1': LEFT,
    'V2': LEFT,
}
# The shapes in the groups, and how far the second one is from the first one, in inches: across and down.
GROUPS = {'G': (0, 1.5), 'M': (-1.5, 0), 'V': (1.5, 0)}
RATES = ['Item', 'Rate', 'Rice', '250', 'Sugar', '-99.50']
# The places of the tables in inches, and what the lines between their cells have to look like.
TABLES = {
    'standard style': ((0.3, 0.3), 'white'),
    'grid style': ((5, 0.3), 'black'),
    'no style': ((0.3, 2.3), None),
    'own lines': ((5, 2.3), 'red'),
}
LINE_COLORS = {'white': (1, 1, 1), 'black': (0, 0, 0), 'red': (1, 0, 0)}


def lines_on(page):
    """The words of a page, line by line."""
    lines = []
    for left, top, _, bottom, word, *_ in sorted(page.get_text('words'), key=lambda word: word[3]):
        middle = (top + bottom) / 2
        if not lines or middle > lines[-1]['bottom'] - 2:
            lines.append({'bottom': bottom, 'words': []})
        lines[-1]['words'].append((left, word))
    return [' '.join(word for _, word in sorted(line['words'])) for line in lines]


def without_spaces(lines):
    """The width of a bullet decides whether there is a space after it."""
    return [''.join(line.split()) for line in lines]


def is_visible(page, area):
    """Whether something stands out in an area of a page: a text can be there without being seen."""
    pixels = page.get_pixmap(clip=area, dpi=100, colorspace=pymupdf.csGRAY).samples
    return max(pixels) - min(pixels) > 80


def assert_can_be_seen(pages):
    for page in pages:
        for word in page.get_text('words'):
            assert is_visible(page, word[:4]), f'"{word[4]}" cannot be seen'


def is_near(color, wanted):
    """Whether two colours look the same. Their parts go from 0 to 255 and are rounded in a PDF."""
    return all(abs(part - other) < 3 for part, other in zip(color, wanted, strict=True))


def color_at(page, x, y):
    area = pymupdf.Rect(x, y, x + 4, y + 4)
    return page.get_pixmap(clip=area).pixel(1, 1)


def spans_of(page):
    blocks = page.get_text('dict')['blocks']
    lines = [line for block in blocks for line in block.get('lines', [])]
    return [(line['dir'], span) for line in lines for span in line['spans']]


def slides_with_their_lines(result):
    """The pages of the PDF, after a look at the lines on each of them."""
    pages = pages_of(result.file)
    wanted = LINES[result.name]
    assert len(pages) == len(wanted), f'{len(pages)} pages instead of {len(wanted)}'
    for number, (page, text) in enumerate(zip(pages, wanted, strict=True), 1):
        found = lines_on(page)
        is_right = without_spaces(found) == without_spaces(rows_of(text))
        assert is_right, f'slide {number} shows {found} instead of {rows_of(text)}'
    assert_can_be_seen(pages)
    return pages


@check('lists', 'covered', 'covered_strict', 'pointed')
def the_lines_are_right(result):
    slides_with_their_lines(result)


@check('texts')
def an_amount_ends_at_its_tab_stop(result):
    """The stop is 5 inches from the start of the text."""
    [page] = slides_with_their_lines(result)
    [end] = [word[2] for word in page.get_text('words') if word[4] == '12,50,000']
    stop = (0.5 + 0.1 + 5) * INCH
    assert abs(end - stop) < 2, f'the amount ends at {end} instead of {stop:.0f}'


def lines_inside(drawings, place):
    """The colours of the lines between the cells of a table: without its outer edge."""
    return {
        item['fill']
        for item in drawings
        if place.contains(item['rect'].tl + (2, 2))
        and min(item['rect'].width, item['rect'].height) < 4
        and place.x0 + 9 < item['rect'].x0 < place.x1 - 9
    }


@check('tables')
def tables_have_their_lines_and_order(result):
    [page] = pages_of(result.file)
    drawings = page.get_drawings()
    for name, ((left, top), color) in TABLES.items():
        place = pymupdf.Rect(left, top, left + 4, top + 1.2) * INCH
        words = [word[4] for word in page.get_text('words', clip=place)]
        assert sorted(words) == sorted(RATES), f'the table with the {name} has {words}'
        lines = lines_inside(drawings, place)
        wanted = {LINE_COLORS[color]} if color else set()
        assert lines == wanted, f'the table with the {name} has {lines} instead of {color} lines'
    places = {word[4]: word for word in page.get_text('words')}
    assert places['1,250'][0] < places['علی'][0], (
        'the first column of the Urdu table is on the left'
    )
    height = places['8'][1] - places['1'][1]
    assert abs(height - 7 * 0.25 * INCH) < 4, f'seven low rows are {height:.0f} points high'
    assert_can_be_seen([page])


@check('table_style')
def a_table_has_the_colours_of_its_style(result):
    [page] = slides_with_their_lines(result)
    red, white, grey, green = (192, 0, 0), (255, 255, 255), (217, 217, 217), (0, 176, 80)
    for row, wanted in enumerate([red, white, white, grey]):
        color = color_at(page, 3.9 * INCH, (0.65 + 0.4 * row) * INCH)
        assert is_near(color, wanted), f'row {row + 1} has the colour {color}'
    lines = [item['fill'] for item in page.get_drawings() if item['rect'].height < 4]
    assert lines, 'there are no lines between the rows'
    for color in {tuple(round(part * 255) for part in line) for line in lines}:
        assert is_near(color, green), f'a line has the colour {color}'
    bold = {span['text'].strip() for _, span in spans_of(page) if 'Bold' in span['font']}
    assert bold == {'Sum', '150.50'}, f'{bold} is bold'


@check('layouts')
def slides_take_the_looks_of_their_layout(result):
    two_columns, dark = slides_with_their_lines(result)
    columns = {
        (round(span['size'], 1), round(span['origin'][1], 1))
        for _, span in spans_of(two_columns)
        if span['text'].strip().startswith(('Left', 'Right'))
    }
    assert len(columns) == 1, f'the columns have the sizes and heights {columns}'
    corner = color_at(dark, 10, 10)
    assert corner == (0, 0, 0), f'the dark slide has the colour {corner}'


@check('turned')
def texts_turn_with_their_shapes(result):
    [page] = pages_of(result.file)
    found = {
        span['text'].strip(): (tuple(round(part) for part in direction), span['origin'])
        for direction, span in spans_of(page)
        if span['text'].strip()
    }
    directions = {text: direction for text, (direction, _) in found.items()}
    assert directions == DIRECTIONS
    for name, (across, down) in GROUPS.items():
        (left, top), (other_left, other_top) = (found[f'{name}{number}'][1] for number in (1, 2))
        distance = (round((other_left - left) / INCH, 1), round((other_top - top) / INCH, 1))
        assert distance == (across, down), f'the second shape of group {name} is {distance} away'
    assert_can_be_seen([page])


@check('diagrams')
def texts_stand_beside_the_circles_of_a_diagram(result):
    """The circles are one inch wide and begin one inch from the left."""
    pages = slides_with_their_lines(result)
    starts = [round(span['origin'][0] / INCH, 1) for _, span in spans_of(pages[0])]
    assert starts == [2.6, 2.6], f'the texts begin at {starts} inches'


@check('left_out')
def hidden_slides_and_notes_stay_out(result):
    assert_shows(result.file, 'Many shapes', 'Slide with notes', 'Slide with a chart')
    assert_hides(result.file, 'Hidden slide', 'Words for the speaker')
    assert len(pages_of(result.file)) == 3
    assert_has_own_fonts(result.file)


@check('hidden slides on request')
def a_hidden_slide_comes_in_its_place(result):
    texts = [page.get_text() for page in pages_of(result.file)]
    assert 'Hidden slide' in texts[2] and len(texts) == 4, f'the slides show {texts}'
    assert_hides(result.file, 'Words for the speaker')


run_checks()
