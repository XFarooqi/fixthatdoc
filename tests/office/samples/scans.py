"""scans.py <samples folder>

Writes pages as a scanner or a phone sees them into the folder "scans". For every picture there is a file with the same name
and the ending .json: the words of the page with their places, and the matrix that moved the page into the picture. So a check
can tell which words were read, and whether the invisible text of a PDF lies where the word is seen.
"""

import json
import sys
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFilter, ImageFont

DPI = 200
SCALE = DPI / 72
FONTS = '/usr/share/fonts/truetype/liberation/'
SERIF = FONTS + 'LiberationSerif-Regular.ttf'
BOLD = FONTS + 'LiberationSans-Bold.ttf'
NASKH = '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf'
DARK_BLUE = (0.12, 0.22, 0.39)
WHITE = (1, 1, 1)

out = Path(sys.argv[1]) / 'scans'
random = np.random.default_rng(7)

AGREEMENT = [
    ('Service agreement', 20),
    ('This agreement is made on 15 March 2026 between the supplier and the customer. The', 12),
    (
        'supplier shall provide the services described in this schedule with reasonable skill and',
        12,
    ),
    ('care, and in accordance with the timetable agreed by both parties.', 12),
    (
        'Where a delay is caused by events outside the control of either party, the timetable will',
        12,
    ),
    ('be extended by a period equal to the delay. Invoice number 2026-0415 for Rs. 12,750.50', 12),
    ('is payable within 30 days.', 12),
    ('Payment terms: 40% on signature, 35% on delivery and 25% on final acceptance. Contact', 12),
    ('accounts@example.com or 0300-1234567.', 12),
    ('CNIC 35202-1234567-1 of the authorised person, dated 05/06/2026, Lahore office,', 12),
    ('second floor.', 12),
]
MATERIAL = [
    ['Item', 'Quantity', 'Amount'],
    ['Cement bags', '120', '150,000.00'],
    ['Steel rods', '250', '712,500.00'],
    ['Total', '370', '862,500.00'],
]
INVOICE = [
    ['Description of goods', 'Quantity', 'Rate', 'Amount (Rs.)'],
    ['Portland cement, 50 kg bag', '120', '1,250.00', '150,000.00'],
    ['Steel rod 12 mm, grade 60', '2,500', '285.00', '712,500.00'],
    ['Transport to site', '3', '8,500.00', '25,500.00'],
    ['Total', '', '', '888,000.00'],
]

ARABIC = [
    'اتفاقية تقديم خدمات بين المورد والعميل',
    'يلتزم المورد بتقديم الخدمات الموضحة في هذا الجدول بعناية',
    'وتدفع قيمة الفاتورة خلال شهر واحد من تاريخ التوقيع',
    'ويحق لكل طرف إنهاء هذه الاتفاقية بعد إشعار كتابي',
]
URDU = [
    'ملازمت کا معاہدہ',
    'یہ معاہدہ کمپنی اور ملازم کے درمیان طے پایا ہے',
    'تنخواہ ہر مہینے کی پہلی تاریخ کو ادا کی جائے گی',
    'دونوں فریق اس معاہدے کی پابندی کریں گے',
]


def new_page():
    page = pymupdf.open().new_page()
    page.insert_font('serif', SERIF)
    page.insert_font('bold', BOLD)
    return page


def table(page, x, y, widths, rows, header=None):
    height = 18
    for r, row in enumerate(rows):
        left = x
        for width, text in zip(widths, row, strict=True):
            box = (left, y + r * height, left + width, y + (r + 1) * height)
            is_header = header and r == 0
            page.draw_rect(box, width=0.5, fill=header if is_header else None)
            font, color = ('bold', WHITE) if is_header else ('serif', (0, 0, 0))
            place = (left + 5, box[3] - 5)
            page.insert_text(place, text, fontname=font, fontsize=11, color=color)
            left += width


def agreement():
    page = new_page()
    y = 90
    for text, size in AGREEMENT:
        page.insert_text((80, y), text, fontname='serif', fontsize=size)
        y += 34 if text.endswith('.') or size > 12 else 16
    table(page, 80, y, [150, 150, 150], MATERIAL)
    return page


def invoice():
    page = new_page()
    page.insert_text((60, 90), 'TAX INVOICE No. 2026-00417', fontname='serif', fontsize=18)
    table(page, 60, 120, [190, 80, 90, 110], INVOICE, header=DARK_BLUE)
    return page


def form():
    """Forms ask for numbers in boxes, one digit in each."""
    page = new_page()
    y = 90
    for label, value in [('CNIC number', '35202-1234567-1'), ('Mobile number', '03001234567')]:
        page.insert_text((60, y), label, fontname='serif', fontsize=12)
        table(page, 60, y + 10, [26] * len(value), [list(value)])
        y += 60
    return page


def picture_of(page):
    """The page as a grey picture, and its words with their places in it."""
    pixmap = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csGRAY)
    picture = Image.frombytes('L', (pixmap.width, pixmap.height), pixmap.samples)
    words = [(word[4], [value * SCALE for value in word[:4]]) for word in page.get_text('words')]
    return picture, words


def with_grain(picture, strength):
    grain = random.normal(0, strength, (picture.height, picture.width))
    return Image.fromarray((np.asarray(picture) + grain).clip(0, 255).astype('uint8'))


def matrix_between(corners, new_corners):
    """The matrix that moves four corners to their new places, as a camera does that does not look straight down."""
    rows, values = [], []
    for (x, y), (u, v) in zip(corners, new_corners, strict=True):
        rows += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        values += [u, v]
    return np.append(np.linalg.solve(np.array(rows, float), np.array(values, float)), 1).reshape(
        3, 3
    )


