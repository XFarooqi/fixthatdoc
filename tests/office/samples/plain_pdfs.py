"""plain_pdfs.py <samples folder>: PDFs without any structure, in which a number or a text is easily missed."""

import sys
from pathlib import Path

import pymupdf

FOLDER = Path(sys.argv[1]) / 'plain_pdfs'
FOLDER.mkdir(parents=True, exist_ok=True)


# ---- lines at the top and bottom of PDF pages that look alike but carry other numbers
def pages(name, *pages):
    """`pages`: for each page its top lines and its bottom line."""
    pdf = pymupdf.open()
    for number, (top, bottom) in enumerate(pages, 1):
        page = pdf.new_page(width=595, height=842)
        body = [f'Body line {number}.{row} with some ordinary words in it.' for row in range(1, 9)]
        for i, line in enumerate(top):
            page.insert_text((60, 45 + 16 * i), line, fontsize=11)
        for i, line in enumerate(body):
            page.insert_text((60, 140 + 18 * i), line, fontsize=11)
        page.insert_text((60, 790), bottom, fontsize=10)
    pdf.save(FOLDER / f'{name}.pdf')


pages(
    'invoices',
    (['Karachi Traders', 'Invoice No. 1001   Date 05/06/2026'], 'Carried forward Rs. 45,000.00'),
    (['Karachi Traders', 'Invoice No. 1002   Date 06/06/2026'], 'Carried forward Rs. 61,250.00'),
    (['Karachi Traders', 'Invoice No. 1003   Date 07/06/2026'], 'Carried forward Rs. 98,700.00'),
)
pages(
    'page_numbers',
    *((['Annual report 2026, Karachi Traders'], f'Page {n} of 4') for n in range(1, 5)),
)


# ---- tables without lines
def table(name, columns, rows, letter_spacing=0):
    """`columns`: the left edge of each column, or its right edge as a negative number."""
    pdf = pymupdf.open()
    page = pdf.new_page(width=595, height=842)
    for r, row in enumerate(rows):
        for x, text in zip(columns, row, strict=True):
            left = x if x > 0 else -x - pymupdf.get_text_length(text, fontsize=10)
            page.insert_text((left, 100 + 14 * r), text, fontsize=10)
    if letter_spacing:
        for xref in page.get_contents():
            stream = pdf.xref_stream(xref).replace(b'BT', b'BT %g Tc' % letter_spacing)
            pdf.update_stream(xref, stream)
    pdf.save(FOLDER / f'{name}.pdf')


table(
    'statement',
    (50, 130, -340, -430, -530),
    [
        ('Date', 'Particulars', 'Debit', 'Credit', 'Balance'),
        ('01-06-2026', 'Opening balance', '', '', '10,000.00'),
        ('02-06-2026', 'Cheque 000123', '2,500.00', '', '7,500.00'),
        ('03-06-2026', 'Cash deposit', '', '5,000.00', '12,500.00'),
        ('04-06-2026', 'Bank charges', '150.00', '', '12,350.00'),
        ('05-06-2026', 'Transfer', '1,000.00', '', '11,350.00'),
    ],
)
table(
    'salary',
    (60, -400),
    [
        ('Basic salary', '50,000.00'),
        ('House rent allowance', '20,000.00'),
        ('Deductions', ''),
        ('Income tax', '5,500.00'),
        ('Provident fund', '2,500.00'),
    ],
)
table(
    'tight',
    (60, 90),
    [
        ('A1', 'first clause'),
        ('A2', 'second clause'),
        ('A3000', 'payable in 30 days'),
        ('A4', 'last clause'),
    ],
)
table('wide_letters', (60,), [('INVOICE',), ('CNIC 35202',)], letter_spacing=2.2)


def narrow_cells():
    """Identity numbers in a ruled column that is too narrow for them, so that each takes two lines."""
    pdf = pymupdf.open()
    page = pdf.new_page(width=595, height=842)
    for r in range(4):
        top = 100 + 30 * r
        for left, right in ((60, 160), (160, 210)):
            page.draw_rect((left, top, right, top + 30))
        page.insert_text((64, top + 12), f'Employee {r + 1}', fontsize=10)
        page.insert_text((164, top + 12), '35202-', fontsize=10)
        page.insert_text((164, top + 24), f'123456{r}-1', fontsize=10)
    pdf.save(FOLDER / 'narrow.pdf')


narrow_cells()
