"""Compares what became of the files of samples/sheets.py with what Excel shows for them.

sheets.py <samples folder> <results folder> [words in the name of the case]
"""

import bisect
import csv
import datetime
import json
import sys
from html.parser import HTMLParser
from pathlib import Path

import openpyxl
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import assert_has_own_fonts, assert_hides, assert_shows, check, rows_of, run_checks

RED = 0xFF0000

# What Excel shows. A number that is only marked in red has a minus sign here, because a CSV file has no colours.
SHOWN = {
    'minus': """
        Format | Negative | Positive | Large negative
        lakh | -5,000 | 5,000 | -1,250,000
        red | -5,000.00 | 5,000.00 | -1,250,000.00
        red and minus | -5,000 | 5,000 | -1,250,000
        brackets | (5,000) | 5,000 | (1,250,000)
        thousands | -5000 | 5.0K | -1250000
        side | 5,000 Cr | 5,000 Dr | 1,250,000 Cr
        accounting | Rs(5,000.00) | Rs5,000.00 | Rs(1,250,000.00)""",
    'own_condition': """
        Negative | Positive
        -1,250,000 | 5,000""",
    'without_quotes': """
        Date | With time | Rupees | Dirhams | Share
        05.06.2026 | 05.06.2026 14:30 | Rs. 125,000 | -AED 1,250.50 | 17.5 %""",
    'long_numbers': """
        What | Value
        CNIC | 3520212345671
        phone | 923001234567
        negative | -3520212345671
        decimals | 123456789012.34
        text | 03001234567""",
    'dates': """
        Standard | With time | Fixed | Islamic | Duration | Negative | Hidden
        05-Jun-2026 | 05-Jun-2026 14:30 | 05/06/2026 | 05-Jun-2026 | 49:30 | -3:00 |""",
    'days_from_1904': """
        Day | Number
        05/06/2026 | 5""",
    'merged': """
        Department | Name | Basic | Secret | Net
        Accounts | Person 1 | 101 | 901 | 1
         | Person 2 | 102 | 902 | 2
         | Person 3 | 103 | 903 | 3
         | Person 4 | 104 | 904 | 4
        Sales | Person 5 | 105 | 905 | 5
         | Person 6 | 106 | 906 | 6
         | Person 7 | 107 | 907 | 7
         | Person 8 | 108 | 908 | 8
        Total of all | | | |
         | Checked twice | | |""",
    'ticks': """
        Name | Monday | Tuesday | Note
        Ali | ✓ | ✗ | Müller
        Sana | ✗ | ✓ | ✓ here""",
    'large_size': """
        Name | Ali
         |
        Rest |""",
    'far_colour': """
        Name | Ali
        City | Lahore""",
}
PLAIN = {
    'dates': """
        Standard | With time | Fixed | Islamic | Duration | Negative | Hidden
        2026-06-05 | 2026-06-05T14:30:00 | 2026-06-05 | 2026-06-05 | 49:30:00 | -03:00:00 | 777""",
    'days_from_1904': """
        Day | Number
        2026-06-05 | 5""",
}
# Without the hidden rows and columns.
PRINTED = {
    **SHOWN,
    'minus': SHOWN['minus']
    .replace('-5,000.00 | 5', '5,000.00 | 5')
    .replace('-1,250,000.00', '1,250,000.00'),
    'merged': """
        Department | Basic | Net
        Accounts | 102 | 2
         | 103 | 3
         | 104 | 4
        Sales | 105 | 5
         | 107 | 7
         | 108 | 8
        Total of all | |
         | Checked twice |""",
    'far_text': """
        Name | Ali
        City | Lahore""",
}
# On paper, the text of merged cells stands at the bottom.
ON_PAPER = {
    **PRINTED,
    'merged': """
        Department | Basic | Net
         | 102 | 2
         | 103 | 3
        Accounts | 104 | 4
         | 105 | 5
         | 107 | 7
        Sales | 108 | 8
        Total of all | |
         | Checked twice |""",
}
AREAS = {
    'Areas': [[f'R{row}C{column}' for column in range(1, 9)] for row in range(1, 13)],
    'Secret': [['Behind']],
    'Last': [['Name', 'Ali'], ['City', 'Lahore']],
}
PRINTED_AREAS = [
    [['R1C1', 'R1C2'], ['R2C1', 'R2C2']],
    [['R6C4', 'R6C5'], ['R7C4', 'R7C5']],
    [['Name', 'Ali'], ['City', 'Lahore']],
]
LAKHS = r'##\,##\,##0'
DAY = r'dd\/mm\/yyyy'
CELLS = {
    'pakistan.csv': {
        'A2': ('0012', None),
        'C2': ('03001234567', None),
        'C3': ('+923001234567', None),
        'D2': ('35202-1234567-1', None),
        'D4': (3520212345671, '0'),
        'E2': (1250000, LAKHS),
        'E3': (125000, f'"Rs. "{LAKHS}"/-"'),
        'E4': (500, '"PKR "0'),
        'F2': (-5000, '#,##0.00'),
        'F3': (-1250.5, '(#,##0.00)'),
        'F4': ('5,000.00 Cr', None),
        'G2': (datetime.datetime(2026, 6, 5), DAY),
        'G3': (datetime.datetime(2026, 12, 31), DAY),
        'G4': (datetime.datetime(2026, 7, 1), DAY),
        'H2': ('1/2/26', None),
    },
    'comma.csv': {
        'B2': (1234.56, '#,##0.00'),
        'C2': (1.234, '0.000'),
        'D2': (2000, '#,##0'),
        'B3': (99.9, '0.00'),
        'C3': (0.5, '0.0'),
        'D3': (3, '0'),
    },
    'no_heading.csv': {
        'A1': ('Rice', None),
        'B1': (1.5, '0.0'),
        'D1': (3.5, '0.0'),
        'D2': (6.5, '0.0'),
    },
    'unclear.csv': {'B2': ('1,234', None), 'B3': ('2.000', None)},
    'cards.json': {
        'A2': ('4123456789012345678', None),
        'A3': ('4123456789012345679', None),
        'B2': (3520212345671, '0'),
        'C2': (1250.5, None),
        'C3': (-3, None),
        'D2': ('123456789012345678', None),
        'D3': ('a "quoted" 1234567890123456', None),
    },
    'lines.json': {'A2': (1, None), 'B2': ('00x', None), 'A3': (2, None)},
    'quotes.csv': {
        'A2': ('Ali; Khan', None),
        'B2': ('00042', None),
        'C2': (1234.5, '#,##0.00'),
        'D2': (datetime.datetime(2026, 1, 31), 'yyyy-mm-dd'),
        'E2': ('say "hi"\nline2', None),
        'B3': ('12345678901234567890', None),
        'C3': (-5, '0'),
        'D3': ('05/06/2026', None),
        'E3': ('+92 300 1234567', None),
    },
    'open_quote.csv': {'A2': (1, '0'), 'B2': ('"open', None), 'A4': (3, '0'), 'B4': ('y', None)},
    'arabic_windows.csv': {'A2': ('علي', None), 'B2': ('الرياض', None)},
    'french_windows.csv': {'A2': ('Hélène', None), 'B2': ('Orléans', None)},
}


