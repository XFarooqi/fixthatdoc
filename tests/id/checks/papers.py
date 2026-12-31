"""Checks the results of cases/papers.mjs."""

import io
import sys
from pathlib import Path

import numpy as np
import pikepdf
import pymupdf
from PIL import Image

sys.path.insert(0, str(Path(__file__).parents[2] / 'lib'))
from results import SAMPLES, check, run_checks

CORNERS = [(220, 0, 0), (0, 160, 0), (0, 0, 220), (240, 200, 0)]  # see samples/cards.py
DPI = 100  # pages are drawn with this
CARD = (1712, 1080)
MM = 25.4  # in an inch
ORIENTATION, RESOLUTION = 0x0112, (0x011A, 0x011B, 0x0128)  # numbers of details in a photo


def pixels(image):
    return np.asarray(image.convert('RGB')).astype(int)


def sample(name):
    return pixels(Image.open(SAMPLES / name))


def draw(path, page=0):
    picture = pymupdf.open(path)[page].get_pixmap(dpi=DPI)
    rows = np.frombuffer(picture.samples, np.uint8).reshape(picture.h, picture.w, picture.n)
    return rows[:, :, :3].astype(int)


def places(path, page=0):
    """Where the pictures of a page are: left, top, right and bottom in millimetres."""
    return [
        [side / 72 * MM for side in info['bbox']]
        for info in pymupdf.open(path)[page].get_image_info()
    ]


def pictures_in(path):
    """The data of all pictures as they are stored."""
    with pikepdf.open(path) as document:
        streams = [part for part in document.objects if isinstance(part, pikepdf.Stream)]
        return [part.read_raw_bytes() for part in streams if part.get('/Subtype') == '/Image']


def jpegs_in(path):
    return [Image.open(io.BytesIO(data)) for data in pictures_in(path) if data[:2] == b'\xff\xd8']


def assert_near(got, wanted, reach):
    assert np.abs(np.subtract(got, wanted)).max() <= reach, f'{got} instead of {wanted}'


def at(image, place, across, down):
    """The colour at a part of a place in millimetres, on a drawn page."""
    left, top, right, bottom = (side / MM * DPI for side in place)
    return image[int(top + down * (bottom - top)), int(left + across * (right - left))]


def assert_upright(image, place, reach=45):
    """The four corners of a card have their colours, so it is not turned, mirrored or cut."""
    spots = [(0.015, 0.025), (0.985, 0.025), (0.015, 0.975), (0.985, 0.975)]
    for spot, color in zip(spots, CORNERS, strict=True):
        assert_near(at(image, place, *spot), color, reach)


def assert_no_details(path):
    """Of all that a phone writes into a photo, only the direction it was held in may stay."""
    data = path.read_bytes()
    for word in (b'TestPhone', b'GPS'):
        assert word not in data, f'{word} is still in the file'
    for jpeg in jpegs_in(path) if path.suffix == '.pdf' else [Image.open(path)]:
        assert set(jpeg.getexif()) <= {ORIENTATION, *RESOLUTION}, dict(jpeg.getexif())


def size_of(place):
    left, top, right, bottom = place
    return right - left, bottom - top


def red_dot(image):
    return np.argwhere((image[:, :, 0] > 200) & (image[:, :, 1] < 60))


def assert_print(path, size, dpi=300):
    image = Image.open(path)
    assert image.size == size, image.size
    assert round(image.info['dpi'][0]) == dpi, image.info['dpi']
    return pixels(image)


# ---------- Images to PDF


@check('pictures of all kinds in one PDF')
def all_kinds(result):
    document = pymupdf.open(result.file)
    assert len(document) == 6
    assert_near(document[0].rect.br, (1712 * 0.75, 1080 * 0.75), 0.1)  # 96 pixels for an inch
    for page in (0, 1):
        assert document[page].rect.width > document[page].rect.height
        assert_upright(draw(result.file, page), places(result.file, page)[0])
    assert_near(document[3].rect.width, 800 / 200 * 72, 0.2)  # the TIFF knows its size
    assert draw(result.file, 2)[400, 5].min() > 200, 'what is transparent has to be white'
    assert any(
        jpeg.size == CARD and (pixels(jpeg) == sample('front.jpg')).all()
        for jpeg in jpegs_in(result.file)
    )
    assert_no_details(result.file)


@check('pages turn with their pictures')
def turned_pages(result):
    wide, high = (page.rect for page in pymupdf.open(result.file))
    assert wide.width > wide.height and high.width < high.height
    place = places(result.file)[0]
    width, height = size_of(place)
    assert_near(place[0], 10, 0.1)
    assert_near(width / height, CARD[0] / CARD[1], 0.002)


@check('a picture that fills the page')
def full_page(result):
    page = draw(result.file)
    assert page[3, 3].max() < 254 and page[-4, -4].max() < 254


@check('a PDF for each picture')
def one_each(result):
    heic, webp, cmyk, grey = result.files
    for file in result.files:
        assert pymupdf.open(file)[0].rect.width == 792
    for file in (heic, webp):
        assert_upright(draw(file), places(file)[0], reach=70)
    assert jpegs_in(grey)[0].mode == 'L'
    source = SAMPLES / 'cmyk.jpg'
    assert any(data[-2000:] == source.read_bytes()[-2000:] for data in pictures_in(cmyk)), (
        'packed again'
    )
    # The same program draws both, because each one turns printing colours into red, green and blue in its own way.
    wanted = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.Pixmap(source))
    for across, down in (
        (0.015, 0.025),
        (0.985, 0.025),
        (0.015, 0.975),
        (0.985, 0.975),
        (0.5, 0.2),
    ):
        color = wanted.pixel(int(across * wanted.w), int(down * wanted.h))
        assert_near(at(draw(cmyk), places(cmyk)[0], across, down), color, 12)