def moved(picture, new_corners, size, background):
    width, height = picture.size
    matrix = matrix_between([(0, 0), (width, 0), (width, height), (0, height)], new_corners)
    back = np.linalg.inv(matrix)
    back = tuple((back / back[2, 2]).flatten()[:8])
    options = (size, Image.Transform.PERSPECTIVE, back, Image.Resampling.BICUBIC)
    paper = Image.new('L', picture.size, 255).transform(*options)
    desk = with_grain(Image.new('L', size, background), 8)
    return Image.composite(picture.transform(*options), desk, paper), matrix


def tilted(picture, degrees):
    """The page as it lies on the glass of a scanner: turned a little, on white."""
    width, height = picture.size
    turn = np.radians(degrees)
    cos, sin = np.cos(turn), np.sin(turn)
    x, y = width / 2, height / 2
    corners = [(0, 0), (width, 0), (width, height), (0, height)]
    new = [
        ((u - x) * cos - (v - y) * sin + x, (u - x) * sin + (v - y) * cos + y) for u, v in corners
    ]
    result = picture.rotate(-degrees, resample=Image.Resampling.BICUBIC, fillcolor=250)
    return result, matrix_between(corners, new)


def stamped(picture):
    result = picture.copy()
    draw = ImageDraw.Draw(result)
    for ring in range(6):
        draw.ellipse((690 - ring, 660 - ring, 1000 + ring, 930 + ring), outline=110)
    draw.text((740, 760), 'PAID 12 JUN', fill=110, font=ImageFont.truetype(BOLD, 34))
    return result


def in_shadow(picture):
    across, down = np.meshgrid(np.arange(picture.width), np.arange(picture.height))
    band = across + down * 0.7
    light = Image.fromarray(np.where((band > 700) & (band < 1300), 107, 255).astype('uint8'))
    light = np.asarray(light.filter(ImageFilter.GaussianBlur(25))) / 255
    return Image.fromarray((np.asarray(picture) * light).astype('uint8'))


def save(name, picture, words, matrix=None):
    matrix = np.eye(3) if matrix is None else matrix
    picture.save(out / f'{name}.jpg', quality=88, dpi=(DPI, DPI))
    truth = {'size': picture.size, 'words': words, 'matrix': matrix.tolist()}
    (out / f'{name}.json').write_text(json.dumps(truth), encoding='utf-8')


def save_turned_pdf(name, picture, words, quarters):
    """A PDF whose picture lies on its side. The truth is the upright page."""
    save(name, picture, words)
    turned = out / f'{name}.jpg'
    picture.rotate(-90 * quarters, expand=True).save(turned, quality=88, dpi=(DPI, DPI))
    document = pymupdf.open()
    width, height = (value / SCALE for value in Image.open(turned).size)
    document.new_page(width=width, height=height).insert_image(
        (0, 0, width, height), filename=turned
    )
    document.save(out / f'{name}.pdf')
    turned.unlink()


out.mkdir(parents=True, exist_ok=True)
page, words = picture_of(agreement())
agreement().parent.save(out / 'with_text.pdf')
width, height = page.size

save('level', with_grain(page, 2), words)
for degrees in (2, -5, 10):
    picture, matrix = tilted(page, degrees)
    save(f'tilted{degrees:+d}', with_grain(picture, 4), words, matrix)
from_the_side = [(150, 270), (width + 150, 90), (width + 150, height + 260), (150, height + 60)]
picture, matrix = moved(page, from_the_side, (width + 320, height + 380), 120)
save('photo', with_grain(picture, 4), words, matrix)
save('pale', with_grain(page.point(lambda tone: 185 + tone * 30 // 255), 6), words)
save('shadow', with_grain(in_shadow(page), 5), words)
save('stamp', stamped(page), words)
for quarters, name in enumerate(['clockwise', 'upside-down', 'counterclockwise'], start=1):
    save_turned_pdf(name, page, words, quarters)
save('invoice', with_grain(picture_of(invoice())[0], 4), picture_of(invoice())[1])
save('form', with_grain(picture_of(form())[0], 4), picture_of(form())[1])


def right_to_left(lines):
    """A page in Naskh letters. MuPDF cannot join Arabic letters, Pillow can."""
    picture = Image.new('L', (1654, 1000), 255)
    draw = ImageDraw.Draw(picture)
    font = ImageFont.truetype(NASKH, 44, layout_engine=ImageFont.Layout.RAQM)
    for number, line in enumerate(lines):
        place = (1500, 120 + 110 * number)
        draw.text(place, line, fill=0, font=font, anchor='rs', direction='rtl')
    return picture


for name, lines in (('arabic', ARABIC), ('urdu', URDU)):
    save(name, with_grain(right_to_left(lines), 4), [(' '.join(lines), [])])

pages = [page, page.transpose(Image.Transpose.ROTATE_180)]
pages[0].save(
    out / 'two_pages.tif',
    save_all=True,
    append_images=pages[1:],
    compression='tiff_lzw',
    dpi=(200, 200),
)
page.resize((width // 2, height // 2), Image.Resampling.LANCZOS).save(out / 'small.png')
# A fax has half as many dots down as across. The words are where they are on the whole page.
save('fax', page, words)
(out / 'fax.jpg').unlink()
fax = page.resize((width, height // 2), Image.Resampling.LANCZOS).convert('1')
fax.save(out / 'fax.tif', compression='group4', dpi=(DPI, DPI / 2))
Image.new('RGB', (800, 600), 'white').save(out / 'blank.png')

# A download that stopped too early: half a page can be read, or nothing at all.
whole = (out / 'level.jpg').read_bytes()
(out / 'cut.jpg').write_bytes(whole[: len(whole) // 2])
(out / 'unreadable.jpg').write_bytes(whole[:400])
