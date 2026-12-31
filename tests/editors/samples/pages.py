"""
Files for the tests of the PDF editors. Everything in them is made up.
Usage: pages.py <folder for the files>

every-page.pdf       the same content on seven kinds of pages: turned in all four ways, cropped, cropped and turned, and
                     one that does not begin at zero
letter.pdf           lines to cover and to type anew, on white and on a tinted band. Page 2 is turned
paper-signature.jpg  a photo of a signature on paper, in uneven light
"""

import io
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).parents[2] / 'pdf' / 'samples'))
from make import A4, Array, Dictionary, Name, line, new_page, photo, pikepdf, save

FOLDER = Path(sys.argv[1])

KINDS = [  # how the page is turned, its paper, the part that is shown
    (0, (0, 0, 595, 842), None),
    (90, (0, 0, 595, 842), None),
    (180, (0, 0, 595, 842), None),
    (270, (0, 0, 595, 842), None),
    (0, (0, 0, 595, 842), (60, 80, 520, 760)),
    (90, (-20, -30, 575, 812), (0, 40, 540, 700)),
    (270, (100, 100, 695, 942), None),
]


def every_page():
    pdf = pikepdf.new()
    data = io.BytesIO()
    photo((320, 200)).convert('L').convert('RGB').save(data, 'JPEG', quality=87)
    entries = {'ColorSpace': Name.DeviceRGB, 'BitsPerComponent': 8, 'Filter': Name.DCTDecode}
    picture = pdf.make_stream(data.getvalue(), Subtype=Name.Image, Width=320, Height=200, **entries)
    for number, (turn, paper, shown) in enumerate(KINDS, 1):
        content = [
            f'q 1 0 0 1 {paper[0]} {paper[1]} cm',
            line(130, 592, f'Page {number} original words stay selectable', 13),
            line(130, 562, 'Second line of the page', 11),
            'q 160 0 0 100 130 322 cm /Photo Do Q',
            'q .6 .7 .8 RG 120 542 300 70 re S Q Q',
        ]
        more = {'CropBox': Array(shown)} if shown else {}
        page = new_page(pdf, '\n'.join(content), A4, Rotate=turn, **more)
        page.MediaBox = Array(paper)
        page.Resources.XObject = Dictionary(Photo=picture)
    return pdf


def letter():
    pdf = pikepdf.new()
    bold = Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name('/Helvetica-Bold'))
    paragraph = [
        'First line of a paragraph that',
        'runs over three lines and has',
        'an ordinary line distance.',
    ]
    for turn in (0, 90):
        content = [
            'q .86 .92 .99 rg 60 612 475 50 re f Q',
            line(72, 742, 'Name: Sample Person', 14),
            'BT /Bold 12 Tf 72 712 Td (Amount due: 1,250.00) Tj ET',
            'q .1 .2 .5 rg ' + line(72, 632, 'Reference on a tinted band', 12) + ' Q',
            *(line(72, 542 - 16 * row, words, 11) for row, words in enumerate(paragraph)),
        ]
        page = new_page(pdf, '\n'.join(content), A4, Rotate=turn)
        page.Resources.Font.Bold = bold
    return pdf


def paper_signature():
    width, height = 1400, 700
    across, down = np.meshgrid(np.arange(width) / width, np.arange(height) / height)
    noise = np.random.default_rng(5).integers(-4, 5, across.shape)
    paper = 235 - 60 * across - 25 * down + noise
    rows = np.stack([paper, paper - 3, paper - 12], axis=2)
    picture = Image.fromarray(rows.clip(0, 255).astype('uint8'))
    wave = [
        (300 + 7 * t, 350 + 120 * math.sin(t / 7) * math.exp(-t / 90) + 40 * math.sin(t / 2.3))
        for t in range(110)
    ]
    ImageDraw.Draw(picture).line(wave, fill=(25, 35, 110), width=11, joint='curve')
    return picture.filter(ImageFilter.GaussianBlur(1.2))


save(every_page(), FOLDER, 'every-page')
save(letter(), FOLDER, 'letter')
paper_signature().save(FOLDER / 'paper-signature.jpg', quality=92)
