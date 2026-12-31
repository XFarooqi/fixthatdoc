"""sheets.py <samples folder>: spreadsheets, CSV and JSON files in which numbers, dates and hidden parts can go wrong."""

import datetime
import io
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image as SheetPicture
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Font, PatternFill
from openpyxl.utils.datetime import CALENDAR_MAC_1904
from PIL import Image

FOLDER = Path(sys.argv[1]) / 'sheets'
FIFTH_OF_JUNE = datetime.datetime(2026, 6, 5)
LAST_ROWS = [['Name', 'Ali'], ['City', 'Lahore']]
LAKH = r'[>=10000000]##\,##\,##\,##0;[>=100000]##\,##\,##0;##,##0'

files = {}


def sheet_file(function):
    """Saves the workbook that the function fills, under the name of the function."""
    workbook = openpyxl.Workbook()
    function(workbook, workbook.active)
    path = FOLDER / f'{function.__name__}.xlsx'
    workbook.save(path)
    files[function.__name__] = path
    return function


def edit(name, part, change):
    """Changes the XML of one part of a saved file, for what openpyxl cannot write."""
    path = files[name]
    with zipfile.ZipFile(path) as archive:
        parts = {info.filename: archive.read(info.filename) for info in archive.infolist()}
    before = parts[part].decode()
    after = change(before)
    if after == before:
        raise ValueError(f'nothing changed in {name}')
    parts[part] = after.encode()
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
        for filename, content in parts.items():
            archive.writestr(filename, content)


def add_rows(sheet, rows, formats=()):
    """Adds rows and gives the cells of each column after the first row a number format."""
    first = sheet.max_row + 1 if sheet.max_row > 1 else 2
    for row in rows:
        sheet.append(row)
    for column, number_format in enumerate(formats, 1):
        for row in range(first, sheet.max_row + 1):
            if number_format:
                sheet.cell(row, column).number_format = number_format


FOLDER.mkdir(parents=True, exist_ok=True)


@sheet_file
def minus(workbook, sheet):
    """Negative numbers whose sign is only in the number format."""
    formats = {
        'lakh': LAKH,
        'red': '#,##0.00;[Red]#,##0.00',
        'red and minus': '#,##0;[Red]-#,##0',
        'brackets': '#,##0;(#,##0)',
        'thousands': '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0',
        'side': '#,##0" Dr";#,##0" Cr"',
        'accounting': '_("Rs"* #,##0.00_);_("Rs"* \\(#,##0.00\\);_("Rs"* "-"??_);_(@_)',
    }
    sheet.append(['Format', 'Negative', 'Positive', 'Large negative'])
    for column in 'ABCD':
        sheet.column_dimensions[column].width = 16
    for name, number_format in formats.items():
        sheet.append([name, -5000, 5000, -1250000])
        for column in (2, 3, 4):
            sheet.cell(sheet.max_row, column).number_format = number_format


@sheet_file
def own_condition(workbook, sheet):
    """A condition for negative numbers that Excel would not need. The sign must not come twice."""
    sheet.append(['Negative', 'Positive'])
    add_rows(sheet, [[-1250000, 5000]], ['#,##0;[<0]-#,##0'] * 2)


@sheet_file
def without_quotes(workbook, sheet):
    """Formats as other programs write them: Excel would put the points and the letters in quotes."""
    sheet.append(['Date', 'With time', 'Rupees', 'Dirhams', 'Share'])
    formats = ['dd.mm.yyyy', 'dd.mm.yyyy hh:mm', 'Rs. #,##0', 'AED #,##0.00', '0.0 %']
    add_rows(sheet, [[46178, 46178.6042, 125000, -1250.5, 0.175]], formats)


@sheet_file
def long_numbers(workbook, sheet):
    sheet.append(['What', 'Value'])
    values = {
        'CNIC': 3520212345671,
        'phone': 923001234567,
        'negative': -3520212345671,
        'decimals': 123456789012.34,
        'text': '03001234567',
    }
    add_rows(sheet, values.items())
    sheet.column_dimensions['A'].width = 12
    sheet.column_dimensions['B'].width = 4  # so narrow that Excel shows ###


@sheet_file
def dates(workbook, sheet):
    sheet.append(['Standard', 'With time', 'Fixed', 'Islamic', 'Duration', 'Negative', 'Hidden'])
    half_past_two = FIFTH_OF_JUNE.replace(hour=14, minute=30)
    row = [FIFTH_OF_JUNE, half_past_two, FIFTH_OF_JUNE, FIFTH_OF_JUNE, 2.0625, -0.125, 777]
    formats = ['mm-dd-yy', 'm/d/yy h:mm', 'dd/mm/yyyy', 'B2dd/mm/yyyy', '[h]:mm', '[h]:mm', ';;;']
    add_rows(sheet, [row], formats)


