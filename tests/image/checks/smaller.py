"""Checks the results of cases/smaller.mjs."""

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
    assert_no_details,
    assert_no_place,
    assert_same,
    check,
    dpi_of,
    frames_of,
    numbers,
    pages_of,
    run_checks,
    sample,
    size_of,
    upright,
)


def assert_smaller(result, original):
    before, after = (SAMPLES / original).stat().st_size, result.file.stat().st_size
    assert after < before, f'{after} bytes, before {before}'


def assert_same_file(result, original):
    assert result.file.read_bytes() == (SAMPLES / original).read_bytes(), 'the file is another one'


# case: original, colours off at most, ending. How far they may be off depends on the detail of the sample photo.
BY_QUALITY = {
    'JPG by quality': ('photo.jpg', 4, '.jpg'),
    'place by quality': ('gps.jpg', 5, '.jpg'),
    'no details by quality': ('gps.jpg', 5, '.jpg'),
    'screenshot by quality': ('screen.png', 1, '.png'),
    'WebP by quality': ('small.webp', 8, '.webp'),
    'BMP by quality': ('small.bmp', 0, '.png'),
    'HEIC by quality': ('gps.heic', 7, '.jpg'),
    'AVIF by quality': ('small.avif', 8, '.jpg'),
    'JPG as a WebP': ('photo.jpg', 4, '.webp'),
    'photo as a PNG': ('small.png', 0, '.png'),
}


@check(*BY_QUALITY)
def smaller_and_alike(result):
    original, tolerance, ending = BY_QUALITY[result.name]
    assert result.file.suffix == ending, result.file.name
    if result.name != 'photo as a PNG':  # it may stay as it is
        assert_smaller(result, original)
    assert_near(upright(result.file), sample(original), tolerance)
    if original.startswith('gps'):
        assert_no_place(result.file)
    if result.name == 'place by quality':
        assert_dated(result.file)
    if 'no details' in result.name:
        assert_no_details(result.file)


@check('GIF by quality', 'GIF as a WebP', 'moving PNG as a WebP')
def smaller_and_moving(result):
    assert_moving(result.file, (240, 160))


@check('moving PNG stays')
def untouched(result):
    assert_same_file(result, 'moving.png')


@check('TIFF with more colours stays')
def untouched_tiff(result):
    assert_same_file(result, 'cmyk16.tif')


@check('smaller side')
def eight_hundred_wide(result):
    wanted = sample('photo.jpg').resize((800, 450), Image.LANCZOS)
    assert_near(upright(result.file), wanted, 5)


@check('pages of a TIFF as JPG')
def one_file_for_each_page(result):
    names = [file.name for file in result.files]
    assert names == ['pages-1.jpg', 'pages-2.jpg', 'pages-3.jpg'], names
    assert [size_of(file) for file in result.files] == [(800, 450), (450, 800), (800, 450)]


@check('broken file between two others')
def the_others(result):
    assert [file.suffix for file in result.files] == ['.webp', '.webp']


@check('JPG without loss', 'progressive JPG without loss', 'printing colours without loss')
def same_data_in_less_space(result):
    original = {'JPG': 'photo.jpg', 'pro': 'progressive.jpg', 'pri': 'cmyk.jpg'}[result.name[:3]]
    with Image.open(result.file) as image, Image.open(SAMPLES / original) as before:
        assert image.mode == before.mode, image.mode
        assert (numbers(image) == numbers(before)).all(), 'pixels changed'
    assert result.file.stat().st_size <= (SAMPLES / original).stat().st_size


@check('place without loss', 'no details without loss')
def turned_in_the_data(result):
    assert_near(upright(result.file), sample('gps.jpg'), 0.5)
    if 'place' in result.name:
        assert_no_place(result.file)
        assert_dated(result.file)
    else:
        assert_no_details(result.file)


@check('PNG without loss', '16-bit PNG without loss', 'PNG with a place', 'WebP with a place')
def every_pixel(result):
    original = {
        'PNG without loss': 'screen.png',
        '16-bit PNG without loss': 'grey16.png',
        'PNG with a place': 'gps.png',
        'WebP with a place': 'gps.webp',
    }[result.name]
    with Image.open(result.file) as image, Image.open(SAMPLES / original) as before:
        if '16' in result.name:
            assert image.mode == before.mode == 'I;16', image.mode
        else:
            image, before = image.convert('RGB'), before.convert('RGB')
        assert (np.asarray(image) == np.asarray(before)).all(), 'pixels changed'
    if 'place' in result.name:
        assert_no_place(result.file)


@check('HEIC with a place')
def same_picture_without_the_place(result):
    assert_no_place(result.file)
    assert_same(upright(result.file), sample('gps.heic'))


@check('TIFF pages without loss')
def every_page(result):
    for page, before in zip(pages_of(result.file), pages_of(SAMPLES / 'pages.tif'), strict=True):
        assert_same(page.convert('RGB'), before.convert('RGB'))


LIMITS = {
    'JPG to 150 KB': 150,
    'JPG to 10 KB': 10,
    'place to 30 KB': 30,
    'PNG to 100 KB': 100,
    'WebP to 30 KB': 30,
    'GIF to 3 KB': 3,
    'moving WebP to 3 KB': 3,
    'HEIC to 30 KB': 30,
    'three files to 60 KB': 60,
}


@check(*LIMITS)
def below_the_limit(result):
    for file in result.files:
        size = file.stat().st_size
        assert size <= LIMITS[result.name] * 1000, f'{file.name} has {size} bytes'
        width, height = size_of(file)
        assert min(width, height) >= 60, f'only {width} x {height} pixels are left'
    if 'place' in result.name or 'HEIC' in result.name:
        assert_no_place(result.file)
    if 'GIF' in result.name or 'moving' in result.name:
        assert len(frames_of(result.file)) == 6


@check('too small for all pixels')
def all_pixels_are_there(result):
    assert size_of(result.file) == (1600, 900)


@check('already small')
def the_same_file(result):
    assert_same_file(result, 'screen.png')


FORMS = {  # width, height, smallest and largest KB, dpi
    'photo for a visa': (350, 450, 0, 100, 300),
    '200 dpi': (200, 230, 0, 20, 200),
    'from 120 to 240 KB': (600, 600, 120, 240, 300),
    'with a border': (600, 600, 0, 200, 300),
    'chosen part': (300, 300, 0, 60, 300),
    'signature as a PNG': (300, 100, 0, 30, 300),
    'small logo filled up': (100, 100, 20, 50, 300),
    'form with a place': (400, 300, 0, 60, 300),
    'enlarged': (1200, 675, 0, 500, 300),
}


@check(*FORMS)
def what_the_form_wants(result):
    width, height, smallest, largest, dpi = FORMS[result.name]
    image = upright(result.file)
    assert image.size == (width, height), image.size
    size = result.file.stat().st_size
    assert smallest * 1024 <= size <= largest * 1000, f'{size} bytes'
    assert dpi_of(result.file) == dpi, f'{dpi_of(result.file)} dpi'
    assert_no_place(result.file)
    if result.name == 'chosen part':
        part = sample('photo.jpg').crop((0, 0, 450, 450)).resize((300, 300), Image.LANCZOS)
        assert_near(image, part, 4)
    if result.name == 'with a border':
        assert min(image.getpixel((5, 5))) > 250, 'there is no white border'


@check('too many pixels')
def the_wanted_pixels(result):
    assert size_of(result.file) == (2000, 2000)


run_checks()
