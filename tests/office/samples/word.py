"""word.py <samples folder>

Writes Word files into the folder "word": forms, signs of symbol fonts, fields, groups of text boxes, tracked changes, lists and
formulas. checks/word.py knows the text that has to be in the results.
"""

import io
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree

import docx
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml
from PIL import Image

out = Path(sys.argv[1]) / 'word'
out.mkdir(parents=True, exist_ok=True)

NAMES = {
    'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'mc': 'http://schemas.openxmlformats.org/markup-compatibility/2006',
    'm': 'http://schemas.openxmlformats.org/officeDocument/2006/math',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'pic': 'http://schemas.openxmlformats.org/drawingml/2006/picture',
    'wp': 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'wps': 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
    'wpg': 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup',
    'w14': 'http://schemas.microsoft.com/office/word/2010/wordml',
    'dgm': 'http://schemas.openxmlformats.org/drawingml/2006/diagram',
    'cx': 'http://schemas.microsoft.com/office/drawing/2014/chartex',
    'v': 'urn:schemas-microsoft-com:vml',
}
DECLARATIONS = ' '.join(f'xmlns:{prefix}="{address}"' for prefix, address in NAMES.items())
CHANGE = 'w:id="9" w:author="A" w:date="2026-06-05T00:00:00Z"'
WITHOUT_END = f'<w:rPr><w:del {CHANGE}/></w:rPr>'
LANDSCAPE = """
<w:sectPr>
  <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
  <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
</w:sectPr>"""


def element(text):
    return parse_xml(f'<x {DECLARATIONS}>{text}</x>')[0]


def save(name, blocks, change=lambda document: None):
    document = docx.Document()
    end = document.element.body.sectPr
    for block in blocks:
        end.addprevious(element(block))
    change(document)
    document.save(out / f'{name}.docx')


# ---- pieces of a document


def text(words, look=''):
    return f'<w:r><w:rPr>{look}</w:rPr><w:t xml:space="preserve">{words}</w:t></w:r>'


def paragraph(content, settings=''):
    return f'<w:p><w:pPr>{settings}</w:pPr>{content}</w:p>'


def cell(words, settings=''):
    size = '<w:tcW w:w="2000" w:type="dxa"/>'
    return f'<w:tc><w:tcPr>{size}{settings}</w:tcPr>{paragraph(text(words))}</w:tc>'


def row(cells, settings=''):
    return f'<w:tr><w:trPr>{settings}</w:trPr>{cells}</w:tr>'


def table(rows):
    settings = '<w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>'
    grid = '<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>'
    return f'<w:tbl>{settings}{grid}{rows}</w:tbl>'


def mark(kind, content=''):
    return f'<w:r><w:fldChar w:fldCharType="{kind}">{content}</w:fldChar></w:r>'


def code(instruction):
    return f'<w:r><w:instrText xml:space="preserve"> {instruction} </w:instrText></w:r>'


def field(instruction, stored=None, form=''):
    """`stored`: what Word last showed for the field. Without it, the file holds nothing to show."""
    result = '' if stored is None else mark('separate') + stored
    return mark('begin', form) + code(instruction) + result + mark('end')


# ---- forms


def tick_box(state):
    return (
        f'<w:ffData><w:checkBox><w:sizeAuto/><w:default w:val="0"/>{state}</w:checkBox></w:ffData>'
    )


CITIES = ''.join(f'<w:listEntry w:val="{city}"/>' for city in ('Karachi', 'Lahore', 'Quetta'))
save(
    'form',
    [
        paragraph(
            text('Married [')
            + field('FORMCHECKBOX', '', tick_box('<w:checked/>'))
            + text('] Single [')
            + field('FORMCHECKBOX', form=tick_box(''))
            + text('] Retired [')
            + field('FORMCHECKBOX', form=tick_box('<w:checked w:val="0"/>'))
            + text(']')
        ),
        paragraph(
            text('City: ')
            + field(
                'FORMDROPDOWN',
                form=f'<w:ffData><w:ddList><w:result w:val="1"/>{CITIES}</w:ddList></w:ffData>',
            )
            + text(', branch: ')
            + field('FORMDROPDOWN', form=f'<w:ffData><w:ddList>{CITIES}</w:ddList></w:ffData>')
        ),
        paragraph(text('Name: ') + field('FORMTEXT', text('Imran Ahmed'))),
        paragraph(
            '<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr>'
            f'<w:sdtContent>{text("☒")}</w:sdtContent></w:sdt>' + text(' agreed')
        ),
    ],
)


