"""Opens what became of PDFs with other programs' libraries: every text and number of the pages has to be there.

from-pdf.py <samples folder> <results folder> [words in the name of the case]
"""

import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree

import docx
import openpyxl
import pptx

sys.path.insert(0, str(Path(__file__).parent))
from common import SAMPLES, check, lines_of, run_checks, simple

WORD = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
LINES = [
    'Employee record of Junaid Ahmed',
    'CNIC 35202-1234567-1, mobile 0300-1234567',
    'Salary Rs. 125,000 from 05/06/2026 (net 98,750.50)',
]
PEOPLE = [f'Person{number} {45000 + number:,}.00' for number in range(1, 41)]
PRIVATE_SIGN = re.compile('[\ue000-\uf8ff]')


def word_text(path):
    """The body, then the page headers and footers. A page number is a field and shows as {PAGE}."""
    with zipfile.ZipFile(path) as package:
        parts = [n for n in package.namelist() if re.match(r'word/(document|header|footer)', n)]
        roots = [ElementTree.fromstring(package.read(name)) for name in parts]
    lines = []
    for root in roots:
        for paragraph in root.iter(WORD + 'p'):
            shown = {WORD + 't': '{}', WORD + 'instrText': '{{{}}}'}
            nodes = [node for node in paragraph.iter() if node.tag in shown]
            lines.append(''.join(shown[node.tag].format(node.text or '') for node in nodes))
    return '\n'.join(lines)


def sheet_text(path):
    book = openpyxl.load_workbook(path)
    rows = [row for sheet in book for row in sheet.iter_rows(values_only=True)]
    return '\n'.join('\t'.join('' if v is None else f'{v}' for v in row) for row in rows)


def slide_text(path):
    """The texts of the shapes, and of tables row by row."""
    texts = []
    for slide in pptx.Presentation(path).slides:
        for shape in slide.shapes:
            if shape.has_text_frame:
                texts.append(shape.text_frame.text)
            elif shape.has_table:
                rows = shape.table.rows
                texts += [' '.join(cell.text for cell in row.cells) for row in rows]
    return '\n'.join(texts)


def text_of(path):
    readers = {'.docx': word_text, '.xlsx': sheet_text, '.pptx': slide_text}
    if path.suffix in readers:
        return readers[path.suffix](path)
    return path.read_text(encoding='utf-8-sig')


LETTERS = {'one_missing': [LINES[0], LINES[1].replace('4', '▯'), LINES[2]]}
# The second page of "second_page" cannot be read, and a note says so.
OTHERS = ('second_page', 'same_code', 'space_missing', 'unicode', 'bitmap', 'hidden_text')


@check(*(f'letters: {name}' for name in (*LETTERS, *OTHERS)))
def every_letter_is_read(result):
    wanted = LETTERS.get(result.name.removeprefix('letters: '), LINES)
    assert lines_of(text_of(result.file)) == wanted, lines_of(text_of(result.file))


INVOICES = dict.fromkeys(
    [
        *('Invoice No. 1001', 'Invoice No. 1002', 'Invoice No. 1003'),
        *('05/06/2026', '06/06/2026', '07/06/2026'),
        *('45,000.00', '61,250.00', '98,700.00'),
    ],
    1,
)
# How often a text has to be there.
TIMES = {
    'invoices to Word': INVOICES | {'Karachi Traders': 1},
    'invoices to Excel': INVOICES | {'Karachi Traders': 1},
    'invoices to text': INVOICES | {'Karachi Traders': 1},
    'invoices to PowerPoint': INVOICES | {'Karachi Traders': 3},
    'page numbers to Word': {
        'Annual report 2026, Karachi Traders': 1,
        'Page {PAGE} of {NUMPAGES}': 1,
    },
    'page numbers to text': {'Annual report 2026, Karachi Traders': 1, 'Page': 0},
    'bank statement to Excel': {
        'Date\tParticulars\tDebit\tCredit\tBalance': 1,
        'Cheque 000123\t2500\t\t7500': 1,
        'Cash deposit\t\t5000\t12500': 1,
        'Transfer\t1000\t\t11350': 1,
    },
    'salary slip to Excel': {
        'House rent allowance\t20000\n': 1,
        'Deductions\t\n': 1,
        'Provident fund\t2500': 1,
    },
    'tight columns to text': {'A3000\tpayable in 30 days': 1},
    'wide letters to text': {'INVOICE': 1, 'CNIC 35202': 1},
    'narrow column to text': {f'Employee {n + 1}\t35202-123456{n}-1': 1 for n in range(4)},
}


