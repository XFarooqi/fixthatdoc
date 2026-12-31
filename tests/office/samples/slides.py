"""slides.py <samples folder>: presentations in which a text, a number or a table can get lost or change."""

import re
import sys
import zipfile
from pathlib import Path

from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.opc.package import Part
from pptx.opc.packuri import PackURI
from pptx.util import Inches, Pt

FOLDER = Path(sys.argv[1]) / 'slides'
MAIN = 'http://schemas.openxmlformats.org/drawingml/2006/main'
NAMESPACES = {
    'a': MAIN,
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a14': 'http://schemas.microsoft.com/office/drawing/2010/main',
    'm': 'http://schemas.openxmlformats.org/officeDocument/2006/math',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'dgm': 'http://schemas.openxmlformats.org/drawingml/2006/diagram',
    'dsp': 'http://schemas.microsoft.com/office/drawing/2008/diagram',
}
BLANK, TITLE_AND_TEXT, TWO_COLUMNS = 6, 1, 3
GRID_STYLE = '{5940675A-B579-460E-94D1-54222C63F5DA}'
OWN_STYLE = '{11111111-2222-3333-4444-555555555555}'
RATES = [['Item', 'Rate'], ['Rice', '250'], ['Sugar', '-99.50']]


def deck_file(function):
    """Saves the presentation that the function fills, under the name of the function."""
    deck = Presentation()
    function(deck)
    deck.save(FOLDER / f'{function.__name__}.pptx')
    return function


def xml(text):
    names = ' '.join(f'xmlns:{prefix}="{uri}"' for prefix, uri in NAMESPACES.items())
    return etree.fromstring(f'<root {names}>{text}</root>')[0]


def replace_part(deck, name, content):
    """Gives a part of the file, for example /ppt/tableStyles.xml, a new content."""
    part = next(part for part in deck.part.package.iter_parts() if part.partname == name)
    part._blob = etree.tostring(xml(content))


def add_slide(deck, layout=BLANK):
    return deck.slides.add_slide(deck.slide_layouts[layout])


def add_box(slide, left, top, width, height, text=''):
    """A text box. The places are in inches."""
    shape = slide.shapes.add_textbox(*map(Inches, (left, top, width, height)))
    shape.text_frame.word_wrap = True
    shape.text_frame.text = text
    return shape


def add_shape(slide, kind, left, top, width, height, text=''):
    shape = slide.shapes.add_shape(kind, *map(Inches, (left, top, width, height)))
    shape.text_frame.text = text
    return shape


def add_item(frame, text, *settings, level=0):
    """A paragraph with a bullet or a number, as XML."""
    is_first = len(frame.paragraphs) == 1 and frame.paragraphs[0]._p.pPr is None
    paragraph = frame.paragraphs[0] if is_first else frame.add_paragraph()
    paragraph.text = text
    paragraph.level = level
    properties = paragraph._p.get_or_add_pPr()
    properties.set('marL', str(342900 * (level + 1)))
    properties.set('indent', '-342900')
    for setting in settings:
        properties.append(xml(setting))


def add_run(paragraph, text, *settings):
    run = paragraph.add_run()
    run.text = text
    for setting in settings:
        run._r.get_or_add_rPr().append(xml(setting))
    return run


def add_table(slide, rows, left, top, width, style=None, **flags):
    """A table. An empty style means that the table has none."""
    place = map(Inches, (left, top, width, 0.4 * len(rows)))
    table = slide.shapes.add_table(len(rows), len(rows[0]), *place).table
    for r, row in enumerate(rows):
        for c, value in enumerate(row):
            cell = table.cell(r, c)
            cell.text = value
            cell.text_frame.paragraphs[0].runs[0].font.size = Pt(12)
    settings = table._tbl.tblPr
    for name, value in flags.items():
        settings.set(name, value)
    identifier = settings.find(f'{{{MAIN}}}tableStyleId')
    if style == '':
        settings.remove(identifier)
    elif style:
        identifier.text = style
    return table