# ---- signs of symbol fonts


def sign(font, number):
    return f'<w:r><w:sym w:font="{font}" w:char="{number}"/></w:r>'


def typed(font, letters):
    return text(letters, f'<w:rFonts w:ascii="{font}" w:hAnsi="{font}"/>')


save(
    'signs',
    [
        paragraph(
            text('Paid ')
            + sign('Wingdings', 'F0FC')
            + text(' open ')
            + sign('Wingdings', 'F0FB')
            + text(' boxes ')
            + ''.join(sign('Wingdings', number) for number in ('F0FE', 'F0FD', 'F078', 'F0A8'))
            + text(' second font ')
            + sign('Wingdings 2', 'F050')
            + sign('Wingdings 2', 'F04F')
        ),
        paragraph(
            text('5 ')
            + sign('Symbol', 'F0B1')
            + text(' 2 mm, dose 50 ')
            + sign('Symbol', 'F06D')
            + text('g, ')
            + sign('Symbol', 'F0B3')
            + text(' 18 years, 37 ')
            + sign('Symbol', 'F0B0')
            + text('C')
        ),
        paragraph(
            text('Typed ')
            + typed('Wingdings', 'ü')
            + text(' and ')
            + typed('Symbol', 'm')
            + text('g and ')
            + typed('Wingdings', '\uf0fb')
            + text(', field ')
            + field('SYMBOL 252 \\f "Wingdings" \\s 11')
        ),
        paragraph(text('Mail ') + typed('FontAwesome', '\uf0e0') + text(' office@example.com')),
    ],
)


# ---- fields

save(
    'fields',
    [
        paragraph(
            text('Dear ')
            + mark('begin')
            + code('IF')
            + field('MERGEFIELD Sex', text('M'))
            + code('= "M" "Mr" "Ms"')
            + mark('separate')
            + text('Mr')
            + mark('end')
            + text(' Khan, file ')
            + f'<w:fldSimple w:instr=" DOCPROPERTY Ref ">{text("REF-0012")}</w:fldSimple>'
        ),
        paragraph(text('Printed on ') + field('DATE', text('05/06/2026')) + text(' by Ali')),
        paragraph(text('Written by ') + field('AUTHOR') + text(' and checked')),
        paragraph(
            text('The report ')
            + field('XE "report"')
            + field('HYPERLINK "https://example.com"', text('is here'))
        ),
        paragraph(text('Broken: ') + mark('begin') + code('REF missing')),
        paragraph(text('Rs. 12,50,000 after the broken field')),
        paragraph(
            text('Again: ')
            + mark('begin')
            + code('REF a')
            + field('SEQ b', text('8'))
            + text(' and the end')
        ),
    ],
)


# ---- groups of text boxes and pictures


SIZE = '<wp:extent cx="3000000" cy="1000000"/>'
ABOUT = '<wp:docPr id="1" name="Drawing"/>'


def drawing(kind, content):
    data = f'<a:graphicData uri="{NAMES[kind]}">{content}</a:graphicData>'
    return (
        f'<w:drawing><wp:inline>{SIZE}{ABOUT}<a:graphic>{data}</a:graphic></wp:inline></w:drawing>'
    )


def in_front_of_text(inline):
    """The same drawing at a place of its own on the page, 1 cm from the left and the upper edge."""
    place = '<wp:posOffset>360000</wp:posOffset>'
    anchor = (
        '<wp:anchor behindDoc="0" simplePos="0" locked="0" layoutInCell="1" allowOverlap="1" '
        'relativeHeight="2"><wp:simplePos x="0" y="0"/>'
        f'<wp:positionH relativeFrom="page">{place}</wp:positionH>'
        f'<wp:positionV relativeFrom="page">{place}</wp:positionV>{SIZE}<wp:wrapNone/>{ABOUT}'
    )
    return (
        inline.replace('<wp:inline>', anchor)
        .replace(SIZE + ABOUT, '')
        .replace('</wp:inline>', '</wp:anchor>')
    )


def group(shapes, change=lambda drawing: drawing):
    frame = (
        '<wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="1000000"/>'
        '<a:chOff x="0" y="0"/><a:chExt cx="6000000" cy="2000000"/></a:xfrm></wpg:grpSpPr>'
    )
    content = f'<wpg:wgp><wpg:cNvGrpSpPr/>{frame}{shapes}</wpg:wgp>'
    return paragraph(f'<w:r>{change(drawing("wpg", content))}</w:r>')


