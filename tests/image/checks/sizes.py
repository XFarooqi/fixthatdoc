"""Checks the results of cases/sizes.mjs."""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    assert_dated,
    assert_moving,
    assert_near,
    assert_no_place,
    assert_same,
    check,
    dpi_of,
    frames_of,
    numbers,
    pages_of,
    preview_in,
    run_checks,
    sample,
    size_of,
    upright,
)

LANCZOS = Image.LANCZOS
T = Image.Transpose


def resized(name, width, height, mode='RGB'):
    return sample(name, mode).resize((width, height), LANCZOS)


def assert_part(got, whole, left, top, reach=8):
    """A part of a JPG that was cut without loss may start up to 8 pixels away, where a block of it starts."""
    width, height = got.size
    inside = (slice(8, -8, 3), slice(8, -8, 3))
    wanted = numbers(whole)
    pixels = numbers(got)[inside]
    best = 255
    for y in range(max(0, top - reach), min(whole.height - height, top + reach) + 1):
        for x in range(max(0, left - reach), min(whole.width - width, left + reach) + 1):
            part = wanted[y : y + height, x : x + width][inside]
            best = min(best, np.abs(part - pixels).mean())
    assert best < 1.5, f'it is not this part of the original: {best:.1f}'


@check('to a width')
def smaller_photo(result):
    assert_near(upright(result.file), resized('photo.jpg', 800, 450), 3)


@check('photo with a place')
def smaller_photo_without_the_place(result):
    assert_no_place(result.file)
    assert_dated(result.file)
    assert_near(upright(result.file), resized('gps.jpg', 400, 300), 3)


@check('photo with a date')
def the_date_stays(result):
    assert_dated(result.file)


@check('cut to a square')
def middle_of_the_photo(result):
    middle = sample('photo.jpg').crop((350, 0, 1250, 900)).resize((600, 600), LANCZOS)
    assert_near(upright(result.file), middle, 3)


@check('square with a border')
def green_border(result):
    image = upright(result.file)
    assert image.size == (600, 600)
    assert image.getpixel((5, 5)) == image.getpixel((594, 594)) == (0, 255, 0)
    photo = resized('photo.jpg', 600, 338)
    assert_near(image.crop((0, 135, 600, 465)), photo.crop((0, 4, 600, 334)), 6)


@check('inside of a square')
def same_shape(result):
    assert size_of(result.file) == (600, 338)


@check('half of a logo')
def soft_edges_stay(result):
    alpha = upright(result.file, 'RGBA').getchannel('A')
    assert_near(alpha, resized('logo.png', 300, 150, 'RGBA').getchannel('A'), 1.5)


@check('print resolution of a JPG', 'print resolution of a PNG')
def only_the_resolution_changed(result):
    assert dpi_of(result.file) == 300, f'{dpi_of(result.file)} dpi'
    original = 'gps.jpg' if 'JPG' in result.name else 'small.png'
    assert_same(upright(result.file), sample(original))
    assert_no_place(result.file)


@check('larger GIF')
def larger_and_moving(result):
    assert_moving(result.file, (480, 320))


@check('smaller moving WebP')
def smaller_and_moving(result):
    assert_moving(result.file, (120, 80))
    corner = frames_of(result.file)[3][0].getpixel((2, 78))
    assert corner[3] == 0, 'the transparent part is gone'


@check('all pages of a TIFF')
def three_pages(result):
    sizes = [page.size for page in pages_of(result.file)]
    assert sizes == [(400, 225), (225, 400), (400, 225)], sizes


@check('HEIC becomes a JPG')
def jpg_of_the_heic(result):
    assert result.file.suffix == '.jpg'
    assert_near(upright(result.file), resized('small.heic', 400, 225), 4)


@check('SVG becomes a PNG')
def drawn_at_this_size(result):
    image = upright(result.file)
    assert image.size == (1600, 800)
    assert image.getpixel((400, 400)) == (0xE1, 0x1D, 0x48)


@check('one of three files is broken', 'another part of each file')
def the_right_two(result):
    names = [file.name for file in result.files]
    assert len(names) == 2 and not any('broken' in name for name in names), names
    if 'part' in result.name:
        first, second = [upright(file) for file in result.files]
        assert_same(first, sample('small.png').crop((200, 90, 600, 270)))
        assert_same(second, sample('small.bmp').crop((0, 0, 400, 225)))


@check('half of a photo')
def what_is_left(result):
    top = (0, 0, 300, 40)
    assert_near(upright(result.file).crop(top), resized('photo.jpg', 300, 169).crop(top), 4)


@check('twice as large')
def nothing_new_but_pixels(result):
    image = upright(result.file)
    assert image.size == (1600, 900)
    assert_near(image.resize((800, 450), LANCZOS), sample('small.png'), 5)


