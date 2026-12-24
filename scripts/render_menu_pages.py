"""Render the published PDFs for the in-page reader without contacting Figma."""
from hashlib import sha256
import json
from pathlib import Path

from PIL import Image
import pymupdf


FILES = Path(__file__).resolve().parents[1] / 'files'
LONG_EDGE = 1600


def render_menu(pdf, output):
    name = pdf.stem.removeprefix('menu-')
    data = pdf.read_bytes()
    output.mkdir(parents=True, exist_ok=True)
    with pymupdf.open(stream=data) as document:
        if not document.page_count:
            raise ValueError(f'No pages in {pdf}')
        metadata = {'version': sha256(data).hexdigest()[:12], 'pages': document.page_count}
        for number, page in enumerate(document, 1):
            scale = LONG_EDGE / max(page.rect.width, page.rect.height)
            pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
            size = pixmap.width, pixmap.height
            if number == 1:
                metadata.update(width=pixmap.width, height=pixmap.height)
            with Image.frombytes('RGB', size, pixmap.samples) as image:
                image.save(output / f'{name}-{number}.jpg', quality=85, progressive=True)
    (output / f'{name}.json').write_text(json.dumps(metadata) + '\n', encoding='utf-8')


if __name__ == '__main__':
    for menu in ('banquet', 'delivery'):
        render_menu(FILES / f'menu-{menu}.pdf', FILES / 'pages')
