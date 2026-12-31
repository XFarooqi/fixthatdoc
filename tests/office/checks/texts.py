"""Opens the results of cases/texts.mjs with other programs and compares them with the samples.

texts.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from pathlib import Path

import docx

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    assert_has_own_fonts,
    assert_hides,
    assert_shows,
    check,
    is_color,
    pages_of,
    run_checks,
)

RED = 0xC00000
A3_WIDE = (1191, 842)


def spans_of(path):
    for page in pages_of(path):
        for block in page.get_text('dict')['blocks']:
            for line in block.get('lines', []):
                yield from line['spans']


def headings_of(document):
    """The texts of the headings, each with its level."""
    named = [(paragraph.style.name, paragraph.text) for paragraph in document.paragraphs]
    return [(int(name.split()[1]), text) for name, text in named if name.startswith('Heading')]


def tables_of(document):
    return [[[cell.text for cell in row.cells] for row in table.rows] for table in document.tables]


def runs_of(document):
    return [run for paragraph in document.paragraphs for run in paragraph.runs]


@check('saved page as PDF')
def a_page_is_as_it_was_saved(result):
    assert_shows(result.file, 'Price list', 'Item', 'Pen', '1.50', 'two and a half', '1,250')
    [heading] = [span for span in spans_of(result.file) if 'Red heading' in span['text']]
    assert is_color(heading['color'], RED), f'the heading has the colour {heading["color"]:06x}'
    assert_has_own_fonts(result.file)


@check('saved page as Word')
def a_page_keeps_its_structure(result):
    document = docx.Document(result.file)
    assert headings_of(document) == [(1, 'Price list'), (2, 'Red heading')]
    assert tables_of(document) == [[['Item', 'Price'], ['Pen', '1.50']]]
    lists = [
        paragraph.text for paragraph in document.paragraphs if paragraph._p.xpath('.//w:numPr')
    ]
    assert lists == ['one', 'two', 'two and a half'], f'the lists have {lists}'
    [urdu] = [paragraph for paragraph in document.paragraphs if '1,250' in paragraph.text]
    assert urdu._p.xpath('./w:pPr/w:bidi'), 'the Urdu line runs from the left'


@check('pasted page as PDF')
def a_pasted_page_is_there(result):
    assert_shows(result.file, 'Pasted')
    red = [span['text'] for span in spans_of(result.file) if span['color'] == 0xFF0000]
    assert red, 'the red line is not red'


@check('Markdown as PDF')
def markdown_becomes_a_document(result):
    assert_shows(
        result.file, 'Project notes', '2. Second', '3. Third', 'A quoted line.', 'let total = 10;'
    )
    assert_hides(result.file, '**', '##', '|', '```')
    links = [link['uri'] for page in pages_of(result.file) for link in page.get_links()]
    assert links and set(links) == {'https://example.com'}, f'the links are {links}'


@check('Markdown as Word')
def markdown_keeps_its_structure(result):
    document = docx.Document(result.file)
    assert headings_of(document) == [(1, 'Project notes'), (2, 'Tasks')]
    assert tables_of(document) == [[['Name', 'Quantity'], ['Pen', '10'], ['دفتر', '5']]]
    looks = {run.text: (run.bold, run.italic) for run in runs_of(document)}
    assert looks['bold'][0] and looks['italic'][1], f'the looks are {looks}'


@check('Markdown as plain text')
def the_signs_of_markdown_stay(result):
    assert_shows(result.file, '# Project notes', 'Some **bold**, *italic*', '| Pen | 10 |')


@check('text as PDF on wide paper')
def paper_font_and_size_are_as_chosen(result):
    [page] = pages_of(result.file)
    size = (round(page.rect.width), round(page.rect.height))
    assert size == A3_WIDE, f'the page is {size}'
    assert_shows(result.file, 'Shopping list', '1. Rice 5 kg', '2. Sugar 2 kg')
    [first] = [span for span in spans_of(result.file) if 'Shopping' in span['text']]
    assert round(first['size']) == 12, f'the letters have the size {first["size"]}'
    assert 'Tinos' in first['font'] or 'Serif' in first['font'], f'the font is {first["font"]}'


@check('pasted text as PDF')
def pasted_text_is_there(result):
    assert_shows(result.file, 'English line 123')
    assert 'اردو' in ''.join(page.get_text() for page in pages_of(result.file))


@check('text as Word')
def every_line_is_a_paragraph(result):
    paragraphs = docx.Document(result.file).paragraphs
    lines = [paragraph.text.replace('\u00a0', ' ') for paragraph in paragraphs]
    wanted = ['Shopping list', '', '  1. Rice    5 kg', '  2. Sugar   2 kg', 'یہ اردو متن ہے']
    assert lines[:5] == wanted, f'the lines are {lines}'


@check('pasted Markdown as Word')
def pasted_markdown_keeps_its_structure(result):
    document = docx.Document(result.file)
    assert headings_of(document) == [(1, 'عنوان')]
    assert [paragraph.text for paragraph in document.paragraphs][1:3] == ['one', 'two']


@check('text in an old Arabic character set')
def arabic_letters_are_right(result):
    lines = [paragraph.text for paragraph in docx.Document(result.file).paragraphs]
    assert lines[:2] == ['الاسم والمدينة', 'علي من الرياض'], f'the lines are {lines}'


run_checks()
