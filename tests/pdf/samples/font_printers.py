"""Files for the samples of fonts.py that other programs make: each of them has its own way to write fonts."""

import io
import subprocess
import tempfile
from pathlib import Path

import pymupdf as mupdf
from font_outlines import type1_font
from font_parts import BOLD, REST, SECRET, TEXT, finish
from reportlab import rl_config
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as ReportlabFont
from reportlab.pdfgen.canvas import Canvas

LOMA = '/usr/share/fonts/opentype/tlwg/Loma-Bold.otf'


def run_program(*command, **options):
    environment = {
        'SOURCE_DATE_EPOCH': '1767225600',
        'PATH': '/usr/bin:/bin',
        'HOME': options.pop('home'),
    }
    subprocess.run(command, check=True, capture_output=True, env=environment, **options)


def from_libreoffice(sheet, family):
    paragraphs = ''.join(f'<p>{line}</p>' for line in REST)
    page = (
        f'<html><body style="font-family:\'{family}\'; font-size:14pt"><p>{SECRET}</p>{paragraphs}'
    )
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / 'letter.html'
        source.write_text(page + '</body></html>')
        run_program(
            *('soffice', '--headless', '--convert-to', 'pdf:writer_web_pdf_Export'),
            *('--outdir', folder, str(source)),
            home=folder,
        )
        sheet.data = (Path(folder) / 'letter.pdf').read_bytes()
    made(sheet)


def made(sheet, word=SECRET):
    """A box over the word, wherever the other program has put it."""
    with mupdf.open(stream=sheet.data) as document:
        page = document[0]
        [place] = page.search_for(word)
        height = page.rect.height
        sheet.cover(place.x0 - 1.5, height - place.y1, place.x1 + 1.5, height - place.y0)


def libreoffice(sheet):
    from_libreoffice(sheet, 'Liberation Serif')


def libreoffice_opentype(sheet):
    from_libreoffice(sheet, 'Loma')


def through_cairo(sheet, data):
    """pdftocairo draws a PDF file with Cairo, which writes fonts of its own."""
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder) / 'in.pdf', Path(folder) / 'out.pdf'
        source.write_bytes(data)
        run_program('pdftocairo', '-pdf', str(source), str(target), home=folder)
        sheet.data = target.read_bytes()
    made(sheet)


def written(path):
    """A page that PyMuPDF writes with a font file."""
    document = mupdf.open()
    page = document.new_page()
    for i, line in enumerate([SECRET, *REST]):
        page.insert_text((72, 120 + 30 * i), line, fontname='F2', fontfile=path, fontsize=14)
    return document


def cairo(sheet):
    through_cairo(sheet, written(BOLD).tobytes())


def cairo_opentype(sheet):
    through_cairo(sheet, written(LOMA).tobytes())


def cairo_type1(sheet):
    finish(sheet, type1_font(sheet, TEXT))
    out = io.BytesIO()
    sheet.pdf.save(out, static_id=True)
    sheet.boxes = []
    through_cairo(sheet, out.getvalue())


def pymupdf(sheet):
    document = written(BOLD)
    document.subset_fonts()
    sheet.data = document.tobytes(garbage=4, deflate=True, no_new_id=True)
    made(sheet)


def pymupdf_html(sheet):
    document = mupdf.open()
    page = document.new_page()
    paragraphs = ''.join(f'<p>{line}</p>' for line in REST)
    page.insert_htmlbox((72, 100, 520, 400), f'<p>{SECRET}</p>{paragraphs}')
    document.subset_fonts()
    sheet.data = document.tobytes(garbage=4, deflate=True, no_new_id=True)
    made(sheet)


def reportlab(sheet):
    """reportlab puts all of ASCII into every font, but other letters only when they are used."""
    rl_config.invariant = 1
    secret, rest = 'Жорвакс Эльтиц', 'Дело решено в срок и письмо отправлено'
    pdfmetrics.registerFont(ReportlabFont('Sample', BOLD))
    out = io.BytesIO()
    canvas = Canvas(out, pagesize=(595, 842), pageCompression=0)
    canvas.setFont('Sample', 16)
    canvas.drawString(72, 700, secret)
    canvas.drawString(72, 670, rest)
    canvas.save()
    sheet.data = out.getvalue()
    made(sheet, secret)