def cells_of(text):
    return [[cell.strip() for cell in line.split('|')] for line in rows_of(text)]


def assert_same(found, wanted):
    """Compares two tables, row by row."""
    for number, (is_row, should_row) in enumerate(zip(found, wanted), 1):
        cells = [(cell or '').strip() for cell in is_row]
        assert cells == should_row, f'row {number} is {cells} instead of {should_row}'
    assert len(found) == len(wanted), f'{len(found)} rows instead of {len(wanted)}'


def csv_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as file:
        return list(csv.reader(file))


class Tables(HTMLParser):
    """The rows of the tables of a page. Merged cells only have a text in the first place, as in a PDF."""

    def __init__(self):
        super().__init__()
        self.tables, self.covered, self.cell = [], set(), None

    def handle_starttag(self, tag, attributes):
        values = dict(attributes)
        if tag == 'table':
            self.tables.append([])
            self.covered = set()
        elif tag == 'tr':
            self.tables[-1].append([])
        elif tag in ('td', 'th'):
            row = self.tables[-1][-1]
            place = len(self.tables[-1]) - 1
            while (place, len(row)) in self.covered:
                row.append('')
            columns, rows = int(values.get('colspan', 1)), int(values.get('rowspan', 1))
            self.covered |= {
                (place + r, len(row) + c) for r in range(1, rows) for c in range(columns)
            }
            row.extend([''] * columns)
            self.cell = len(row) - columns

    def handle_endtag(self, tag):
        if tag in ('td', 'th'):
            self.cell = None

    def handle_data(self, data):
        if self.cell is not None:
            self.tables[-1][-1][self.cell] += data


def html_tables(path):
    page = Tables()
    page.feed(path.read_text(encoding='utf-8'))
    return page.tables


def line_places(places):
    """The places of the lines of a table. Lines side by side count as one."""
    lines = []
    for place in sorted(places):
        if not lines or place - lines[-1] > 2:
            lines.append(place)
    return lines


def pdf_table(page):
    """The table of a page, from the places of its lines and words."""
    lines = [drawing['rect'] for drawing in page.get_drawings()]
    columns = line_places(line.x0 for line in lines if line.height > line.width)
    rows = line_places(line.y0 for line in lines if line.width > line.height)
    table = [[''] * (len(columns) - 1) for _ in rows[1:]]
    for left, top, right, bottom, word, *_ in page.get_text('words'):
        row = bisect.bisect(rows, (top + bottom) / 2) - 1
        column = bisect.bisect(columns, (left + right) / 2) - 1
        if 0 <= row < len(table) and 0 <= column < len(table[0]):
            table[row][column] = f'{table[row][column]} {word}'.strip()
    return table


def pdf_tables(path):
    with pymupdf.open(path) as document:
        return [pdf_table(page) for page in document]


def cases(kind, tables, ending=''):
    """The cases about Excel files of this kind of result, with what they have to show."""
    return {f'Excel {name} as {kind}': cells_of(text) for name, text in tables.items()}


