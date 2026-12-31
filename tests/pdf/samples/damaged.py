"""
Files with faults, as they come from broken downloads, old programs and people with bad intentions. They are written by
hand, because no library would write them.
Usage: damaged.py <folder>
"""

import sys
import zlib
from pathlib import Path

FOLDER = Path(sys.argv[1])
FONT = '/Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>>>'


def stream(content, entries='', length=None):
    """An object with data. length: what the file claims, when that is not the truth."""
    data = content.encode('latin1') if isinstance(content, str) else content
    size = len(data) if length is None else length
    head = f'<<{entries}/Length {size}>>\nstream\n'
    return head.encode('latin1') + data + b'\nendstream'


def words(text):
    return f'BT /F1 20 Tf 72 700 Td ({text}) Tj ET'


def document(pages=4, catalog='', page=''):
    """The objects of a plain file, by number: 1 catalog, 2 list of pages, then 10, 20, … pages, 11, 21, … contents."""
    numbers = [number * 10 for number in range(1, pages + 1)]
    objects = {
        1: f'<</Type/Catalog/Pages 2 0 R{catalog}>>',
        2: page_list(numbers),
    }
    for place, number in enumerate(numbers, 1):
        objects[number] = (
            f'<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<<{FONT}>>'
            f'/Contents {number + 1} 0 R{page}>>'
        )
        objects[number + 1] = stream(words(f'page {place}'))
    return objects


def page_list(numbers, count=None):
    kids = ' '.join(f'{number} 0 R' for number in numbers)
    count = len(numbers) if count is None else count
    return f'<</Type/Pages/Kids[{kids}]/Count {count}>>'


def file_of(objects, trailer='', order=None, has_index=True):
    """The bytes of a file. order: numbers of the objects as they stand in it."""
    data = b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'
    places = {}
    for number in order or sorted(objects):
        body = objects[number]
        places[number] = len(data)
        body = body.encode('latin1') if isinstance(body, str) else body
        data += f'{number} 0 obj\n'.encode() + body + b'\nendobj\n'
    if not has_index:
        return data
    start = len(data)
    size = max(objects) + 1
    data += f'xref\n0 {size}\n0000000000 65535 f \n'.encode()
    for number in range(1, size):
        place = places.get(number)
        entry = '0000000000 65535 f ' if place is None else f'{place:010d} 00000 n '
        data += entry.encode() + b'\n'
    trailer = f'trailer\n<</Size {size}/Root 1 0 R{trailer}>>\nstartxref\n{start}\n%%EOF\n'
    return data + trailer.encode()


def write(name, data):
    (FOLDER / f'{name}.pdf').write_bytes(data)


def lists_of_pages():
    """Pages that are not there, a list that leads back into itself, and wrong numbers."""
    objects = document()
    del objects[30]
    write('lost-page', file_of(objects))

    objects = document()
    objects[2] = page_list([10, 3, 40], 4)
    objects[3] = '<</Type/Pages/Parent 2 0 R/Kids[20 0 R 2 0 R 30 0 R 3 0 R]/Count 2>>'
    write('endless-list', file_of(objects))

    objects = document()
    objects[2] = page_list([10, 20, 30, 40], 1)
    write('wrong-count', file_of(objects))

    objects = document()
    for number in (10, 30):
        objects[number] = objects[number].replace('/Type/Page', '')
    write('unnamed-pages', file_of(objects))

    objects = document(0)
    objects[2] = page_list([])
    write('no-pages', file_of(objects))


def cut_off():
    """Downloads that broke off: in the middle of a page, and with the list of pages in the lost part."""
    objects = document(8)
    data = file_of(objects)
    write('cut-off', data[: data.index(b'60 0 obj') + 20])
    pages_first = [number for number in sorted(objects) if number > 2] + [2, 1]
    data = file_of(objects, order=pages_first)
    write('cut-off-list', data[: data.index(b'60 0 obj')])


def small_faults():
    """Faults that other programs do not even mention."""
    objects = document()
    write('no-index', file_of(objects, has_index=False))
    objects[11] = stream(words('page 1'), length=5)
    objects[21] = stream(words('page 2'), length=5000)
    write('wrong-lengths', file_of(objects))

    nested = document()
    nested[50] = '[' * 3000 + ']' * 3000
    write('deep-nesting', file_of(nested))

    turned = document(page='/Rotate/Ninety')
    write('odd-rotation', file_of(turned))


def unreadable_parts():
    """A page whose drawing is broken off, one whose drawing is missing and one without its picture."""
    objects = document()
    packed = zlib.compress(words('page 1').encode() * 50)
    objects[11] = stream(b'\0' * 40 + packed[40:], '/Filter/FlateDecode')
    del objects[21]
    objects[30] = objects[30].replace('/Resources<<', '/Resources<</XObject<</Im 99 0 R>>')
    write('lost-parts', file_of(objects))


def locks():
    """Protected with a certificate, and a file that only has the word for it in a text."""
    identity = '/ID[<00112233445566778899AABBCCDDEEFF><00112233445566778899AABBCCDDEEFF>]'
    objects = document()
    objects[5] = (
        '<</Filter/Adobe.PubSec/SubFilter/adbe.pkcs7.s5/V 4/Length 128'
        '/CF<</DefaultCryptFilter<</CFM/AESV2/Recipients[<3082>]>>>>'
        '/StmF/DefaultCryptFilter/StrF/DefaultCryptFilter>>'
    )
    write('certificate', file_of(objects, f'/Encrypt 5 0 R{identity}'))

    objects = document()
    objects[11] = stream(words('page 1') + '\n% /Encrypt 5 0 R is only a comment here')
    write('word-for-lock', file_of(objects))


def endless_drawing():
    """A piece of drawing that draws itself."""
    itself = '/Type/XObject/Subtype/Form/BBox[0 0 595 842]/Resources<</XObject<</X 5 0 R>>>>'
    objects = document(2)
    objects[5] = stream('/X Do /X Do', itself)
    objects[10] = objects[10].replace('/Resources<<', '/Resources<</XObject<</X 5 0 R>>')
    objects[11] = stream('/X Do ' + words('page 1'))
    write('endless-drawing', file_of(objects))


lists_of_pages()
cut_off()
small_faults()
unreadable_parts()
locks()
endless_drawing()