# ---------- ID card


@check('both sides of a card')
def both_sides(result):
    stored = [pixels(jpeg) for jpeg in jpegs_in(result.file)]
    assert len(stored) == 2
    for side in ('front.jpg', 'back.jpg'):
        assert any((picture == sample(side)).all() for picture in stored), (
            f'{side} was packed again'
        )
    page = draw(result.file)
    for place in places(result.file):
        assert_upright(page, place)
        assert CARD[0] / (size_of(place)[0] / MM) > 220, 'too coarse for a print'


@check('a card in its real size')
def real_size(result):
    page = draw(result.file)
    for place in places(result.file):
        assert_near(size_of(place)[0], 85.6, 0.2)
        assert_upright(page, place)
    assert_no_details(result.file)


def marked_cards(path):
    """The pixels of both cards. The mark has to be part of them, so the clean card must not be anywhere in the file."""
    with pikepdf.open(path) as document:
        pictures = [part for part in document.pages[0].Resources.XObject.values()]
        masks = [picture for picture in pictures if '/SMask' in picture]
        assert len(pictures_in(path)) == len(pictures) + len(masks), (
            'there is a picture that no page shows'
        )
        images = [pikepdf.PdfImage(picture).as_pil_image() for picture in pictures]
    cards = [pixels(image) for image in images if image.width / image.height > 1.4]
    assert len(cards) == 2, [image.size for image in images]
    clean = sample('front.jpg')
    for card in cards:
        assert card.shape != clean.shape or np.abs(card - clean).mean() > 0.5
    return cards


def share_of_red(image):
    return (image[:, :, 0] - image[:, :, 1] > 45).mean()


@check('a card with a mark', 'a card with many marks')
def marked(result):
    for card in marked_cards(result.file):
        assert share_of_red(card) > 0.015, share_of_red(card)


@check('a card with an Urdu mark')
def urdu_mark(result):
    marked_cards(result.file)
    page = draw(result.file)
    top = page[: len(page) // 3]
    assert share_of_red(top) > 0.004 > share_of_red(page[len(page) // 2 :]), (
        'the mark belongs to the top'
    )


@check('the middle of a card')
def middle(result):
    assert (856, 540) in [jpeg.size for jpeg in jpegs_in(result.file)]


@check('a card as JPG')
def card_as_jpg(result):
    assert_print(result.file, (2480, 3508))


# ---------- Passport photo


@check('35 x 45 mm')
def passport_size(result):
    dot = red_dot(assert_print(result.file, (413, 531)))
    assert_near(dot.mean(0), (262, 206), 1.5)
    height, width = np.ptp(dot, axis=0)
    assert abs(height - width) <= 1, 'the face is stretched'
    assert_no_details(result.file)


@check('2 x 2 inch in front of white')
def white_wall(result):
    photo = assert_print(result.file, (600, 600))
    for y, x in ((5, 5), (5, -6), (150, 8)):
        assert photo[y, x].min() > 250


@check('a photo below 30 KB')
def small_file(result):
    assert result.file.stat().st_size <= 30_000
    assert_print(result.file, (413, 531))


@check('a photo that is too small')
def enlarged(result):
    assert_print(result.file, (413, 531))


@check('a photo of any size')
def any_size(result):
    assert_print(result.file, (472, 295))
    assert_no_details(result.file)


# ---------- Photo sheet


@check('eight photos on a print')
def eight_photos(result):
    image = Image.open(result.file)
    assert_print(result.file, image.size)
    assert sorted(image.size) == [1200, 1800]
    faces = []
    for y, x in red_dot(pixels(image)):
        if not any(abs(y - top) < 60 and abs(x - left) < 60 for top, left in faces):
            faces.append((y, x))
    assert len(faces) == 8, faces


@check('forty photos on A4 pages')
def forty_photos(result):
    pages = range(len(pymupdf.open(result.file)))
    photos = [place for page in pages for place in places(result.file, page)]
    assert len(photos) == 40
    assert len(pictures_in(result.file)) == 1, 'each photo is stored again'
    for photo in photos:
        assert_near(size_of(photo), (35, 45), 0.05)


# ---------- Signature


@check('a signature without its paper')
def clean_signature(result):
    image = Image.open(result.file).convert('RGBA')
    assert image.width < 1150 and image.height < 420, image.size
    rows = np.asarray(image).astype(int)
    cover = rows[:, :, 3]
    assert cover[2, 2] < 20 and (cover < 20).mean() > 0.85
    red, _, blue, _ = rows[cover > 200].mean(0)
    assert blue > red + 60, 'the ink is not blue any more'


@check('a black signature')
def black_signature(result):
    image = Image.open(result.file)
    assert image.size == (1600, 900)
    rows = np.asarray(image.convert('RGBA'))
    assert rows[rows[:, :, 3] > 200][:, :3].max() < 40


run_checks()