OLD_SHEETS = ['minus', 'long_numbers', 'days_from_1904', 'merged', 'ticks']


def old_cases(kind, tables):
    """The cases about the same sheets in old formats."""
    return {
        f'old format {name}.{ending} as {kind}': cells_of(tables[name])
        for name in OLD_SHEETS
        for ending in ('xls', 'ods')
    }


AS_CSV = {
    **cases('CSV', SHOWN),
    **cases('plain values', PLAIN),
    **old_cases('CSV', SHOWN),
}
AS_HTML = cases('HTML', PRINTED)
AS_PDF = {**cases('PDF', ON_PAPER), **old_cases('PDF', ON_PAPER)}


@check(*AS_CSV)
def the_rows_are_those_of_excel(result):
    assert_same(csv_rows(result.file), AS_CSV[result.name])


@check(*AS_HTML)
def the_table_is_that_of_excel(result):
    assert_same(html_tables(result.file)[0], AS_HTML[result.name])


@check(*AS_PDF)
def the_page_is_that_of_excel(result):
    rows = [row for table in pdf_tables(result.file) for row in table]
    assert_same(rows, AS_PDF[result.name])
    assert_has_own_fonts(result.file)
    if 'minus' in result.name:
        assert_negative_numbers_are_red(result.file)


def assert_negative_numbers_are_red(path):
    """Two formats make them red. One of these has no minus sign, so that red is all that tells."""
    with pymupdf.open(path) as document:
        blocks = document[0].get_text('dict')['blocks']
    spans = [span for block in blocks for line in block['lines'] for span in line['spans']]
    red = [span['text'] for span in spans if span['color'] == RED and span['text'].strip()]
    assert red == ['5,000.00', '1,250,000.00', '-5,000', '-1,250,000'], f'{red} are red'


@check('Excel areas as CSV')
def every_sheet_has_a_file(result):
    for path, (name, rows) in zip(result.files, AREAS.items(), strict=True):
        assert path.name == f'areas - {name}.csv'
        assert_same(csv_rows(path), rows)


@check('Excel areas as HTML')
def every_sheet_has_a_table(result):
    assert html_tables(result.file) == list(AREAS.values())


@check('Excel areas as JSON')
def every_sheet_has_a_list(result):
    sheets = json.loads(result.file.read_text(encoding='utf-8'))
    assert list(sheets) == list(AREAS)
    assert sheets['Last'] == [{'Name': 'City', 'Ali': 'Lahore'}]


@check('Excel areas as PDF', 'old format areas.xls as PDF', 'old format areas.ods as PDF')
def only_print_areas_are_on_paper(result):
    assert pdf_tables(result.file) == PRINTED_AREAS


@check('Excel areas, only the first sheet as PDF')
def only_the_first_sheet_is_on_paper(result):
    assert pdf_tables(result.file) == PRINTED_AREAS[:2]


@check(*(f'old format objects.{ending} as CSV' for ending in ('xlsx', 'xls', 'ods')))
def the_cells_beside_the_objects_are_there(result):
    assert_same(csv_rows(result.file), [['Rent', '45000'], ['Power', '12000']])


@check('Excel left_out as PDF')
def the_cells_beside_what_is_left_out_are_there(result):
    assert_shows(result.file, '1,234.50', '00123', '31/01/2026', 'علی')
    assert_hides(result.file, 'Keep an eye on it', 'Top of the page')


@check('Excel left_out, one sheet by name with semicolons')
def one_sheet_with_semicolons(result):
    text = result.file.read_text(encoding='utf-8')
    assert text.splitlines()[:2] == ['Month;Amount;ID;Date', 'Jan;1234.5;00123;2026-01-31'], text
    assert 'Mar;77;"x;y ""q""";' in text, text


@check('Excel left_out as records')
def records_have_plain_values(result):
    sheets = json.loads(result.file.read_text(encoding='utf-8'))
    january = {'Month': 'Jan', 'Amount': 1234.5, 'ID': '00123', 'Date': '2026-01-31'}
    assert sheets['Sales'][0] == january
    assert sheets['اردو'] == [{'نام': 'علی', 'رقم': 5}]


@check(*(f'data {name}' for name in CELLS))
def values_are_shown_as_they_were_written(result):
    sheet = openpyxl.load_workbook(result.file).active
    for address, (value, number_format) in CELLS[result.name.removeprefix('data ')].items():
        cell = sheet[address]
        assert cell.value == value, f'{address} is {cell.value!r} instead of {value!r}'
        wanted = number_format or 'General'
        assert wanted in cell.number_format, f'{address} has the format {cell.number_format}'
    is_arabic = result.name == 'data arabic_windows.csv'
    assert bool(sheet.sheet_view.rightToLeft) == is_arabic, 'the sheet begins on the wrong side'


@check('data in one workbook')
def every_file_has_a_sheet(result):
    workbook = openpyxl.load_workbook(result.file)
    assert workbook.sheetnames == ['comma', 'arabic_windows']
    assert workbook['arabic_windows']['A2'].value == 'علي'


run_checks()
