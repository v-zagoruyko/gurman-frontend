import base64
from hashlib import sha256
import unittest
from unittest.mock import Mock

from scripts import menu_release


class MenuReleaseTest(unittest.TestCase):
    def test_rectangular_alpha_mask_becomes_a_clip(self):
        from io import BytesIO

        from pypdf import PdfWriter
        from pypdf.generic import DictionaryObject, NameObject, StreamObject

        def pdf_object(**entries):
            return DictionaryObject({
                NameObject('/' + key): NameObject(value) if isinstance(value, str) else value
                for key, value in entries.items()
            })

        writer = PdfWriter()
        page = writer.add_blank_page(595, 842)
        mask = StreamObject()
        mask.update(pdf_object(
            Subtype='/Form', Group=pdf_object(S='/Transparency'), BBox=page.mediabox,
        ))
        mask.set_data(b'0 g\n48 583 m\n547 583 l\n547 64 l\n48 64 l\n48 583 l\nf\n')
        mask_ref = writer._add_object(mask.flate_encode())
        artwork = StreamObject()
        artwork.update(pdf_object(Subtype='/Form', BBox=page.mediabox))
        artwork.set_data(b'0 g 0 0 100 100 re f')
        page[NameObject('/Resources')] = pdf_object(
            XObject=pdf_object(Artwork=writer._add_object(artwork.flate_encode())),
            ExtGState=pdf_object(
                Mask=pdf_object(Type='/ExtGState', SMask=pdf_object(S='/Alpha', G=mask_ref)),
                Reset=pdf_object(Type='/ExtGState', SMask='/None'),
                Other=pdf_object(SMask=pdf_object(S='/Luminosity', G=mask_ref)),
            ),
        )
        contents = StreamObject()
        contents.set_data(b'/Other gs\n/Artwork Do\n/Mask gs\n/Artwork Do\n/Reset gs\n')
        page.replace_contents(contents.flate_encode())
        source = BytesIO()
        writer.write(source)

        result = menu_release.normalize_banquet_clipping(source.getvalue())
        operations = menu_release.pdf_document(result).pages[0].get_contents().operations
        self.assertEqual(
            [operator for _, operator in operations],
            [b'gs', b'Do', b'gs', b'q', b'm', b'l', b'l', b'l', b'l', b'W', b'n', b'Do', b'Q', b'gs'],
        )
        self.assertEqual(operations[4][0], [48, 583])
        self.assertEqual(operations[0][0], ['/Other'])
        self.assertEqual(menu_release.normalize_banquet_clipping(result), result)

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
