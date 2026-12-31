"""
Urdu and English in one file, written by a real office program, because the way it stores the letters differs from
what a person would write by hand: single letter shapes, right to left, sometimes with a second text (ActualText).
Usage: urdu.py <folder>      needs soffice and the font Noto Naskh Arabic
"""

import subprocess
import sys
import tempfile
from pathlib import Path

LINES = [
    ('rtl', 'نام: محمد احمد خان ولد عبدالرحمٰن'),
    ('rtl', 'شناختی کارڈ نمبر 42101-1234567-1 کراچی'),
    ('rtl', 'پاکستان زندہ باد۔ اکاؤنٹ 9988776655 حبیب بینک'),
    ('ltr', 'Office file affidavit of Sana Malik, account 9988776655, first floor'),
    ('ltr', 'Mixed line محمد احمد خان here 0300-1234567 end'),
]
PAGE = """<!doctype html><html lang="ur"><meta charset="utf-8">
<style>body {{ font: 18px "Noto Naskh Arabic" }} p {{ margin: 14px 0 }}</style>{}</html>"""

folder = Path(sys.argv[1]).resolve()
paragraphs = ''.join(f'<p dir="{direction}">{words}</p>' for direction, words in LINES)
with tempfile.TemporaryDirectory() as temporary:
    source = Path(temporary) / 'urdu.html'
    source.write_text(PAGE.format(paragraphs), encoding='utf-8')
    command = ['soffice', f'-env:UserInstallation=file://{temporary}/profile', '--headless']
    command += ['--convert-to', 'pdf:writer_web_pdf_Export', '--outdir', str(folder), str(source)]
    subprocess.run(command, check=True, capture_output=True, timeout=120)
fonts = subprocess.run(
    ['pdffonts', folder / 'urdu.pdf'], check=True, capture_output=True, text=True
)
if 'NotoNaskhArabic' not in fonts.stdout:
    sys.exit('The font Noto Naskh Arabic is missing (package fonts-noto-core).\n' + fonts.stdout)
