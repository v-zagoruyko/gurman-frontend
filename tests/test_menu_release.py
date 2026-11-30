import base64
from hashlib import sha256
import unittest
from unittest.mock import Mock

from scripts import menu_release


class MenuReleaseTest(unittest.TestCase):
    def test_banquet_photo_compression_preserves_page_and_mask_references(self):
        from io import BytesIO

        from PIL import Image, ImageCms
        import pymupdf

        icc_profile = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes()
        image = BytesIO()
        Image.effect_noise((512, 512), 50).convert('RGB').save(
            image, 'JPEG', quality=95, icc_profile=icc_profile,
        )
        mask = BytesIO()
        Image.linear_gradient('L').resize((512, 512)).save(mask, 'PNG')

        with pymupdf.open() as source:
            page = source.new_page()
            photo_xref = page.insert_image(
                pymupdf.Rect(0, 0, 100, 100), stream=image.getvalue(), mask=mask.getvalue(),
            )
            mask_xref = page.get_images()[0][1]
            source.xref_set_key(mask_xref, 'ColorSpace', '/DeviceGray')
            page.insert_text((48, 160), 'Banquet menu')
            original = source.tobytes()

        compressed = menu_release.compress_banquet_photos(original)
        self.assertLess(len(compressed), len(original))
        with pymupdf.open(stream=original) as before, pymupdf.open(stream=compressed) as after:
            self.assertEqual(after[0].read_contents(), before[0].read_contents())
            self.assertEqual(after[0].get_fonts(), before[0].get_fonts())
            self.assertEqual(after[0].get_text(), before[0].get_text())
            old_photo, old_mask, *_ = before[0].get_images()[0]
            new_photo, new_mask, width, height, *_ = after[0].get_images()[0]
            self.assertEqual((old_photo, old_mask), (new_photo, new_mask))
            self.assertEqual(new_photo, photo_xref)
            self.assertEqual((width, height), (243, 243))
            self.assertEqual(len(after.xref_stream(new_mask)), width * height)
            with Image.open(BytesIO(after.xref_stream_raw(new_photo))) as jpeg:
                self.assertEqual(jpeg.info['icc_profile'], icc_profile)
            self.assertEqual(after.xref_get_key(new_photo, 'ColorSpace'),
                             before.xref_get_key(old_photo, 'ColorSpace'))
            self.assertEqual(menu_release.compress_banquet_photos(compressed), compressed)

    def test_banquet_photo_compression_respects_largest_duplicate_placement(self):
        from io import BytesIO

        from PIL import Image
        import pymupdf

        image = BytesIO()
        Image.effect_noise((512, 512), 50).convert('RGB').save(image, 'JPEG', quality=95)
        with pymupdf.open() as document:
            first = document.new_page()
            xref = first.insert_image(pymupdf.Rect(0, 0, 100, 100), stream=image.getvalue())
            duplicate = document.get_new_xref()
            document.update_object(duplicate, '<<>>')
            document.xref_copy(xref, duplicate)
            second = document.new_page()
            second.insert_image(pymupdf.Rect(0, 0, 300, 300), xref=xref)
            second.insert_image(pymupdf.Rect(0, 310, 100, 410), xref=duplicate)
            original = document.tobytes()

        self.assertEqual(menu_release.compress_banquet_photos(original), original)

    def test_versioned_urls_update_plain_and_share_links(self):
        value = 'href="/files/menu-banquet.pdf?v=abc123" url=%2Ffiles%2Fmenu-banquet.pdf%3Fv%3Dabc123'
        digest = sha256(b'PDF').hexdigest()[:12]
        expected = (
            f'href="/files/menu-banquet.pdf?v={digest}" '
            f'url=%2Ffiles%2Fmenu-banquet.pdf%3Fv%3D{digest}'
        )
        self.assertEqual(menu_release.version_links(value, 'menu-banquet.pdf', digest), expected)
        self.assertEqual(menu_release.version_links(expected, 'menu-banquet.pdf', digest), expected)

    def test_takeaway_sync_preserves_photo_and_updates_both_portions(self):
        source = (
            '<article data-dish="skewer"><h3>Old</h3>'
            '<img src="/assets/menu/first.webp"><img src="/assets/menu/second.webp">'
            '<figure data-portion="200"><dt>200 г</dt><dd><data value="1">1</data></dd></figure>'
            '<figure data-portion="1000"><dt>1 кг</dt><dd><data value="2">2</data></dd></figure>'
            '</article>'
        )
        dishes = [{
            'id': '10:11', 'name': 'Новое & свежое', 'weight': '200 г / 1 кг',
            'price': '690 р. / 2 500 р.', 'description': 'Лук < зелень',
        }]
        result = menu_release.sync_takeaway(source, dishes, {'10:11': 'skewer'})
        self.assertIn('<h3>Новое &amp; свежое</h3>', result)
        self.assertIn('<data value="690">690&nbsp;₽</data>', result)
        self.assertIn('<data value="2500">2&nbsp;500&nbsp;₽</data>', result)
        self.assertIn('class="dish-description">Лук &lt; зелень</p>', result)
        self.assertIn('<img src="/assets/menu/first.webp"><img src="/assets/menu/second.webp">', result)
        self.assertEqual(menu_release.sync_takeaway(result, dishes, {'10:11': 'skewer'}), result)

    def test_unknown_dish_and_mismatched_portion_cannot_publish(self):
        source = '<article data-dish="skewer"><h3>Old</h3><dt>200 г</dt><dd><data value="1">1</data></dd></article>'
        dishes = [{'id': '10:12', 'name': 'New', 'weight': '100 г / 1 кг',
                   'price': '100 р.', 'description': ''}]
        with self.assertRaisesRegex(menu_release.ReleaseError, '10:12'):
            menu_release.sync_takeaway(source, dishes, {'10:11': 'skewer'})
        dishes[0]['price'] = '100 р. / 200 р.'
        with self.assertRaisesRegex(menu_release.ReleaseError, 'portion'):
            menu_release.sync_takeaway(source, dishes, {'10:12': 'skewer'})

    def test_pdf_chunks_are_joined_in_order_without_reexporting(self):
        bridge = menu_release.FigmaBridge.__new__(menu_release.FigmaBridge)
        frame = {'id': '1:1', 'name': 'Обложка'}
        bridge.snapshot = Mock(side_effect=[
            {'frame': frame, 'bytes': base64.b64encode(b'%PDF'), 'total': 8, 'offset': 0},
            {'bytes': base64.b64encode(b'test'), 'total': 8, 'offset': 4},
        ])
        self.assertEqual(bridge.export_frame({'frameId': '1:1'}), (frame, b'%PDFtest'))
        first, second = [call.args[0] for call in bridge.snapshot.call_args_list]
        self.assertEqual(first['transferId'], second['transferId'])
        self.assertEqual(second['offset'], 4)

    def test_banquet_validation_rejects_hidden_or_missing_frames(self):
        frames = [
            {'id': '1:1', 'name': 'Обложка', 'visible': True},
            {'id': '1:2', 'name': 'Страница – 1 (Холодные)', 'visible': True},
            {'id': '1:3', 'name': 'Страница – 2 (Фото)', 'visible': True},
        ]
        menu_release.validate_frames('banquet', frames)
        with self.assertRaisesRegex(menu_release.ReleaseError, 'hidden'):
            menu_release.validate_frames('banquet', [dict(frame, visible=False) if i==1 else frame
                                                     for i, frame in enumerate(frames)])
        with self.assertRaisesRegex(menu_release.ReleaseError, 'expected 1'):
            menu_release.validate_frames('banquet', [frames[0], frames[2]])


if __name__ == '__main__':
    unittest.main()