def number(kind, start=None):
    begin = f' startAt="{start}"' if start else ''
    return f'<a:buAutoNum type="{kind}"{begin}/>'


def glass(shape, color, opacity):
    """Fills a shape so that a share of what is behind it shines through."""
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor.from_string(color)
    fill = shape._element.spPr.find(f'{{{MAIN}}}solidFill')
    fill[0].append(xml(f'<a:alpha val="{opacity * 1000}"/>'))


FOLDER.mkdir(parents=True, exist_ok=True)


@deck_file
def lists(deck):
    plain, letter = number('arabicPeriod'), number('alphaLcParenR')
    frame = add_box(add_slide(deck), 0.5, 0.3, 8, 6).text_frame
    add_item(frame, 'Scope', plain)
    add_item(frame, 'first part', letter, level=1)
    add_item(frame, 'second part', letter, level=1)
    add_item(frame, 'Price', plain)
    add_item(frame, 'begins again', letter, level=1)
    add_item(frame, 'without a number', '<a:buNone/>', level=1)
    add_item(frame, 'Payment', plain)
    add_item(frame, 'other start', number('arabicPeriod', 7))
    add_item(frame, 'goes on', number('arabicPeriod', 7))
    add_item(frame, 'other kind', number('romanUcPeriod'))
    add_item(frame, 'no number', '<a:buNone/>')
    add_item(frame, 'after that', number('romanUcPeriod'))
    frame = add_box(add_slide(deck), 0.5, 0.3, 8, 6).text_frame
    for kind in ('arabicPlain', 'alphaUcParenBoth', 'romanLcPeriod', 'arabic1Minus'):
        add_item(frame, kind, number(kind, 4))
    wingdings = '<a:buFont typeface="Wingdings"/>'
    add_item(frame, 'a tick', wingdings, '<a:buChar char="ü"/>')
    add_item(frame, 'an arrow', wingdings, '<a:buChar char="Ø"/>')
    add_item(frame, 'a section', '<a:buFont typeface="Arial"/>', '<a:buChar char="§"/>')


@deck_file
def texts(deck):
    """Signs of symbol fonts, a formula, the number of the slide and a date."""
    deck.part._element.set('firstSlideNum', '5')
    slide = add_slide(deck)
    frame = add_box(slide, 0.5, 0.3, 8, 2).text_frame
    paragraph = frame.paragraphs[0]
    add_run(paragraph, 'Sales up ')
    add_run(paragraph, 'à', '<a:sym typeface="Wingdings"/>')
    add_run(paragraph, ' profit up')
    add_run(frame.add_paragraph(), 'Voilà à la carte', '<a:sym typeface="Wingdings"/>')
    paragraph = frame.add_paragraph()
    add_run(paragraph, 'Paid ')
    add_run(paragraph, 'ü', '<a:latin typeface="Wingdings"/>')
    paragraph = frame.add_paragraph()
    add_run(paragraph, 'Area ')
    half = '<m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>'
    formula = f'<m:oMath>{half}<m:r><m:t>bh</m:t></m:r></m:oMath>'
    paragraph._p.append(xml(f'<a14:m>{formula}</a14:m>'))
    paragraph = frame.add_paragraph()
    add_run(paragraph, 'Slide ')
    field = '<a:fld id="{{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}}" type="{}"><a:t>{}</a:t></a:fld>'
    paragraph._p.append(xml(field.format('slidenum', '99')))
    add_run(paragraph, ' of ')
    paragraph._p.append(xml(field.format('datetime1', '05/06/2026')))
    paragraph = frame.add_paragraph()
    paragraph._p.get_or_add_pPr().append(
        xml('<a:tabLst><a:tab pos="4572000" algn="r"/></a:tabLst>')
    )
    add_run(paragraph, 'Total\t12,50,000')


