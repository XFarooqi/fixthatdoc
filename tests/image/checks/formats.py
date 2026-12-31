"""Checks the results of cases/formats.mjs."""

import re
import sys
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    assert_dated,
    assert_moving,
    assert_near,
    assert_no_details,
    assert_no_place,
    assert_same,
    check,
    dpi_of,
    frames_of,
    numbers,
    on_white,
    pages_of,
    run_checks,
    sample,
    upright,
)

FORMATS = {'jpeg': 'JPEG', 'png': 'PNG', 'webp': 'WEBP', 'gif': 'GIF', 'bmp': 'BMP', 'tiff': 'TIFF'}
LANCZOS = Image.LANCZOS


def assert_format(file, kind):
    with Image.open(file) as image:
        assert image.format == FORMATS[kind], image.format


@check(*(f'{kind} to {to}' for kind in ('heic', 'webp', 'avif', 'gif') for to in ('jpeg', 'png')))
@check(*(f'{kind} to {to}' for kind in ('bmp', 'tif') for to in ('jpeg', 'png')), 'png to jpeg')
def the_same_picture(result):
    kind, to = result.name.split(' to ')
    assert_format(result.file, to)
    # Programs differ a little in how they make red, green and blue from the colours in these files.
    tolerance = {'heic': 2, 'avif': 2, 'webp': 2, 'gif': 1}.get(kind, 0) + (
        3 if to == 'jpeg' else 0
    )
    assert_near(upright(result.file), sample('small.' + kind), tolerance)


@check('ico to jpeg', 'ico to png')
def the_largest_icon(result):
    assert_near(upright(result.file), sample('small.png').resize((256, 256)), 4)