@sheet_file
def days_from_1904(workbook, sheet):
    workbook.epoch = CALENDAR_MAC_1904
    sheet.append(['Day', 'Number'])
    add_rows(sheet, [[FIFTH_OF_JUNE, 5]], ['dd/mm/yyyy'])


@sheet_file
def merged(workbook, sheet):
    """Merged cells whose first row or column is hidden."""
    sheet.title = 'Salary'
    sheet.append(['Department', 'Name', 'Basic', 'Secret', 'Net'])
    sheet.column_dimensions['A'].width = 9  # a little too narrow for "Department"
    sheet.column_dimensions['C'].width = 16
    departments = {1: 'Accounts', 5: 'Sales'}
    for number in range(1, 9):
        sheet.append(
            [departments.get(number), f'Person {number}', 100 + number, 900 + number, number]
        )
    sheet.append(['Total of all'])
    sheet.append([None, 'Checked twice'])
    for area in ('A2:A5', 'A6:A9', 'A10:E10', 'B11:D11'):
        sheet.merge_cells(area)
    for row in (2, 7):
        sheet.row_dimensions[row].hidden = True
    for column in 'BD':
        sheet.column_dimensions[column].hidden = True


@sheet_file
def areas(workbook, sheet):
    """Two print areas on one sheet, a hidden sheet, and one without a print area."""
    sheet.title = 'Areas'
    for row in range(1, 13):
        sheet.append([f'R{row}C{column}' for column in range(1, 9)])
    sheet.print_area = 'A1:B2,D6:E7'
    hidden = workbook.create_sheet('Secret')
    hidden.append(['Behind'])
    hidden.sheet_state = 'hidden'
    workbook.create_sheet('Empty')
    add_rows(workbook.create_sheet('Last'), LAST_ROWS)


@sheet_file
def ticks(workbook, sheet):
    sheet.append(['Name', 'Monday', 'Tuesday', 'Note'])
    wingdings = Font(name='Wingdings')
    for name, monday, tuesday in (('Ali', 'ü', 'û'), ('Sana', 'û', 'ü')):
        sheet.append([name, monday, tuesday, 'Müller'])
        for column in (2, 3):
            sheet.cell(sheet.max_row, column).font = wingdings
    tick = TextBlock(InlineFont(rFont='Wingdings'), 'ü')
    sheet['D3'] = CellRichText(tick, TextBlock(InlineFont(rFont='Calibri'), ' here'))


@sheet_file
def objects(workbook, sheet):
    """A chart, a comment, two text boxes, a line and a tick box: nothing of this is in a cell."""
    sheet.title = 'Bill'
    add_rows(sheet, [['Rent', 45000], ['Power', 12000]])
    sheet['A1'].comment = Comment('Paid late', 'Ali')
    chart = BarChart()
    chart.add_data(Reference(sheet, min_col=2, min_row=1, max_row=2))
    sheet.add_chart(chart, 'E2')


@sheet_file
def left_out(workbook, sheet):
    """Two sheets, and with them a chart, a picture, a comment and what else has no place in a table."""
    sheet.title = 'Sales'
    sheet.append(['Month', 'Amount', 'ID', 'Date'])
    rows = [
        ['Jan', 1234.5, '00123', datetime.date(2026, 1, 31)],
        ['Feb', 900, '12345-1234567-1', None],
        ['Mar', 77, 'x;y "q"', None],
    ]
    add_rows(sheet, rows, [None, '#,##0.00', None, 'dd/mm/yyyy'])
    sheet['B5'] = '=SUM(B2:B4)'  # openpyxl saves no result
    sheet['A2'].comment = Comment('Keep an eye on it', 'Ali')
    chart = BarChart()
    chart.add_data(Reference(sheet, min_col=2, min_row=2, max_row=4))
    sheet.add_chart(chart, 'G2')
    picture = io.BytesIO()
    Image.new('RGB', (60, 40), 'navy').save(picture, 'PNG')
    sheet.add_image(SheetPicture(picture), 'G20')
    is_large = {'operator': 'greaterThan', 'formula': ['100']}
    yellow = PatternFill('solid', bgColor='FFFF00')
    sheet.conditional_formatting.add('B2:B4', CellIsRule(**is_large, fill=yellow))
    sheet.oddHeader.center.text = 'Top of the page'
    urdu = workbook.create_sheet('اردو')
    urdu.append(['نام', 'رقم'])
    urdu.append(['علی', 5])
    urdu.sheet_view.rightToLeft = True


@sheet_file
def far_text(workbook, sheet):
    add_rows(sheet, LAST_ROWS)
    sheet['XFD1048576'] = 'stray'


@sheet_file
def far_colour(workbook, sheet):
    add_rows(sheet, LAST_ROWS)
    sheet['XFD1048576'].fill = PatternFill('solid', fgColor='FFFF00')


