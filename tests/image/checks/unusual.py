"""Checks the results of cases/unusual.mjs."""

import io
import sys
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageFile

sys.path.insert(0, str(Path(__file__).parent))
from common import assert_near, assert_same, check, numbers, run_checks, sample, upright

PHOTO = 'quarters.png'  # what all these files show
WIDTH, HEIGHT = 320, 240


@check(
    *('tiff ' + kind for kind in ('cmyk', 'cmyk16', 'cmyk_lzw', 'planes', 'planes_in_strips')),
    *('tiff ' + kind for kind in ('fourth_channel_unused', 'preview_first', 'endless')),
    'PNG named jpg',
    *(f'turned {orientation}' for orientation in range(2, 9)),
)
def same_picture(result):
    assert_same(upright(result.file), sample(PHOTO))


@check('tiff ycbcr')
def rounded_colors(result):
    assert_same(upright(result.file), sample(PHOTO), tolerance=2)


@check('tiff grey4', 'tiff grey4_inverted')
def grey_with_16_steps(result):
    half_a_step = 255 / 15 / 2
    wanted = numbers(sample(PHOTO, 'L')) // 16 * 17
    difference = np.abs(numbers(upright(result.file, 'L')) - wanted).max()
    assert difference <= half_a_step, f'grey is off by up to {difference:.0f}'


@check('tiff grey_alpha', 'tiff premultiplied')
def fading_from_left_to_right(result):
    image = numbers(upright(result.file, 'RGBA'))
    fading = np.linspace(0, 255, WIDTH)
    assert np.abs(image[..., 3] - fading).max() <= 1, 'the transparency is wrong'
    mode = 'L' if 'grey' in result.name else 'RGB'
    wanted = numbers(sample(PHOTO, mode).convert('RGB'))
    solid = slice(
        WIDTH // 2, None
    )  # half transparent colours were rounded when the sample was made
    difference = np.abs(image[:, solid, :3] - wanted[:, solid]).max()
    assert difference <= 2, f'colours are off by up to {difference:.0f}'


@check('dpi_in_exif after resizing', 'dpcm_in_exif after resizing')
@check('dpi_in_exif after removing details', 'dpcm_in_exif after removing details')
def still_300_dpi(result):
    with Image.open(result.file) as image:
        dpi = image.info.get('dpi')
        details = image.getexif()
    assert dpi and [round(value) for value in dpi] == [300, 300], f'{dpi} dpi'
    assert 'details' not in result.name or not details, 'details are still inside'


def page_in_mm(file):
    with pymupdf.open(file) as pdf:
        assert len(pdf) == 1, f'{len(pdf)} pages'
        page = pdf[0]
        pixels = page.get_pixmap(dpi=96, alpha=False)
        shown = Image.frombytes('RGB', (pixels.width, pixels.height), pixels.samples)
        return page.rect.width / 72 * 25.4, page.rect.height / 72 * 25.4, shown


@check('dpi_in_exif in a PDF', 'dpcm_in_exif in a PDF')
@check('size of an SVG in a PDF', 'size of a tall SVG in a PDF')
def page_as_large_as_the_picture(result):
    width, height, _ = page_in_mm(result.file)
    pixels, dots = {
        'size of an SVG in a PDF': ((300, 225), 96),
        'size of a tall SVG in a PDF': ((100, 4000), 96),
    }.get(result.name, ((WIDTH, HEIGHT), 300))
    for got, side in ((width, pixels[0]), (height, pixels[1])):
        wanted = side / dots * 25.4
        assert abs(got - wanted) < 0.3, f'{got:.1f} mm instead of {wanted:.1f}'


@check('page for a single pixel')
def large_enough_for_every_program(result):
    width, height, _ = page_in_mm(result.file)
    three_points = 3 / 72 * 25.4
    assert min(width, height) >= three_points, f'the page has {width:.2f} x {height:.2f} mm'


@check(*(f'half a file, {ending}' for ending in ('png', 'webp', 'gif', 'bmp', 'tif')))
@check('half a file, type unchanged', 'half a file without details')
@check('half a file, smaller', 'half a file, print size', 'damage in the middle')
def shows_what_is_left(result):
    ImageFile.LOAD_TRUNCATED_IMAGES = True  # some tools pass on the file as it is
    image = numbers(upright(result.file))
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    wanted = numbers(sample(PHOTO))
    assert image.shape == wanted.shape, f'{image.shape} instead of {wanted.shape}'
    # A BMP file starts with the lowest row.
    part = slice(-HEIGHT // 4, None) if result.name.endswith('bmp') else slice(0, HEIGHT // 4)
    difference = np.abs(image[part] - wanted[part]).mean()
    assert difference < 12, f'the part that was there is off by {difference:.1f} on average'


@check('half a JPG in a PDF')
def its_start_is_on_the_page(result):
    """The file has no end. Some PDF readers show nothing at all when it is copied into a PDF like that."""
    with pymupdf.open(result.file) as pdf:
        data = pdf.extract_image(pdf[0].get_images()[0][0])['image']
    assert data.endswith(b'\xff\xd9'), 'the picture in the PDF has no end either'
    top = (0, 0, 1600, 200)
    with Image.open(io.BytesIO(data)) as image:
        assert_near(image.convert('RGB').crop(top), sample('photo.jpg').crop(top), tolerance=4)


@check('JPG named jfif', 'good name')
def same_file_with_a_good_name(result):
    original = {'JPG named jfif': 'from_a_browser.jfif', 'good name': 'plain.jpg'}[result.name]
    wanted = original.replace('.jfif', '.jpg')
    assert result.file.name == wanted, f'the name is {result.file.name}'
    assert_same(upright(result.file), sample(original))


@check('turned, corner cut out')
def corner_that_the_user_saw(result):
    box = (0, 0, WIDTH // 4, HEIGHT // 4)
    assert_same(upright(result.file), sample(PHOTO).crop(box))


@check('turned, without details', 'turned, smaller file')
def looks_the_same(result):
    assert_same(upright(result.file), sample(PHOTO))


@check('turned, in a PDF')
def upright_in_the_pdf(result):
    width, height, shown = page_in_mm(result.file)
    assert width > height, 'the page is not turned'
    assert_near(shown.resize((WIDTH, HEIGHT)), sample(PHOTO), tolerance=6)


run_checks()
