"""Opens the results of cases/letters.mjs with other programs and compares them with what stands in the samples.

letters.py <samples folder> <results folder> [words in the name of the case]
"""

import sys
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    assert_has_own_fonts,
    assert_hides,
    assert_shows,
    check,
    is_color,
    lines_of,
    pages_of,
    run_checks,
    simple,
)

PORTRAIT, LANDSCAPE = (595, 842), (842, 595)
URDU_LINES = [
    'معاہدہ ملازمت',
    'یہ معاہدہ لاہور میں 15 مارچ 2026 کو طے پایا۔',
    'کل رقم 1,25,000 روپے ہے (بذریعہ چیک)۔',
    'عقد تقديم خدمات رقم 2026/15 مع شركة ABC Trading.',
]
PEOPLE = [[str(number), f'Person{number}', f'{45000 + number:,}.00'] for number in range(1, 41)]


def words_on(page):
    return simple(page.get_text()).split()


def looks_of(path):
    """The font and the colour of each word that stands alone in its look."""
    looks = {}
    for page in pages_of(path):
        blocks = page.get_text('dict')['blocks']
        for line in (line for block in blocks for line in block.get('lines', [])):
            for span in line['spans']:
                looks[span['text'].strip()] = (span['font'], span['color'])
    return looks


@check('report as PDF')
def a_report_has_all_its_pages(result):
    pages = pages_of(result.file)
    sizes = [(round(page.rect.width), round(page.rect.height)) for page in pages]
    assert sizes[0] == PORTRAIT and set(sizes[1:]) == {LANDSCAPE}, f'the sizes are {sizes}'
    assert len(pages) >= 3, 'the long table is on one page'
    rows = []
    for number, page in enumerate(pages, 1):
        text = simple(page.get_text())
        assert f'Page {number} of {len(pages)}' in text, f'wrong number on page {number}: {text}'
        assert 'Quarterly report' in text and 'Confidential' in text, f'no head on page {number}'
        words = words_on(page)
        if number > 1:
            assert words.count('Employee') == 1, f'the first row is not on page {number}'
        rows += [
            words[place - 1 : place + 2]
            for place, word in enumerate(words)
            if word.startswith('Person')
        ]
    assert rows == PEOPLE, f'the rows are {rows}'
    assert_shows(result.file, '1. Step one', '2. Step two', 'Across three columns', 'r2c2')
    assert len(pages[0].get_images()) == 1, 'the picture is missing'
    looks = looks_of(result.file)
    assert 'Bold' in looks['bold'][0] and 'Italic' in looks['italic'][0], f'the looks are {looks}'
    red = looks['red'][1]
    assert is_color(red, 0xC00000), f'the red word has the colour {red:06x}'
    assert_has_own_fonts(result.file)


@check('report as text')
def a_text_has_all_lines(result):
    lines = lines_of(result.file.read_text(encoding='utf-8-sig'))
    for line in ('Quarterly report', 'Words that are bold, italic, red and marked.', '1. Step one'):
        assert line in lines, f'no line "{line}" in {lines[:12]}'
    rows = [line.split() for line in lines if 'Person' in line]
    assert rows == PEOPLE, f'the rows are {rows}'


@check('report as Markdown')
def markdown_has_headings_lists_and_tables(result):
    lines = lines_of(result.file.read_text(encoding='utf-8'))
    for line in (
        '# Quarterly report',
        '## Tables',
        '- First point',
        '1. Step one',
        '2. Step two',
        '| No | Employee | Salary |',
        '| 40 | Person40 | 45,040.00 |',
    ):
        assert line in lines, f'no line "{line}" in {lines[:14]} … {lines[-2:]}'
    [looks] = [line for line in lines if line.startswith('Words that are')]
    assert '**bold**' in looks and '*italic*' in looks, looks


class Page(HTMLParser):
    """The texts of a page by the element that they stand in, and the elements with their attributes."""

    def __init__(self, path):
        super().__init__()
        self.open, self.texts, self.elements = [], {}, []
        self.feed(path.read_text(encoding='utf-8'))

    def handle_starttag(self, tag, attributes):
        self.elements.append((tag, dict(attributes)))
        if tag not in ('meta', 'br', 'img', 'col', 'hr', 'link'):
            self.open.append(tag)

    def handle_endtag(self, tag):
        while self.open and self.open.pop() != tag:
            pass

    def handle_data(self, data):
        if data.strip():
            for tag in set(self.open):
                self.texts.setdefault(tag, []).append(data.strip())


@check('report as HTML')
def a_page_has_headings_lists_and_tables(result):
    page = Page(result.file)
    assert page.texts['h1'] == ['Quarterly report'], page.texts['h1']
    assert page.texts['h2'] == ['Lists', 'Tables'], page.texts['h2']
    assert page.texts['li'] == ['First point', 'Second point', 'Step one', 'Step two']
    cells = [attributes for tag, attributes in page.elements if tag in ('td', 'th')]
    assert any(cell.get('colspan') == '3' for cell in cells), 'no cell goes across three columns'
    assert any(cell.get('rowspan') == '2' for cell in cells), 'no cell goes down two rows'
    [picture] = [attributes for tag, attributes in page.elements if tag == 'img']
    assert picture['src'].startswith('data:image/png;base64,')


@check('Urdu as PDF', 'Urdu as PDF in Nastaliq')
def urdu_words_can_be_found(result):
    """The order of a line that runs from the right depends on the program, so only its words are compared."""
    [page] = pages_of(result.file)
    found = words_on(page)
    for line in URDU_LINES:
        missing = [
            word for word in simple(line).split() if word.strip('().۔') not in ' '.join(found)
        ]
        assert not missing, f'without {missing} of "{line}": {found}'
    places = {word[4]: word for word in page.get_text('words')}
    assert places['45,000'][0] < page.rect.width / 2, 'the first column is on the left'
    assert_has_own_fonts(result.file)
    fonts = {font[3] for font in page.get_fonts()}
    has_nastaliq = any('Nastaliq' in font for font in fonts)
    assert has_nastaliq == ('Nastaliq' in result.name), f'the fonts are {fonts}'


@check('Urdu as Markdown')
def urdu_markdown_has_all_lines(result):
    lines = lines_of(result.file.read_text(encoding='utf-8'))
    assert lines[0] == '# ' + URDU_LINES[0], lines[0]
    assert lines[1:4] == URDU_LINES[1:], lines[1:4]
    assert '| علی | 45,000 |' in lines, lines


@check('Urdu as HTML')
def an_urdu_page_runs_from_the_right(result):
    page = Page(result.file)
    assert page.texts['h1'] == [URDU_LINES[0]]
    for tag in ('h1', 'table'):
        [attributes] = [attributes for name, attributes in page.elements if name == tag]
        [root] = [attributes for name, attributes in page.elements if name == 'html']
        assert 'rtl' in (attributes.get('dir'), root.get('dir')), f'{tag} runs from the left'


@check('two letters, one with Chinese')
def other_letters_are_there(result):
    assert [path.name for path in result.files] == ['urdu_and_arabic.pdf', 'other_scripts.pdf']
    path = result.files[1]
    assert_shows(path, 'Žluťoučký kůň, Ελληνικά, Русский текст, €, ½', 'Order for', 'office')


@check('left_out as PDF')
def the_rest_is_there(result):
    assert_shows(result.file, 'Body in Cambria', 'visible', 'With a comment', '[chart]', 'The end')
    assert_hides(result.file, 'HIDDEN', 'Check with the bank')


run_checks()