@sheet_file
def large_size(workbook, sheet):
    """A small sheet that says it is as large as Excel allows, with everything below merged."""
    sheet.append(['Name', 'Ali'])
    sheet['A3'] = 'Rest'


merge = '</sheetData><mergeCells count="1"><mergeCell ref="A3:XFD1048576"/></mergeCells>'
edit(
    'large_size',
    'xl/worksheets/sheet1.xml',
    lambda xml: re.sub('ref="A1:B3"', 'ref="A1:XFD1048576"', xml).replace('</sheetData>', merge),
)

PLACE = (
    '<xdr:from><xdr:col>{0}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
    '<xdr:to><xdr:col>{1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{3}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
)
SHAPE = (
    '<xdr:twoCellAnchor xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"'
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">{place}<xdr:sp macro="" textlink="">'
    '<xdr:nvSpPr><xdr:cNvPr id="{number}" name="Shape {number}"/><xdr:cNvSpPr/></xdr:nvSpPr>'
    '<xdr:spPr><a:prstGeom prst="{kind}"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill>'
    '<a:srgbClr val="000000"/></a:solidFill></a:ln></xdr:spPr><xdr:txBody><a:bodyPr/><a:p>{runs}</a:p></xdr:txBody>'
    '</xdr:sp><xdr:clientData/></xdr:twoCellAnchor>'
)
RUN = '<a:r><a:t>{}</a:t></a:r>'


def add_shapes(xml):
    # The first text box hangs on the cell A1, which has a text of its own.
    shapes = [
        ('rect', (0, 0), ['Bank: 0012']),
        ('rect', (10, 20), ['Pay before ', '15 June']),
        ('line', (12, 20), []),
    ]
    added = ''.join(
        SHAPE.format(
            place=PLACE.format(column, column + 1, row, row + 3),
            number=number,
            kind=kind,
            runs=''.join(map(RUN.format, texts)),
        )
        for number, (kind, (column, row), texts) in enumerate(shapes, 10)
    )
    return re.sub('(</(?:xdr:)?wsDr>)', lambda end: added + end.group(1), xml)


edit('objects', 'xl/drawings/drawing1.xml', add_shapes)

TEXTS = {
    'pakistan.csv': """Sr,Name,Phone,CNIC,Amount,Paid,Date,Due
0012,Ali,03001234567,35202-1234567-1,"12,50,000","5,000.00-",05/06/2026,1/2/26
0013,Sana,+923001234567,42101-7654321-0,"Rs. 1,25,000/-","(1,250.50)",31/12/2026,3/4/26
0014,Omar,0423-111222,3520212345671,PKR 500,"5,000.00 Cr",01/07/2026,5/6/26
""",
    'comma.csv': """Name;Price;Weight;Count
Rice;1.234,56;1,234;2.000
Sugar;99,90;0,5;3
""",
    'no_heading.csv': """Rice;1,5;2,5;3,5
Sugar;4,5;5,5;6,5
""",
    'unclear.csv': """Name;Price
Rice;1,234
Sugar;2.000
""",
    'cards.json': """[{"card": 4123456789012345678, "id": 3520212345671, "price": 1250.5, "note": "123456789012345678"},
{"card": 4123456789012345679, "id": 3520212345672, "price": -3, "note": "a \\"quoted\\" 1234567890123456"}]
""",
    'lines.json': """{"a": 1, "b": {"c": "00x"}}
{"a": 2, "d": [1, 2]}
""",
    'quotes.csv': """name;code;amount;date;note
"Ali; Khan";00042;1,234.50;2026-01-31;"say ""hi""
line2"
Sara;12345678901234567890;-5;05/06/2026;+92 300 1234567
""",
    'open_quote.csv': """a,b
1,"open
2,x
3,y
""",
}
for name, text in TEXTS.items():
    (FOLDER / name).write_text(text, encoding='utf-8')
for name, charset, text in (
    ('arabic_windows.csv', 'cp1256', 'الاسم,المدينة\nعلي,الرياض\n'),
    ('french_windows.csv', 'cp1252', 'Prénom,Ville\nHélène,Orléans\n'),
):
    (FOLDER / name).write_text(text, encoding=charset)

# The same sheets as Excel 97 to 2003 and OpenDocument files, written by LibreOffice.
OLD = ['minus', 'long_numbers', 'days_from_1904', 'merged', 'areas', 'ticks', 'objects']
for kind in ('xls', 'ods'):
    subprocess.run(
        [
            *('soffice', f'-env:UserInstallation=file://{FOLDER.resolve()}/profile', '--headless'),
            *('--convert-to', kind, '--outdir', FOLDER, *(files[name] for name in OLD)),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=100,
    )
    missing = [name for name in OLD if not (FOLDER / f'{name}.{kind}').exists()]
    if missing:
        raise FileNotFoundError(f'LibreOffice did not write {missing} as {kind}')
shutil.rmtree(FOLDER / 'profile')
