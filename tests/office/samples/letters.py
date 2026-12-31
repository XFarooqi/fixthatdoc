"""letters.py <samples folder>: a long report and a short letter with most of what people use in Word, in three languages."""

import io
import shutil
import subprocess
import sys
from pathlib import Path

import docx
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

FOLDER = Path(sys.argv[1]) / 'letters'
FOLDER.mkdir(parents=True, exist_ok=True)

DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006'
NAMES = (
    f'{nsdecls("w", "r", "a", "wp")} xmlns:v="urn:schemas-microsoft-com:vml" '
    f'xmlns:c="{DRAWING}/chart"'
)
CHART = f"""
<w:drawing>
  <wp:inline>
    <wp:extent cx="3000000" cy="2000000"/>
    <wp:docPr id="9" name="Chart 9"/>
    <a:graphic><a:graphicData uri="{DRAWING}/chart"><c:chart r:id="rId99"/></a:graphicData></a:graphic>
  </wp:inline>
</w:drawing>"""
WATERMARK = """
<w:pict><v:shape id="PowerPlusWaterMarkObject1"><v:textpath string="DRAFT"/></v:shape></w:pict>"""
# A picture in a format of old Windows programs.
OLD_PICTURE = """
<w:pict>
  <v:shape style="width:100pt;height:50pt"><v:imagedata r:id="{}"/></v:shape>
</w:pict>"""


def add_field(paragraph, instruction):
    for kind in ('begin', None, 'end'):
        run = paragraph.add_run()
        if kind:
            run._r.append(parse_xml(f'<w:fldChar {nsdecls("w")} w:fldCharType="{kind}"/>'))
        else:
            run._r.append(parse_xml(f'<w:instrText {nsdecls("w")}>{instruction}</w:instrText>'))


def add_right_to_left(document, text, style=None):
    paragraph = document.add_paragraph(style=style)
    paragraph._p.get_or_add_pPr().append(parse_xml(f'<w:bidi {nsdecls("w")}/>'))
    run = paragraph.add_run(text)
    run._r.get_or_add_rPr().append(parse_xml(f'<w:rtl {nsdecls("w")}/>'))
    return paragraph


def shade(cell, color):
    settings = cell._tc.get_or_add_tcPr()
    settings.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:fill="{color}"/>'))


def a4(section):
    section.page_width, section.page_height = Cm(21), Cm(29.7)


def add_page_numbers(section):
    section.header.paragraphs[0].text = 'Quarterly report\tConfidential'
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run('Page ')
    add_field(footer, 'PAGE')
    footer.add_run(' of ')
    add_field(footer, 'NUMPAGES')


def add_looks(document):
    paragraph = document.add_paragraph('Words that are ')
    paragraph.add_run('bold').bold = True
    paragraph.add_run(', ')
    paragraph.add_run('italic').italic = True
    paragraph.add_run(', ')
    paragraph.add_run('red').font.color.rgb = RGBColor(192, 0, 0)
    paragraph.add_run(' and ')
    paragraph.add_run('marked').font.highlight_color = WD_COLOR_INDEX.YELLOW
    paragraph.add_run('.')


def add_merged_table(document):
    table = document.add_table(rows=3, cols=3, style='Table Grid')
    head = table.cell(0, 0).merge(table.cell(0, 2))
    head.text = 'Across three columns'
    shade(head, '1F3864')
    head.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
    table.cell(1, 0).merge(table.cell(2, 0)).text = 'Down two rows'
    for row in (1, 2):
        for column in (1, 2):
            table.cell(row, column).text = f'r{row}c{column}'


def add_long_table(document):
    """Forty rows on a page of its own kind, with a first row that comes again on every page."""
    section = document.add_section(WD_SECTION.NEW_PAGE)
    section.orientation = WD_ORIENT.LANDSCAPE
    section.page_width, section.page_height = section.page_height, section.page_width
    table = document.add_table(rows=1, cols=3, style='Table Grid')
    for cell, text in zip(table.rows[0].cells, ['No', 'Employee', 'Salary'], strict=True):
        cell.text = text
    settings = table.rows[0]._tr.get_or_add_trPr()
    settings.append(parse_xml(f'<w:tblHeader {nsdecls("w")}/>'))
    for number in range(1, 41):
        cells = table.add_row().cells
        cells[0].text = str(number)
        cells[1].text = f'Person{number}'
        cells[2].text = f'{45000 + number:,}.00'
        cells[2].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT


