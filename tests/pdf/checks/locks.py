"""Judges the results of cases/locks.mjs. Usage: locks.py <samples> <results> [<words in the name of a case>]"""

import re
import subprocess
import sys
from pathlib import Path
from xml.dom import minidom

import pikepdf
import pymupdf

sys.path.insert(0, str(Path(__file__).parent))
from common import (
    SAMPLES,
    changed_pixels,
    check,
    equal,
    is_sound,
    run_checks,
    text_of,
    traces,
)

LOCKS = ['rc4-40', 'rc4-128', 'aes-128', 'aes-256']
TWELVE = SAMPLES / 'twelve.pdf'
EVERYTHING = {
    'print_highres': True,
    'print_lowres': True,
    'extract': True,
    'modify_annotation': True,
    'modify_other': True,
    'modify_form': True,
    'modify_assembly': True,
}


def is_open(path, sample):
    """Nobody is asked for a password, and all text is there."""
    with pikepdf.open(path) as pdf:
        assert not pdf.is_encrypted, 'the file is still protected'
    for program in ('poppler', 'mupdf'):
        equal(text_of(path, program), text_of(SAMPLES / sample, program), f'text in {program}')


def is_locked(path):
    for password in ('', 'wrong'):
        try:
            pikepdf.open(path, password=password).close()
        except pikepdf.PasswordError:
            continue
        raise AssertionError(f'the password "{password}" opens the file')
    read = subprocess.run(['pdfinfo', path], check=False, capture_output=True, timeout=60)
    assert read.returncode, 'Poppler opens the file without a password'


def is_protected(path, password, limits, sample='twelve.pdf'):
    """The file has the strongest lock that PDF knows, exactly these limits and all its text."""
    if password:
        is_locked(path)
    with pikepdf.open(path, password=password) as pdf:
        equal(pdf.check_pdf_syntax(), [], 'faults in the file')
        lock = pdf.encryption
        equal((lock.R, lock.bits, lock.stream_method.name), (6, 256, 'aesv3'), 'kind of the lock')
        equal({name: getattr(pdf.allow, name) for name in limits}, limits, 'limits')
    equal(text_of(path, 'poppler', password), text_of(SAMPLES / sample), 'text')


def is_owner(path, password):
    with pikepdf.open(path, password=password) as pdf:
        return pdf.owner_password_matched


# ---------- opening


def is_turned(path, sample):
    """The tool has done its work as well."""
    is_open(path, sample)
    before, after = (
        [page.rotation for page in pymupdf.open(file)] for file in (SAMPLES / sample, path)
    )
    equal(after, [(angle + 90) % 360 for angle in before], 'turned pages')


@check(
    *[f'a locked file is opened with its password ({lock})' for lock in LOCKS],
    'a file with limits is opened without a password',
)
def _(result):
    is_turned(result.file, 'twelve.pdf')


@check('a warning says that a signature will not count any more')
def _(result):
    is_turned(result.file, 'signed.pdf')


# ---------- protect


@check('files are locked with a password in any letters')
def _(result):
    for file, sample in zip(result.files, ('twelve.pdf', 'form.pdf'), strict=True):
        is_protected(file, 'päss ورڈ 1', EVERYTHING, sample)


@check('a file can be read but not copied, and hardly printed')
def _(result):
    is_protected(
        result.file,
        '',
        {
            'print_highres': False,
            'print_lowres': True,
            'extract': False,
            'modify_annotation': False,
            'modify_other': False,
            'modify_form': True,
            'modify_assembly': False,
        },
    )
    assert is_owner(result.file, 'boss'), 'the owner cannot lift the limits'


@check('limits without an owner password cannot be lifted with an empty one')
def _(result):
    no_print = {'print_highres': False, 'print_lowres': False, 'extract': False}
    is_protected(result.file, '', no_print)
    assert not is_owner(result.file, ''), 'an empty password lifts the limits'


@check('a password to open and limits work together')
def _(result):
    limits = {'print_highres': False, 'print_lowres': False, 'extract': True}
    is_protected(result.file, 'in', {**limits, 'modify_other': False, 'modify_form': False})
    assert is_owner(result.file, 'boss'), 'the owner cannot lift the limits'


@check('a locked file gets another password')
def _(result):
    is_protected(result.file, 'new', EVERYTHING)


# ---------- unlock


@check(*[f'a password is taken off ({lock})' for lock in LOCKS])
def _(result):
    is_open(result.file, 'twelve.pdf')
    equal(changed_pixels(TWELVE, result.file), {}, 'pixels that changed')


@check('limits are taken off, and a free file is left out')
def _(result):
    is_open(result.file, 'twelve.pdf')


# ---------- details


@check('details are changed in both places where a file has them')
def _(result):
    with pikepdf.open(result.file) as pdf:
        equal(str(pdf.docinfo['/Title']), 'Neuer Titel عنوان', 'title')
        equal(str(pdf.docinfo['/Keywords']), 'a & b <c>', 'keywords')
        equal(str(pdf.docinfo.get('/Author', '')), '', 'author')
        packet = pdf.Root.Metadata.read_bytes().decode()
    minidom.parseString(re.sub(r'<\?xpacket.*?\?>', '', packet))
    assert 'Neuer Titel عنوان' in packet, packet
    equal(traces(result.file, ['Somebody', 'With extras']), [], 'old details')


@check('all details are removed, and the attached file is named')
def _(result):
    with pikepdf.open(result.file) as pdf:
        equal(dict(pdf.docinfo.items()), {}, 'details')
        assert '/Metadata' not in pdf.Root
        equal(list(pdf.attachments), ['data.txt'], 'attached files')
    equal(traces(result.file, ['Somebody', 'With extras', '20240102030405']), [], 'old details')


@check('a file without details gets a title')
def _(result):
    equal(pymupdf.open(result.file).metadata['title'], 'First title', 'title')
    equal(changed_pixels(SAMPLES / 'colour.pdf', result.file), {}, 'pixels that changed')


# ---------- repair


@check('a file that begins too late is repaired', 'a file whose index is elsewhere is repaired')
def _(result):
    is_open(result.file, 'annex.pdf')
    assert result.file.read_bytes().startswith(b'%PDF-'), 'something stands before the file'


@check('a file without its index is repaired')
def _(result):
    is_sound(result.file)
    equal(text_of(result.file), ['page 1', 'page 2', 'page 3', 'page 4'], 'pages')


@check(
    'a file without damage is only written anew',
    'a file with limits loses them in a repair, and a note says so',
    'a locked file can be repaired',
)
def _(result):
    is_open(result.file, 'twelve.pdf')
    equal(changed_pixels(TWELVE, result.file), {}, 'pixels that changed')


run_checks()
