from hashlib import sha256
import json
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
import pymupdf

from scripts import menu_release, render_menu_pages


ROOT = Path(__file__).resolve().parents[1]


class MenuPagesTest(unittest.TestCase):
    def test_published_pages_match_release_manifests(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            for menu, (_, _, filename) in menu_release.MENUS.items():
                with self.subTest(menu=menu):
                    pdf = ROOT / 'files' / filename
                    release = json.loads((ROOT / 'menu-releases' / f'{menu}.json').read_text())
                    render_menu_pages.render_menu(pdf, output)
                    name = pdf.stem.removeprefix('menu-')
                    info = json.loads((output / f'{name}.json').read_text())
                    self.assertEqual(info['version'], release['pdf_sha256'][:12])
                    self.assertEqual(info['pages'], len(release['frames']))
                    for number in range(1, info['pages'] + 1):
                        with Image.open(output / f'{name}-{number}.jpg') as page:
                            self.assertEqual(page.format, 'JPEG')
                            if number == 1:
                                self.assertEqual(page.size, (info['width'], info['height']))
                            page.verify()

    def test_new_release_versions_reader_and_public_links_together(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'delivery').mkdir()
            for filename in ('index.html', 'delivery/index.html', 'nginx.conf'):
                copyfile(ROOT / filename, root / filename)

            releases = {}
            for menu in menu_release.MENUS:
                release = json.loads((ROOT / 'menu-releases' / f'{menu}.json').read_text())
                if menu == 'banquet':
                    release['frames'] = [
                        {'name': 'Обложка', 'id': '1:1', 'visible': True},
                        {'name': 'Страница – 1 (Фото)', 'id': '1:2', 'visible': True},
                    ]
                else:
                    dish = release['frames'][0]['dishes'][0]
                    dish['name'] = 'Новое блюдо'
                    dish['price'] = ' / '.join('12345 р.' for _ in menu_release.menu_portions(dish))
                with pymupdf.open() as document:
                    for index in range(len(release['frames'])):
                        document.new_page().insert_text((24, 48), f'{menu} {index}')
                    data = document.tobytes()
                release['pdf_sha256'] = sha256(data).hexdigest()
                releases[menu] = data, release

            menu_release.apply_release(root, releases)
            self.assertEqual(menu_release.verify_release(root), {'banquet': 2, 'takeaway': 1})
            takeaway = (root / 'delivery/index.html').read_text()
            self.assertIn('<h3>Новое блюдо</h3>', takeaway)
            self.assertIn('<data value="12345">12&nbsp;345&nbsp;₽</data>', takeaway)
            output = root / 'files/pages'
            for menu, html in [('banquet', 'index.html'), ('delivery', 'delivery/index.html')]:
                pdf = root / 'files' / f'menu-{menu}.pdf'
                render_menu_pages.render_menu(pdf, output)
                info = json.loads((output / f'{menu}.json').read_text())
                versioned = f"{pdf.name}?v={info['version']}"
                self.assertIn(versioned, (root / html).read_text())
                if menu == 'banquet':
                    self.assertEqual(info['pages'], 2)
                    self.assertIn(versioned, (root / 'nginx.conf').read_text())