@deck_file
def tables(deck):
    slide = add_slide(deck)
    add_table(slide, RATES, 0.3, 0.3, 4)
    add_table(slide, RATES, 5, 0.3, 4, GRID_STYLE)
    add_table(slide, RATES, 0.3, 2.3, 4, style='')
    red = add_table(slide, RATES, 5, 2.3, 4, style='')
    line = '<a:{} w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:{}>'
    for cell in red.iter_cells():
        for side in ('lnL', 'lnR', 'lnT', 'lnB'):
            cell._tc.get_or_add_tcPr().append(xml(line.format(side, side)))
    add_table(slide, [['نام', 'رقم'], ['علی', '1,250']], 0.3, 4.3, 4, rtl='1')
    rows = [[f'row {number}', str(number)] for number in range(1, 9)]
    low = add_table(slide, rows, 5, 4.3, 4)
    for cell in low.iter_cells():
        cell.margin_top = cell.margin_bottom = 0
    for row in low.rows:
        row.height = Inches(0.25)


@deck_file
def table_style(deck):
    """A style that the file brings along: green lines between the rows, a red header, bold sums on grey."""

    def fill(color):
        return f'<a:fill><a:solidFill><a:srgbClr val="{color}"/></a:solidFill></a:fill>'

    def part(name, color, look, weight='off'):
        letters = f'<a:tcTxStyle b="{weight}"><a:schemeClr val="{color}"/></a:tcTxStyle>'
        return f'<a:{name}>{letters}<a:tcStyle>{look}</a:tcStyle></a:{name}>'

    green = '<a:ln w="12700"><a:solidFill><a:srgbClr val="00B050"/></a:solidFill></a:ln>'
    lines = f'<a:tcBdr><a:insideH>{green}</a:insideH></a:tcBdr>'
    parts = (
        part('wholeTbl', 'tx1', lines)
        + part('lastRow', 'tx1', fill('D9D9D9'), 'on')
        + part('firstRow', 'bg1', fill('C00000'))
    )
    style = f'<a:tblStyle styleId="{OWN_STYLE}" styleName="Own">{parts}</a:tblStyle>'
    content = f'<a:tblStyleLst def="{OWN_STYLE}">{style}</a:tblStyleLst>'
    replace_part(deck, '/ppt/tableStyles.xml', content)
    rows = [*RATES, ['Sum', '150.50']]
    add_table(add_slide(deck), rows, 0.5, 0.5, 4, OWN_STYLE, lastRow='1', bandRow='0')


@deck_file
def layouts(deck):
    """Placeholders that take their look from the master, and a slide that swaps dark and light."""
    layout = deck.slide_layouts[TWO_COLUMNS]
    for placeholder in layout.placeholders:  # as in the templates since Office 2013
        style = placeholder._element.txBody.find(f'{{{MAIN}}}lstStyle')
        for level in list(style):
            style.remove(level)
    slide = add_slide(deck, TWO_COLUMNS)
    slide.shapes.title.text = 'Two columns'
    slide.placeholders[1].text = 'Left column'
    slide.placeholders[2].text = 'Right column'
    slide = add_slide(deck, TITLE_AND_TEXT)
    slide.shapes.title.text = 'Dark slide'
    slide.placeholders[1].text = 'White on black'
    background = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>'
    slide._element.cSld.insert(0, xml(background))
    colors = ['hlink', 'folHlink', *(f'accent{number}' for number in range(1, 7))]
    same = ' '.join(f'{name}="{name}"' for name in colors)
    swapped = 'bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"'
    choice = slide._element.find(f'{{{NAMESPACES["p"]}}}clrMapOvr')
    choice.clear()
    choice.append(xml(f'<a:overrideClrMapping {swapped} {same}/>'))