def frame(width, height):
    size = f'<a:off x="0" y="0"/><a:ext cx="{width}" cy="{height}"/>'
    return f'<a:xfrm>{size}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'


def text_box(words):
    return (
        f'<wps:wsp><wps:cNvSpPr/><wps:spPr>{frame(2000000, 600000)}</wps:spPr>'
        f'<wps:txbx><w:txbxContent>{paragraph(text(words))}</w:txbxContent></wps:txbx>'
        '<wps:bodyPr/></wps:wsp>'
    )


def picture(link):
    return (
        '<pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="Picture"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{link}"/><a:stretch><a:fillRect/></a:stretch>'
        f'</pic:blipFill><pic:spPr>{frame(1200000, 1200000)}</pic:spPr></pic:pic>'
    )


def old_box(words):
    return (
        '<v:shape style="width:80pt;height:30pt"><v:textbox><w:txbxContent>'
        f'{paragraph(text(words))}</w:txbxContent></v:textbox></v:shape>'
    )


def add_image(document, colour):
    """Stores a small picture in the file and returns the link to it."""
    image = io.BytesIO()
    Image.new('RGB', (40, 40), colour).save(image, 'png')
    return document.part.get_or_add_image(image)[0]


def add_groups(document):
    end = document.element.body.sectPr
    red, green, blue = (add_image(document, colour) for colour in ('red', 'green', 'blue'))
    old_picture = f'<v:shape style="width:40pt;height:40pt"><v:imagedata r:id="{blue}"/></v:shape>'
    for block in (
        group(text_box('Director') + text_box('Accounts') + text_box('Sales')),
        group(picture(red) + text_box('Before') + picture(green) + text_box('After')),
        paragraph(
            '<w:r><w:pict><v:group style="width:200pt;height:80pt">'
            f'{old_box("Old one")}{old_picture}{old_box("Old two")}</v:group></w:pict></w:r>'
        ),
    ):
        end.addprevious(element(block))


save('boxes', [paragraph(text('Our staff'))], add_groups)


def add_letterhead(document):
    """A logo with the address beside it, as one group in front of the text."""
    logo = picture(add_image(document, 'navy'))
    first = document.element.body[0]
    first.addprevious(element(group(logo + text_box('Sample Traders, Lahore'), in_front_of_text)))


save('letterhead', [paragraph(text('Dear Sir,')), paragraph(text('Thank you.'))], add_letterhead)


# ---- a picture that is not in the file but on the computer of the author


def add_linked_picture(document):
    address = 'file:///C:/logos/logo.png'
    link = document.part.relate_to(address, f'{NAMES["r"]}/image', is_external=True)
    linked = picture(link).replace('r:embed', 'r:link')
    block = element(paragraph(f'<w:r>{drawing("pic", linked)}</w:r>'))
    document.element.body.sectPr.addprevious(block)


save('linked', [paragraph(text('Logo:'))], add_linked_picture)


# ---- a diagram (SmartArt), and a new kind of chart that is stored as a picture as well


def add_diagram(document):
    points = ''.join(
        f'<dgm:pt><dgm:t><a:p><a:r><a:t>{words}</a:t></a:r></a:p></dgm:t></dgm:pt>'
        for words in ('Plan the work', '', 'Check the sums')
    )
    data = f'<dgm:dataModel {DECLARATIONS}><dgm:ptLst>{points}</dgm:ptLst></dgm:dataModel>'
    place = PackURI('/word/diagrams/data1.xml')
    part = Part(place, 'application/xml', data.encode(), document.part.package)
    link = document.part.relate_to(part, f'{NAMES["r"]}/diagramData')
    diagram = drawing('dgm', f'<dgm:relIds r:dm="{link}"/>')
    chart = (
        f'<mc:AlternateContent><mc:Choice>{drawing("cx", "<cx:chart/>")}</mc:Choice>'
        f'<mc:Fallback>{drawing("pic", picture(add_image(document, "red")))}</mc:Fallback>'
        '</mc:AlternateContent>'
    )
    for content in (diagram, chart):
        block = element(paragraph(f'<w:r>{content}</w:r>'))
        document.element.body.sectPr.addprevious(block)


save('diagram', [paragraph(text('Our steps'))], add_diagram)


# ---- tracked changes