@check(*TIMES)
def every_number_is_there_once(result):
    content = text_of(result.file)
    counts = {text: content.count(text) for text in TIMES[result.name]}
    assert counts == TIMES[result.name], f'{counts} in {content[:600]!r}'


def assert_has_people(text):
    found = re.findall(r'Person\d+ [\d,]+\.\d\d', simple(text))
    assert found == PEOPLE, f'{len(found)} of {len(PEOPLE)} rows, first {found[:3]}'


@check('report to Word')
def the_report_can_be_edited(result):
    document = docx.Document(result.file)
    headings = [text.text for text in document.paragraphs if text.style.name.startswith('Heading')]
    assert headings == ['Quarterly report', 'Lists', 'Tables'], f'the headings are {headings}'
    runs = {run.text.strip(): run for text in document.paragraphs for run in text.runs}
    assert runs['bold'].bold and runs['italic'].italic, 'the looks of single words are lost'
    red = runs['red'].font.color.rgb
    assert abs(red[0] - 0xC0) < 3 and red[1] == red[2] == 0, f'the red word is {red}'
    [marked] = [run for text, run in runs.items() if text.startswith('marked')]
    assert 'FFFF00' in marked._r.xml.upper(), 'the marked word is not marked'
    rows = [' '.join(cell.text for cell in row.cells) for t in document.tables for row in t.rows]
    assert_has_people('\n'.join(rows))
    assert len(document.inline_shapes) == 1, 'the picture is missing'


@check('report to Excel')
def salaries_are_numbers(result):
    sheets = openpyxl.load_workbook(result.file)
    rows = [row for sheet in sheets for row in sheet.iter_rows(values_only=True)]
    salaries = {row[1]: row[2] for row in rows if str(row[1]).startswith('Person')}
    assert salaries == {f'Person{number}': 45000 + number for number in range(1, 41)}, salaries


@check('report to PowerPoint')
def every_page_is_a_slide(result):
    text = text_of(result.file)
    for words in ('Quarterly report', 'First point', 'Step one', 'Across three columns'):
        assert words in text, f'"{words}" is missing in {text[:400]}'
    assert not PRIVATE_SIGN.search(text), 'there is a sign without a meaning'
    assert_has_people(text)


@check('report to Markdown')
def markdown_has_headings_and_rows(result):
    text = text_of(result.file)
    lines = lines_of(text)
    assert '# Quarterly report' in lines and '| 40 | Person40 | 45,040.00 |' in lines, lines[:9]
    assert_has_people(text.replace('|', ' '))


@check('first page of the report to Word')
def only_the_first_page_is_there(result):
    text = text_of(result.file)
    assert 'Step one' in text and 'Person' not in text


@check('Urdu to Word', 'Urdu to text')
def urdu_lines_are_as_they_were_written(result):
    """The lines of the Word file, which LibreOffice has printed."""
    written = docx.Document(SAMPLES / 'letters' / 'urdu_and_arabic.docx')
    lines = [simple(line) for line in lines_of(text_of(result.file))]
    for paragraph in written.paragraphs:
        assert simple(paragraph.text) in lines, f'without "{paragraph.text}": {lines}'
    cells = [cell.text for row in written.tables[0].rows for cell in row.cells]
    for text in cells:
        assert any(simple(text) in line for line in lines), f'without "{text}": {lines}'


@check('locked file with the password')
def the_password_opens_the_file(result):
    assert 'A small letter' in text_of(result.file)


run_checks()
