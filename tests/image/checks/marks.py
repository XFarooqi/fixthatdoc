"""Checks the results of cases/marks.mjs."""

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
    numbers,
    preview_in,
    run_checks,
    sample,
    upright,
)

WIDTH, HEIGHT = 800, 450  # of small.png
LEFT, TOP, RIGHT, BOTTOM = 200, 90, 600, 270  # the box in the cases


def changed(result, original='small.png', least=30):
    """Where the result differs from the original: an array of true and false."""
    return np.abs(numbers(upright(result.file)) - numbers(sample(original))).sum(-1) > least


def edges_of(places):
    """The box around all true values, as fractions: left, top, right, bottom."""
    rows, columns = np.where(places)
    height, width = places.shape
    return columns.min() / width, rows.min() / height, columns.max() / width, rows.max() / height


@check('two diagonal lines')
def red_across_the_photo(result):
    difference = numbers(upright(result.file)) - numbers(sample('photo.jpg'))
    marked = np.abs(difference).sum(-1) > 25
    red, green, _ = difference[marked].mean(0)
    assert marked.mean() > 0.02 and red > green + 10, f'{marked.mean():.3f} {red:.0f} {green:.0f}'
    left, top, right, bottom = edges_of(marked)
    assert left < 0.25 and right > 0.75 and top < 0.1 and bottom > 0.9


@check('repeated')
def marks_everywhere(result):
    marked = changed(result, least=10)
    for rows in np.array_split(marked, 3):
        for part in np.array_split(rows, 3, axis=1):
            assert part.mean() > 0.01, 'there is no mark in a part of the picture'


@check('in a corner')
def right_and_low(result):
    left, top, right, bottom = edges_of(changed(result))
    assert 0.6 < left and 0.9 < right <= 0.99 and 0.7 < top and 0.85 < bottom <= 0.99


@check('in the middle')
def same_distance_on_both_sides(result):
    left, top, right, bottom = edges_of(changed(result))
    assert abs(left + right - 1) < 0.03 and 0.4 < (top + bottom) / 2 < 0.6
    assert 0.5 < right - left <= 0.6, 'the text has not this width'


@check('where it was dragged')
def inside_of_its_box(result):
    left, top, right, bottom = edges_of(changed(result))
    assert left >= 0.095 and top >= 0.09 and right <= 0.41 and bottom <= 0.31


@check('logo in a corner')
def the_whole_logo(result):
    wanted = sample('small.png', 'RGBA')
    edge = round(HEIGHT * 0.03)
    logo = sample('logo.png', 'RGBA').resize((320, 160), Image.LANCZOS)
    wanted.alpha_composite(logo, (WIDTH - edge - 320, HEIGHT - edge - 160))
    assert_near(upright(result.file), wanted.convert('RGB'), 1)


@check('marked photo with a place')
def no_old_preview(result):
    assert_no_place(result.file)
    assert_dated(result.file)
    assert not preview_in(result.file), 'the preview has no mark'


@check('photo with 48 megapixels')
def still_all_pixels(result):
    with Image.open(result.file) as image:
        assert image.size == (8064, 6048)
        image.draft('RGB', (1008, 756))
        small = image.convert('RGB').resize((1008, 756))
    with Image.open(SAMPLES / 'megapixels48.jpg') as image:
        image.draft('RGB', (1008, 756))
        assert_near(small, image.convert('RGB').resize((1008, 756)), 6)


@check('marked GIF', 'caption on a GIF')
def still_moving(result):
    assert_moving(result.file, (240, 160))


@check('brighter')
def lighter_everywhere(result):
    difference = numbers(upright(result.file)) - numbers(sample('small.png'))
    assert difference.min() >= -1 and difference.mean() > 20, difference.mean()


@check('greyscale')
def no_colour(result):
    red, green, blue = np.moveaxis(numbers(upright(result.file)), -1, 0)
    assert (red == green).all() and (green == blue).all()