def deleted(words):
    return f'<w:del {CHANGE}><w:r><w:delText>{words}</w:delText></w:r></w:del>'


NUMBERED = '<w:pStyle w:val="ListNumber"/>'
save(
    'tracked',
    [
        paragraph(text('Scope'), NUMBERED),
        paragraph(deleted('Old clause'), NUMBERED + WITHOUT_END),
        paragraph(text('Payment is the second clause'), NUMBERED),
        paragraph(
            text('The price is ')
            + deleted('500')
            + f'<w:ins {CHANGE}>{text("750")}</w:ins>'
            + text(' rupees')
        ),
        paragraph(text('One line '), WITHOUT_END),
        paragraph(deleted('without the middle '), WITHOUT_END),
        paragraph(text('of three')),
        table(
            row(cell('Item') + cell('Rate'))
            + row(cell('Old item') + cell('999'), f'<w:del {CHANGE}/>')
            + row(cell('Rice') + cell('250') + cell('Old cell', f'<w:cellDel {CHANGE}/>'))
        ),
        table(row(cell('Old table') + cell('1'), f'<w:del {CHANGE}/>')),
        paragraph(f'<w:moveFrom {CHANGE}>{text("Moved")}</w:moveFrom>', WITHOUT_END),
        paragraph(f'<w:moveTo {CHANGE}>{text("Moved to the end")}</w:moveTo>'),
        paragraph(text('Last line'), WITHOUT_END),
    ],
)


# ---- text inside other elements


def add_imported_part(document):
    page = b'<p>Imported</p>'
    part = Part(PackURI('/word/part.html'), 'text/html', page, document.part.package)
    link = document.part.relate_to(part, RELATIONSHIP_TYPE.A_F_CHUNK)
    document.element.body.sectPr.addprevious(element(f'<w:altChunk r:id="{link}"/>'))


ALTERNATIVE = (
    f'<mc:AlternateContent><mc:Choice Requires="wps">{paragraph(text("New form"))}</mc:Choice>'
    f'<mc:Fallback>{paragraph(text("Old form"))}</mc:Fallback></mc:AlternateContent>'
)
COLUMN = f'<w:customXml w:element="column">{cell("Lahore")}</w:customXml>'
save(
    'nested',
    [
        paragraph(text('Before the cover')),
        '<w:sdt><w:sdtContent>'
        + paragraph(text('Cover'))
        + paragraph(text('End of the wide page'), LANDSCAPE)
        + paragraph(text('Upright page'))
        + '</w:sdtContent></w:sdt>',
        ALTERNATIVE,
        paragraph(
            f'<w:smartTag>{text("Tagged ")}</w:smartTag><w:bdo w:val="ltr">{text("words")}</w:bdo>'
        ),
        table(f'<w:customXml w:element="row">{row(cell("City") + COLUMN)}</w:customXml>'),
        paragraph(
            '<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>kan</w:t></w:r></w:rt>'
            '<w:rubyBase><w:r><w:t>Word</w:t></w:r></w:rubyBase></w:ruby></w:r>'
        ),
    ],
    add_imported_part,
)


# ---- numbers of lists


def add_lists(document):
    numbering = document.part.numbering_part.element
    formats = {
        'ordinal': '%1',
        'ordinalText': '%1 rule:',
        'cardinalText': 'Part %1:',
        'numberInDash': '%1',
        'decimalEnclosedCircle': '%1',
        'arabicAbjad': '%1)',
        'none': '%1',
        'thaiLetters': '%1.',
    }
    for number, (kind, pattern) in enumerate(formats.items(), 100):
        level = (
            f'<w:lvl w:ilvl="0"><w:start w:val="2"/><w:numFmt w:val="{kind}"/>'
            f'<w:lvlText w:val="{pattern}"/><w:lvlJc w:val="left"/></w:lvl>'
        )
        numbering.insert(
            0, element(f'<w:abstractNum w:abstractNumId="{number}">{level}</w:abstractNum>')
        )
        numbering.append(
            element(f'<w:num w:numId="{number}"><w:abstractNumId w:val="{number}"/></w:num>')
        )
        settings = f'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="{number}"/></w:numPr>'
        for place in ('first', 'second'):
            document.element.body.sectPr.addprevious(
                element(paragraph(text(f'{kind} {place}'), settings))
            )


save('lists', [], add_lists)