@check('svg to jpeg', 'svg to png', 'wide drawing')
def the_drawing(result):
    image = upright(result.file)
    width = 3000 if 'wide' in result.name else 400
    assert image.size == (width, width // 2), image.size
    red = numbers(image)[width // 4, width // 4]
    assert np.abs(red - (0xE1, 0x1D, 0x48)).max() < 6, red


@check('16-bit png to jpeg')
def eight_bit_of_each(result):
    with Image.open(SAMPLES / 'grey16.png') as image:
        wanted = numbers(image) / 257
    assert np.abs(numbers(upright(result.file, 'L')) - wanted).max() < 3


@check('printing colours to png')
def plain_formula(result):
    """Without a colour profile, browsers and this app take the printing colours literally."""
    with Image.open(SAMPLES / 'cmyk.jpg') as image:
        *inks, black = [numbers(ink) / 255 for ink in image.split()]
    wanted = np.dstack([(1 - ink) * (1 - black) * 255 for ink in inks])
    difference = np.abs(numbers(upright(result.file)) - wanted).mean()
    assert difference < 2, f'colours are off by {difference:.1f}'


@check(*('photo to ' + kind for kind in ('webp', 'gif', 'bmp', 'tiff')))
def photo_in_another_format(result):
    kind = result.name.split()[-1]
    assert_format(result.file, kind)
    assert_near(upright(result.file), sample('photo.jpg'), {'webp': 4, 'gif': 12}.get(kind, 0.5))


@check(*('logo to ' + kind for kind in ('webp', 'gif', 'bmp', 'tiff')))
def logo_in_another_format(result):
    kind = result.name.split()[-1]
    image = upright(result.file, 'RGBA')
    assert_format(result.file, kind)
    if kind != 'bmp':
        assert image.getpixel((1, 1))[3] == 0, 'the transparent part is gone'
    if kind != 'gif':
        assert_near(on_white(image), on_white(sample('logo.png', 'RGBA')), 1.5)


@check('photo to ico', 'logo to ico')
def icons_of_all_sizes(result):
    with Image.open(result.file) as image:
        sizes = image.info['sizes']
    assert {(16, 16), (32, 32), (48, 48), (256, 256)} <= set(sizes), sizes


@check('webp without loss')
def every_pixel(result):
    assert_same(upright(result.file), sample('small.png'))


@check('logo on yellow')
def yellow_corner(result):
    corner = numbers(upright(result.file))[2, 2]
    assert np.abs(corner - (255, 255, 0)).max() < 6, corner


@check('already a JPG')
def the_same_file(result):
    assert result.file.read_bytes() == (SAMPLES / 'photo.jpg').read_bytes()


@check('moving gif to webp', 'moving webp to gif')
def still_moving_on_nothing(result):
    assert_moving(result.file, (240, 160))
    assert frames_of(result.file)[2][0].getpixel((2, 150))[3] == 0, 'the background is not clear'


@check('moving gif to png')
def first_frame(result):
    assert_same(upright(result.file), frames_of(SAMPLES / 'ball.gif')[0][0].convert('RGB'))


@check('every page of a TIFF')
def three_files(result):
    for file, page in zip(result.files, pages_of(SAMPLES / 'pages.tif'), strict=True):
        assert_near(upright(file), page.convert('RGB'), 3)


@check('one TIFF of three pictures')
def three_pages(result):
    sizes = [page.size for page in pages_of(result.file)]
    assert sizes == [(1600, 900), (800, 450), (800, 600)], sizes
    assert_no_place(result.file)


@check('one TIFF without the broken file')
def the_others_in_their_order(result):
    sizes = [page.size for page in pages_of(result.file)]
    assert sizes == [(800, 450), (1600, 900)], sizes


@check('place to png', 'place to jpeg')
def no_place_but_the_picture(result):
    assert_no_place(result.file)
    assert_near(upright(result.file), sample('gps.jpg'), 5)
    if 'jpeg' in result.name:
        assert_dated(result.file)


STAYS = {'JPG': 'gps.jpg', 'WebP': 'gps.webp', 'TIFF': 'gps.tif'}


@check(*(f'place in a {kind} that stays' for kind in STAYS))
def same_pixels_without_the_place(result):
    assert_no_place(result.file)
    assert_same(upright(result.file), sample(STAYS[result.name.split()[3]]))


@check('four pictures')
def half_a_second_each(result):
    assert_moving(result.file, (600, 338), [500] * 4)
    with Image.open(result.file) as image:
        assert image.info.get('loop') == 0, 'it does not repeat'
    third = frames_of(result.file)[2][0].convert('RGB')
    assert_near(third, sample('small.png').resize((600, 338), LANCZOS), 12)


@check('four pictures as a WebP')
def quarter_of_a_second_each(result):
    assert_moving(result.file, (400, 225), [250] * 4)
    with Image.open(result.file) as image:
        assert image.info.get('loop') == 1, 'it should play once'


@check('forwards and back')
def second_picture_twice(result):
    assert_moving(result.file, (200, 113), [500] * 4)
    with Image.open(result.file) as image:
        assert 'loop' not in image.info, 'it should play once'
    frames = [frame.convert('RGB') for frame, _ in frames_of(result.file)]
    assert_near(frames[1], frames[3], 1)


@check('faster GIF', 'GIF keeps its times', 'pages of a TIFF')
def other_times(result):
    size, times = {
        'faster GIF': ((240, 160), [40] * 6),
        'GIF keeps its times': ((240, 160), [80, 120, 200, 80, 80, 300]),
        'pages of a TIFF': ((300, 169), [500] * 3),
    }[result.name]
    assert_moving(result.file, size, times)


@check(
    'frames of a GIF', 'frames of a PNG', 'every second frame', 'two chosen frames', 'frames as JPG'
)
def the_right_frames(result):
    original, chosen, tolerance = {
        'frames of a GIF': ('ball.gif', range(6), 0),
        'frames of a PNG': ('moving.png', range(6), 0),
        'every second frame': ('clear.gif', range(0, 6, 2), 0),
        'two chosen frames': ('moving.webp', [1, 4], 0),
        'frames as JPG': ('clear.gif', range(6), 2),
    }[result.name]
    frames = frames_of(SAMPLES / original)
    for file, number in zip(result.files, chosen, strict=True):
        assert file.stem.endswith(f'-{number + 1}'), file.name
        assert_near(on_white(upright(file, 'RGBA')), on_white(frames[number][0]), tolerance)


@check(*('details of a ' + kind for kind in ('jpg', 'png', 'webp', 'heic', 'tif')))
def nothing_but_the_picture(result):
    kind = result.name.split()[-1]
    assert_no_details(result.file)
    assert_same(upright(result.file), sample('gps.' + kind))
    if kind == 'png':
        assert dpi_of(result.file) == 200, 'the print resolution is gone'


@check('drawing with details')
def only_the_drawing(result):
    text = result.file.read_text(encoding='utf-8')
    found = re.search('Person|Testville|metadata|sodipodi:doc|inkscape:label|namedview', text)
    assert not found, f'"{found[0]}" is still inside'
    shown = []
    for file in (result.file, SAMPLES / 'edited.svg'):
        with pymupdf.open(file) as drawing:
            pixels = drawing[0].get_pixmap()
        shown.append(Image.frombytes('RGB', (pixels.width, pixels.height), pixels.samples))
    assert_same(*shown)


UNTOUCHED = ['profile.jpg', 'ball.gif', 'moving.webp', 'moving.png', 'pages.tif', 'grey16.png']


@check(*('nothing lost in ' + file for file in UNTOUCHED))
def every_frame_and_the_profile(result):
    original = SAMPLES / result.name.split()[-1]
    with Image.open(result.file) as image, Image.open(original) as before:
        assert image.info.get('icc_profile') == before.info.get('icc_profile'), (
            'the profile is gone'
        )
        assert image.mode == before.mode, image.mode
    for page, wanted in zip(pages_of(result.file), pages_of(original), strict=True):
        assert (np.asarray(page) == np.asarray(wanted)).all(), 'pixels changed'


@check('broken file among photos')
def the_other_two(result):
    names = [file.name for file in result.files]
    assert names == ['gps-clean.jpg', 'gps-clean.png'], names


run_checks()