def report():
    document = docx.Document()
    document.styles['Normal'].font.name = 'Calibri'
    a4(document.sections[0])
    add_page_numbers(document.sections[0])
    document.add_heading('Quarterly report', 1)
    add_looks(document)
    document.add_heading('Lists', 2)
    for text in ('First point', 'Second point'):
        document.add_paragraph(text, style='List Bullet')
    for text in ('Step one', 'Step two'):
        document.add_paragraph(text, style='List Number')
    document.add_heading('Tables', 2)
    add_merged_table(document)
    picture = io.BytesIO()
    Image.new('RGB', (300, 150), 'teal').save(picture, 'PNG')
    document.add_picture(picture, width=Cm(5))
    add_long_table(document)
    document.save(FOLDER / 'report.docx')


def urdu_and_arabic():
    document = docx.Document()
    a4(document.sections[0])
    add_right_to_left(document, 'معاہدہ ملازمت', 'Heading 1')
    add_right_to_left(document, 'یہ معاہدہ لاہور میں 15 مارچ 2026 کو طے پایا۔')
    add_right_to_left(document, 'کل رقم 1,25,000 روپے ہے (بذریعہ چیک)۔')
    add_right_to_left(document, 'عقد تقديم خدمات رقم 2026/15 مع شركة ABC Trading.')
    table = document.add_table(rows=2, cols=2, style='Table Grid')
    table._tbl.tblPr.append(parse_xml(f'<w:bidiVisual {nsdecls("w")}/>'))
    texts = ['نام', 'تنخواہ', 'علی', '45,000']
    for number, text in enumerate(texts):
        table.cell(number // 2, number % 2).text = text
    document.save(FOLDER / 'urdu_and_arabic.docx')


def other_scripts():
    """Letters that the app has no font for, between others that it has."""
    document = docx.Document()
    a4(document.sections[0])
    document.add_paragraph('Žluťoučký kůň, Ελληνικά, Русский текст, €, ½')
    document.add_paragraph('Order for 北京 office')
    document.save(FOLDER / 'other_scripts.docx')


def left_out():
    """What does not come into the result, or not as it is in Word."""
    document = docx.Document()
    a4(document.sections[0])
    document.add_paragraph('Body in Cambria').runs[0].font.name = 'Cambria'
    hidden = document.add_paragraph('visible ').add_run('HIDDEN')
    hidden.font.hidden = True
    commented = document.add_paragraph('With a comment')
    document.add_comment(commented.runs, text='Check with the bank', author='Ali', initials='A')
    for content in (CHART, WATERMARK, OLD_PICTURE.format(add_emf(document))):
        paragraph = f'<w:p {NAMES}><w:r>{content}</w:r></w:p>'
        document.element.body.sectPr.addprevious(parse_xml(paragraph))
    settings = document.sections[0]._sectPr
    border = f'<w:pgBorders {nsdecls("w")}><w:top w:val="single" w:sz="4"/></w:pgBorders>'
    settings.find(qn('w:cols')).addprevious(parse_xml(border))
    settings.find(qn('w:cols')).set(qn('w:num'), '2')
    document.add_paragraph('The end').runs[0].font.size = Pt(12)
    document.save(FOLDER / 'left_out.docx')


def add_emf(document):
    data = b'\x01\0\0\0' + bytes(200)
    part = Part(PackURI('/word/media/old.emf'), 'image/x-emf', data, document.part.package)
    return document.part.relate_to(part, RELATIONSHIP_TYPE.IMAGE)


def print_with_libreoffice(*names):
    """The same letters as PDFs of another program."""
    subprocess.run(
        [
            *('soffice', f'-env:UserInstallation=file://{FOLDER.resolve()}/profile', '--headless'),
            *('--convert-to', 'pdf', '--outdir', FOLDER, *(FOLDER / name for name in names)),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=100,
    )
    missing = [name for name in names if not (FOLDER / name).with_suffix('.pdf').exists()]
    if missing:
        raise FileNotFoundError(f'LibreOffice did not print {missing}')
    shutil.rmtree(FOLDER / 'profile')


report()
urdu_and_arabic()
other_scripts()
left_out()
print_with_libreoffice('report.docx', 'urdu_and_arabic.docx')
