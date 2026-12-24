"""Build responsive photos without changing the markup edited by the Figma exporter."""
from hashlib import sha256
from pathlib import Path
import re

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
PHOTO = re.compile(r'<img src="(/assets/menu/[\w-]+\.webp)"[^>]*>')
# Lazy photos use their laid-out width. The first card has two eager grill photos.
GRILL_SIZE = '(max-width: 540px) 45vw, (max-width: 970px) 22vw, min(14vw, 194px)'


def build(root, output):
    thumbs = output / 'assets/thumbs'
    thumbs.mkdir(parents=True, exist_ok=True)

    def responsive(match):
        tag, url = match[0], match[1]
        source = root / url.lstrip('/')
        with Image.open(source) as image:
            original = image.width
            if original <= 380:
                return tag
            image.thumbnail((380, image.height), Image.Resampling.LANCZOS)
            version = sha256(source.read_bytes()).hexdigest()[:12]
            name = f'{source.stem}-{version}.webp'
            image.save(thumbs / name, quality=80)
            sizes = 'auto, 45vw' if 'loading="lazy"' in tag else GRILL_SIZE
            candidates = f'/assets/thumbs/{name} {image.width}w, {url} {original}w'
            return tag[:-1] + f' srcset="{candidates}" sizes="{sizes}">'

    html = (root / 'delivery/index.html').read_text(encoding='utf-8')
    (output / 'index.html').write_text(PHOTO.sub(responsive, html), encoding='utf-8')


if __name__ == '__main__':
    build(ROOT, ROOT / 'output')