@check('hard pixels')
def every_pixel_three_times(result):
    wanted = sample('logo.png', 'RGBA').resize((1800, 900), Image.NEAREST)
    assert_same(upright(result.file, 'RGBA'), wanted)


@check('without loss')
def part_of_the_photo(result):
    image = upright(result.file)
    assert image.size == (800, 360), image.size
    assert_part(image, sample('photo.jpg'), 400, 180)


@check('without loss from a turned photo')
def part_of_the_turned_photo(result):
    assert_no_place(result.file)
    assert_dated(result.file)
    assert not preview_in(result.file), 'the preview shows what was cut away'
    assert_part(upright(result.file), sample('gps.jpg'), 200, 120)


@check('to the pixel')
def exact_part(result):
    assert_near(upright(result.file), sample('odd.jpg').crop((121, 163, 521, 484)), 3)


@check('square from the middle')
def middle_square(result):
    image = upright(result.file)
    assert image.width == image.height >= 885, image.size
    assert_part(image, sample('photo.jpg'), 350, 0, reach=16)


@check('part of a GIF')
def part_of_every_frame(result):
    assert_moving(result.file, (120, 64))
    originals = frames_of(SAMPLES / 'ball.gif')
    for (got, _), (whole, _) in zip(frames_of(result.file), originals, strict=True):
        assert_same(got.convert('RGB'), whole.convert('RGB').crop((60, 32, 180, 96)))


@check('part of all pages')
def part_of_every_page(result):
    pages = pages_of(result.file)
    assert [page.size for page in pages] == [(400, 180), (225, 320), (400, 180)]
    assert_same(pages[0].convert('RGB'), sample('small.png').crop((200, 90, 600, 270)))


@check('printing colours stay')
def still_cmyk(result):
    with Image.open(result.file) as image:
        assert image.mode == 'CMYK', image.mode


TURNS = {
    'right': [T.ROTATE_270],
    'half': [T.ROTATE_180],
    'left': [T.ROTATE_90],
    'mirrored': [T.FLIP_LEFT_RIGHT],
    'right and mirrored': [T.ROTATE_270, T.FLIP_LEFT_RIGHT],
}


@check(*('photo ' + name for name in TURNS), *('turned photo ' + name for name in TURNS))
def turned_without_loss(result):
    original, turn = result.name.split('photo ')
    wanted = sample('gps.jpg' if original else 'photo.jpg')
    for step in TURNS[turn]:
        wanted = wanted.transpose(step)
    image = upright(result.file)
    missing = (wanted.width - image.width, wanted.height - image.height)
    assert all(0 <= edge < 16 for edge in missing), missing
    assert_part(image, wanted, 0, 0, reach=16)
    if original:
        assert_no_place(result.file)
        assert_dated(result.file)


@check('edge that does not fit')
def a_few_pixels_less(result):
    width, height = size_of(result.file)
    assert 803 - 16 < width <= 803 and 1201 - 16 < height <= 1201, (width, height)


@check('every pixel stays')
def saved_again(result):
    assert_near(upright(result.file), sample('odd.jpg').transpose(T.ROTATE_270), 2)


@check('logo turned')
def the_same_pixels(result):
    wanted = sample('logo.png', 'RGBA').transpose(T.ROTATE_270)
    assert_same(upright(result.file, 'RGBA'), wanted)


@check('straightened')
def turned_by_seven_degrees(result):
    image = upright(result.file)
    wanted = sample('photo.jpg').rotate(-7, Image.BICUBIC, expand=True)
    left, top = (wanted.width - image.width) // 2, (wanted.height - image.height) // 2
    box = (left, top, left + image.width, top + image.height)
    assert_near(image, wanted.crop(box), 6)


@check('straightened with corners')
def pink_corners(result):
    red, green, blue = upright(result.file).getpixel((3, 3))
    assert red > 235 and green < 20 and blue > 235, (red, green, blue)


@check('GIF turned')
def turned_and_moving(result):
    assert_moving(result.file, (160, 240))


@check(*('collage, ' + layout for layout in ('grid', 'rows', 'column', 'row')))
def every_picture_is_there(result):
    image = upright(result.file)
    assert image.width == 1500, image.size
    assert dpi_of(result.file) == 300
    margin = round(1500 * 0.015)
    assert image.getpixel((margin // 2, margin // 2)) == (255, 255, 255)
    if 'column' in result.name:
        width = 1500 - 2 * margin
        first = sample('photo.jpg').resize((width, round(width * 900 / 1600)), LANCZOS)
        got = image.crop((margin, margin, margin + width, margin + first.height))
        assert_near(got, first, 3)


run_checks()