@deck_file
def covered(deck):
    """Shapes over a text, and a shape that is hidden in PowerPoint."""
    slide = add_slide(deck)
    for place, (text, opacity) in enumerate({'Under glass': 0, 'Under a marker': 40}.items()):
        add_box(slide, 0.5, 0.5 + place, 4, 0.6, text)
        glass(add_shape(slide, MSO_SHAPE.RECTANGLE, 0.4, 0.4 + place, 4, 0.8), 'FFFF00', opacity)
    glass(add_shape(slide, MSO_SHAPE.RECTANGLE, 0.4, 3, 4, 1, 'White on glass'), '000000', 60)
    secret = add_box(slide, 5, 0.5, 4, 0.6, 'Secret 777')
    secret._element.nvSpPr.cNvPr.set('hidden', '1')


@deck_file
def pointed(deck):
    """White text in shapes that are narrower than their box: PowerPoint keeps it inside the shape."""
    text = 'All of it has to be in the shape, from first to last'
    for kind in (MSO_SHAPE.DIAMOND, MSO_SHAPE.ISOSCELES_TRIANGLE, MSO_SHAPE.RIGHT_ARROW):
        add_shape(add_slide(deck), kind, 1, 1, 3, 3, text).text_frame.word_wrap = True


@deck_file
def turned(deck):
    slide = add_slide(deck)
    for place, direction in enumerate(('vert', 'vert270')):
        shape = add_box(slide, 0.5 + place, 1, 0.8, 3, f'Runs {direction}')
        shape.text_frame._txBody.bodyPr.set('vert', direction)
    add_shape(slide, MSO_SHAPE.RECTANGLE, 3, 0.5, 2, 1, 'On its head').rotation = 180
    arrow = add_shape(slide, MSO_SHAPE.RIGHT_ARROW, 3, 2, 3, 1, 'Turned and flipped')
    arrow.rotation = 180
    arrow._element.spPr.xfrm.set('flipV', '1')
    group = slide.shapes.add_group_shape()
    for place in range(2):
        shape = group.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, *map(Inches, (6 + 1.5 * place, 5, 1, 1))
        )
        shape.text_frame.text = f'G{place + 1}'
    group.rotation = 90
    for name, settings in {'M': {'flipH': '1'}, 'V': {'flipV': '1'}}.items():
        group = slide.shapes.add_group_shape()
        for place in range(2):
            left = 0.5 + 1.5 * place + (3.5 if name == 'V' else 0)
            shape = group.shapes.add_shape(MSO_SHAPE.RECTANGLE, *map(Inches, (left, 6, 1, 1)))
            shape.text_frame.text = f'{name}{place + 1}'
        for setting, value in settings.items():
            group._element.grpSpPr.xfrm.set(setting, value)


def add_diagram(slide, texts, drawing=None):
    """A diagram (SmartArt): its data, and the same as simple shapes, which some programs leave out."""

    def add_part(kind, content, relation):
        name = PackURI(f'/ppt/diagrams/{kind}{slide.slide_id}.xml')
        part = Part(name, 'application/xml', slide.part.package, etree.tostring(xml(content)))
        return slide.part.relate_to(part, relation)

    extension = ''
    if drawing:
        content = f'<dsp:drawing><dsp:spTree><dsp:nvGrpSpPr/>{drawing}</dsp:spTree></dsp:drawing>'
        kind = 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing'
        link = add_part('drawing', content, kind)
        extension = f'<dgm:extLst><a:ext><dsp:dataModelExt relId="{link}"/></a:ext></dgm:extLst>'
    points = ''.join(
        f'<dgm:pt><dgm:t><a:p><a:r><a:t>{text}</a:t></a:r></a:p></dgm:t></dgm:pt>' for text in texts
    )
    content = f'<dgm:dataModel><dgm:ptLst>{points}</dgm:ptLst>{extension}</dgm:dataModel>'
    link = add_part('data', content, f'{NAMESPACES["r"]}/diagramData')
    place = f'<a:off x="{Inches(1)}" y="{Inches(1)}"/><a:ext cx="{Inches(6)}" cy="{Inches(3)}"/>'
    slide.shapes._spTree.append(
        xml(
            '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Diagram"/>'
            f'<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>{place}</p:xfrm>'
            f'<a:graphic><a:graphicData uri="{NAMESPACES["dgm"]}"><dgm:relIds r:dm="{link}"/>'
            '</a:graphicData></a:graphic></p:graphicFrame>'
        )
    )