def level(index, kind, pattern, settings='', indent=0):
    return (
        f'<w:lvl w:ilvl="{index}"><w:start w:val="1"/><w:numFmt w:val="{kind}"/>{settings}'
        f'<w:lvlText w:val="{pattern}"/><w:lvlJc w:val="left"/>'
        f'<w:pPr><w:ind w:left="{indent}" w:hanging="0"/></w:pPr></w:lvl>'
    )


def style(name, based_on, settings):
    return (
        f'<w:style w:type="paragraph" w:customStyle="1" w:styleId="{name}"><w:name w:val="{name}"/>'
        f'<w:basedOn w:val="{based_on}"/><w:pPr>{settings}</w:pPr></w:style>'
    )


def add_clauses(document):
    """A contract. Its styles bring the numbers along, and the sections are counted through all articles."""
    levels = (
        level(0, 'upperRoman', 'Article %1.')
        + level(1, 'decimal', '%2.', '<w:lvlRestart w:val="0"/>', 1440)
        + level(2, 'lowerLetter', '(%3)', '<w:pStyle w:val="Point"/>', 2160)
    )
    numbering = document.part.numbering_part.element
    numbering.insert(0, element(f'<w:abstractNum w:abstractNumId="50">{levels}</w:abstractNum>'))
    numbering.append(element('<w:num w:numId="50"><w:abstractNumId w:val="50"/></w:num>'))
    for name, based_on, settings in (
        ('Article', 'Normal', '<w:numPr><w:numId w:val="50"/></w:numPr>'),
        # The list is that of the style below, only the level differs. The style has an indent of its own.
        (
            'Section',
            'Article',
            '<w:numPr><w:ilvl w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="0"/>',
        ),
        # The style names no level, but a level of the list names the style.
        ('Point', 'Normal', '<w:numPr><w:numId w:val="50"/></w:numPr>'),
    ):
        document.styles.element.append(element(style(name, based_on, settings)))
    for name, words in (
        ('Article', 'Scope'),
        ('Section', 'The work'),
        ('Section', 'The place'),
        ('Point', 'The hall'),
        ('Point', 'The yard'),
        ('Article', 'Price'),
        ('Section', 'The sum'),
        ('Point', 'In rupees'),
    ):
        block = element(paragraph(text(words), f'<w:pStyle w:val="{name}"/>'))
        document.element.body.sectPr.addprevious(block)


save('clauses', [], add_clauses)


# ---- formulas and raised digits


def run(letters):
    return f'<m:r><m:t xml:space="preserve">{letters}</m:t></m:r>'


def fraction(above, below):
    return f'<m:f><m:num>{run(above)}</m:num><m:den>{run(below)}</m:den></m:f>'


def formula(name, content):
    return paragraph(text(f'{name}: ') + f'<m:oMath>{content}</m:oMath>')


def raised(words):
    return text(words, '<w:vertAlign w:val="superscript"/>')


save(
    'formulas',
    [
        paragraph(text('Load 5 x 10') + raised('6') + text(' N, 10') + raised('-3') + text(' mm')),
        paragraph(
            text('Fee Rs. 500') + raised('1') + text(' on the 1') + raised('st') + text(' day')
        ),
        formula('Triangle', run('A=') + fraction('1', '2') + run('bh')),
        formula(
            'Interest',
            run('S=P')
            + f'<m:sSup><m:e><m:d><m:e>{run("1+")}{fraction("r", "100")}</m:e></m:d></m:e>'
            + f'<m:sup>{run("12")}</m:sup></m:sSup>',
        ),
        formula(
            'Root',
            run('x=')
            + '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>'
            + f'<m:e>{run("a+16")}</m:e></m:rad>',
        ),
        formula(
            'Sum',
            '<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr>'
            f'<m:sub>{run("i=1")}</m:sub><m:sup>{run("10")}</m:sup><m:e>{run("x")}</m:e></m:nary>',
        ),
        formula('Ratio', fraction('a+b', 'c-1')),
    ],
)


# ---- a file from another program: every name has another prefix than in Word, w:val is ns0:val

with (
    zipfile.ZipFile(out / 'fields.docx') as source,
    zipfile.ZipFile(out / 'other_prefix.docx', 'w', zipfile.ZIP_DEFLATED) as target,
):
    for part in source.namelist():
        content = source.read(part)
        if part.startswith('word/') and part.endswith('.xml'):
            content = ElementTree.tostring(ElementTree.fromstring(content), encoding='utf-8')
        target.writestr(part, content)
