"""Keep discovery metadata, navigation and PDF links in sync with the deployed pages."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from urllib.parse import urlsplit
from xml.etree import ElementTree

from PIL import Image

from scripts import dish_thumbnails


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://xn----7sbblh9beecscegov.xn--p1ai'


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.tags = []
        self.html = (ROOT / path / 'index.html').read_text(encoding='utf-8')
        self.feed(self.html)
        self.close()
        self.schema = json.loads(self.html.split('type="application/ld+json">')[1].split('</script>')[0])
        self.ids = {attrs['id'] for _, attrs in self.tags if 'id' in attrs}

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def select(self, tag):
        return [attrs for name, attrs in self.tags if name == tag]


class PageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home, cls.pickup = Page(''), Page('delivery')
        cls.pages = {'/': cls.home, '/delivery/': cls.pickup}

    def test_canonical_and_social_metadata(self):
        sitemap = ElementTree.parse(ROOT / 'sitemap.xml')
        self.assertEqual({e.text for e in sitemap.findall('.//{*}loc')},
                         {ORIGIN + path for path in self.pages})
        self.assertIn('Sitemap: ' + ORIGIN + '/sitemap.xml', (ROOT / 'robots.txt').read_text())
        for path, page in self.pages.items():
            with self.subTest(path=path):
                canonical = [a['href'] for a in page.select('link') if a['rel'] == 'canonical']
                self.assertEqual(canonical, [ORIGIN + path])
                self.assertEqual(len(page.select('h1')), 1)
                data = {a.get('property', a.get('name')): a['content']
                        for a in page.select('meta') if 'content' in a}
                self.assertTrue(data['description'])
                self.assertEqual(data['og:url'], canonical[0])
                self.assertEqual(page.schema['url'], canonical[0])
                self.assertEqual(data['twitter:card'], 'summary_large_image')
                for key in ('title', 'description', 'image', 'image:alt'):
                    self.assertTrue(data['og:' + key])
                    self.assertEqual(data['og:' + key], data['twitter:' + key])
                with Image.open(ROOT / data['og:image'].removeprefix(ORIGIN + '/')) as photo:
                    self.assertEqual(photo.size, (int(data['og:image:width']), int(data['og:image:height'])))

    def test_restaurant_and_takeaway_schema(self):
        restaurant, menu = self.home.schema, self.pickup.schema
        self.assertIn('Restaurant', restaurant['@type'])
        self.assertIn('EventVenue', restaurant['@type'])
        self.assertEqual(menu['@type'], 'Menu')
        self.assertEqual(menu['publisher']['@id'], restaurant['@id'])
        self.assertIn(menu['url'], restaurant['hasMenu'])
        self.assertIn(ORIGIN + next(a['href'] for a in self.home.select('a') if 'data-reader' in a),
                      restaurant['hasMenu'])
        sections = [urlsplit(item['url']).fragment for item in menu['hasMenuSection']]
        self.assertEqual(sections, [a['id'] for a in self.pickup.select('section') if 'id' in a])
        phones = {a['href'][4:] for a in self.home.select('a') if a['href'].startswith('tel:')}
        self.assertEqual(phones, {re.sub(r'[ -]', '', tel) for tel in restaurant['telephone']})

    def test_responsive_images_keep_originals_and_release_markup(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            dish_thumbnails.build(ROOT, output)
            optimized = (output / 'index.html').read_text(encoding='utf-8')
            # Only srcset and sizes may differ from the Figma-synced source.
            stripped = re.sub(r' srcset="[^"]+" sizes="[^"]+"', '', optimized)
            self.assertEqual(stripped, self.pickup.html)
            rendered = Page(directory)
            for image in rendered.select('img'):
                src = image['src']
                if not src.startswith('/assets/menu/'):
                    continue
                with Image.open(ROOT / src.lstrip('/')) as original:
                    if original.width <= 380:
                        continue
                    small, full = image['srcset'].split(', ')
                    self.assertEqual(full, f'{src} {original.width}w')
                    with Image.open(output / small.split()[0].lstrip('/')) as thumbnail:
                        self.assertEqual(thumbnail.width, 380)
                        self.assertEqual(thumbnail.format, 'WEBP')
                        thumbnail.verify()

    def test_anchor_and_asset_targets(self):
        symbols = {element.get('id') for element in ElementTree.parse(ROOT / 'assets/icons.svg').iter()}
        for path, page in self.pages.items():
            self.assertEqual(len(page.ids), sum('id' in attrs for _, attrs in page.tags))
            for tag, attrs in page.tags:
                if tag == 'img':
                    self.assertTrue({'alt', 'width', 'height'} <= attrs.keys())
                for key in ('href', 'src', 'srcset'):
                    if key not in attrs:
                        continue
                    target = urlsplit(attrs[key])
                    if target.scheme or target.netloc:
                        continue
                    with self.subTest(path=path, target=attrs[key]):
                        if tag == 'use' and target.path:
                            self.assertIn(target.fragment, symbols)
                        if target.path:
                            self.assertTrue((ROOT / target.path.lstrip('/')).exists())
                        elif target.fragment:
                            self.assertIn(target.fragment, page.ids)