@deck_file
def diagrams(deck):
    """One diagram with circles that have their texts beside them, and one that is stored without a drawing."""

    def place(name, *numbers):
        left, top, width, height = map(Inches, numbers)
        box = f'<a:off x="{left}" y="{top}"/><a:ext cx="{width}" cy="{height}"/>'
        return f'<{name}>{box}</{name}>'

    texts = ['Plan the work', 'Check the sums']
    shapes = ''
    for row, text in enumerate(texts):
        circle = place('a:xfrm', 0, 1.5 * row, 1, 1)
        shapes += (
            '<dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/></dsp:nvSpPr>'
            f'<dsp:spPr>{circle}<a:prstGeom prst="ellipse"/></dsp:spPr>'
            '<dsp:style><a:lnRef idx="0"/><a:fillRef idx="1"><a:schemeClr val="accent1"/>'
            '</a:fillRef><a:fontRef><a:schemeClr val="dk1"/></a:fontRef></dsp:style>'
            f'<dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="1800"/><a:t>{text}</a:t>'
            f'</a:r></a:p></dsp:txBody>{place("dsp:txXfrm", 1.5, 1.5 * row, 4, 1)}</dsp:sp>'
        )
    add_diagram(add_slide(deck), texts, shapes)
    add_diagram(add_slide(deck), texts)


@deck_file
def left_out(deck):
    """What does not come on paper, or not as it is: hidden slides, notes, charts and rare shapes."""
    slide = add_slide(deck)
    add_box(slide, 1, 0.3, 6, 0.6, 'Many shapes')
    kinds = ['RECTANGLE', 'OVAL', 'DIAMOND', 'RIGHT_ARROW', 'CHEVRON', 'HEXAGON', 'CLOUD']
    for number, kind in enumerate(kinds):
        add_shape(slide, getattr(MSO_SHAPE, kind), 0.4 + 1.3 * number, 2, 1, 0.8)
    slide = add_slide(deck)
    add_box(slide, 1, 0.3, 6, 0.6, 'Slide with notes')
    slide.notes_slide.notes_text_frame.text = 'Words for the speaker'
    slide = add_slide(deck)
    add_box(slide, 1, 0.3, 6, 0.6, 'Hidden slide')
    slide._element.set('show', '0')
    slide = add_slide(deck)
    add_box(slide, 1, 0.3, 6, 0.6, 'Slide with a chart')
    numbers = CategoryChartData()
    numbers.categories = ['May', 'June']
    numbers.add_series('Sales', (1, 2))
    place = map(Inches, (1, 2, 5, 4))
    slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, *place, numbers)


def strict_form(name):
    """Saves a presentation as "Strict Open XML": with other namespaces, and shares written as 40% instead of 40000."""
    changes = [
        (r'http://schemas.openxmlformats.org/(\w+)/2006/', r'http://purl.oclc.org/ooxml/\1/'),
        (r'(<a:(?:alpha|lumMod|lumOff|tint|shade|spcPct) val="\d+)000"', r'\1%"'),
    ]
    with (
        zipfile.ZipFile(FOLDER / f'{name}.pptx') as source,
        zipfile.ZipFile(FOLDER / f'{name}_strict.pptx', 'w', zipfile.ZIP_DEFLATED) as target,
    ):
        for part in source.namelist():
            content = source.read(part)
            if part.startswith(('ppt/', '_rels/')) and part.endswith(('.xml', '.rels')):
                for pattern, replacement in changes:
                    content = re.sub(pattern, replacement, content.decode()).encode()
            target.writestr(part, content)


strict_form('covered')