@check('shapes and text')
def every_shape_in_its_place(result):
    image = upright(result.file)
    original = sample('small.png')
    assert image.getpixel((160, 90)) == (255, 0, 0), 'the filled box'
    assert image.getpixel((400, 49)) == (0, 255, 0), 'the top of the circle'
    assert image.getpixel((400, 112)) == original.getpixel((400, 112)), 'inside of the circle'
    assert image.getpixel((200, 315)) == (255, 0, 255), 'the middle of the line'
    assert image.getpixel((90, 280)) == original.getpixel((90, 280)), 'the line goes upwards'
    assert image.getpixel((600, 270)) == (0, 0, 255), 'the middle of the arrow'
    colors = numbers(image.crop((80, 369, 720, 436)))
    yellow = (np.abs(colors - (255, 255, 0)).max(-1) < 10).mean()
    assert yellow > 0.05, 'the text'


@check('frame')
def frame_around_the_picture(result):
    image = upright(result.file)
    assert image.size == (WIDTH + 90, HEIGHT + 90)
    assert image.getpixel((3, 3)) == (0x12, 0x34, 0x56)
    assert_same(image.crop((45, 45, 45 + WIDTH, 45 + HEIGHT)), sample('small.png'))


@check('captions on the picture')
def one_above_and_one_below(result):
    marked = changed(result, 'photo.jpg', least=60)
    top, middle, bottom = [rows.mean() for rows in np.array_split(marked, 3)]
    assert top > 0.05 and bottom > 0.05 and middle < 0.01, (top, middle, bottom)


@check('caption above the picture')
def strip_with_text(result):
    image = upright(result.file)
    height = image.height - HEIGHT
    assert image.width == WIDTH and 100 < height < 300, image.size
    assert_same(image.crop((0, height, WIDTH, image.height)), sample('small.png'))
    strip = numbers(image.crop((0, 0, WIDTH, height)).convert('L'))
    lines = (strip < 100).any(axis=1).astype(int)
    assert (np.diff(lines) == 1).sum() >= 2, 'the text has only one line'
    assert strip[:4].min() == 255 and strip[-4:].min() == 255, 'the text touches the edge'


@check('covered')
def black_box(result):
    image = numbers(upright(result.file))
    wanted = numbers(sample('small.png')).copy()
    wanted[TOP:BOTTOM, LEFT:RIGHT] = 0
    assert (image == wanted).all(), 'something else changed too, or the box is not covered'


@check('large squares', 'blurred')
def only_the_box_lost_its_detail(result):
    image, original = numbers(upright(result.file)), numbers(sample('small.png'))
    outside = np.ones((HEIGHT, WIDTH), bool)
    outside[TOP:BOTTOM, LEFT:RIGHT] = False
    assert (image[outside] == original[outside]).all(), 'pixels outside of the box changed'
    detail = lambda pixels: np.abs(np.diff(pixels[TOP:BOTTOM, LEFT:RIGHT], axis=1)).mean()
    assert detail(image) < detail(original) / 3, 'the part can still be read'


@check('hidden preview')
def nothing_is_left(result):
    assert numbers(upright(result.file)).max() < 3
    assert_no_place(result.file)
    assert not preview_in(result.file), 'the preview shows what is hidden'


@check('only one of two files has a box')
def the_other_one_is_left_out(result):
    assert 'photo' in result.file.name, result.file.name


@check('portrait without its wall')
def only_the_person(result):
    alpha = numbers(upright(result.file, 'RGBA').getchannel('A')) / 255
    truth = numbers(sample('portrait_truth.png', 'L')) / 255
    error = np.abs(alpha - truth).mean()
    assert error < 0.02, f'the edge is off by {error:.3f}'


@check('portrait before white')
def white_wall(result):
    image = upright(result.file)
    assert min(image.getpixel((5, 5))) > 250
    assert_near(
        image.crop((300, 400, 600, 500)), sample('portrait.jpg').crop((300, 400, 600, 500)), 3
    )


run_checks()
