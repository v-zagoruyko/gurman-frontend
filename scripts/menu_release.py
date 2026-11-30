"""Export a reviewed Figma menu locally and verify the published files without Figma."""
import argparse
import base64
from contextlib import suppress
from hashlib import sha256
from html import escape
from io import BytesIO
import json
import os
from pathlib import Path
from queue import Empty, Queue
import re
import signal
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from threading import Thread
from time import sleep
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
FILE_KEY = 'ItvpTWtoLQQQJesbskHPv4'
MENUS = {
    'banquet': ('64:6', None, 'menu-banquet.pdf'),
    'takeaway': ('69:1731', '163:50', 'menu-delivery.pdf'),
}
ARTICLE = re.compile(r'<article\b[^>]*\bdata-dish="([^"]+)"[^>]*>.*?</article>', re.DOTALL)
PORTION = re.compile(r'<dt>[^<]*</dt>(\s*<dd>\s*)<data value="\d+">[^<]*</data>')
DESCRIPTION = re.compile(r'\s*<p class="dish-description">[^<]*</p>')
FRAME_NUMBER = re.compile(r'^Страница\s+[–—-]\s+(\d+)\s+\(.+\)$')


class ReleaseError(Exception):
    pass


class FigmaBridge:
    def __init__(self):
        import tomllib

        config = Path(os.environ.get('CODEX_HOME') or Path.home() / '.codex') / 'config.toml'
        try:
            server = tomllib.loads(config.read_text())['mcp_servers']['figma-console']
            command = [server['command'], *server.get('args', [])]
        except (OSError, KeyError, ValueError) as exc:
            raise ReleaseError('Configure the local figma-console MCP server in Codex first') from exc
        self.process = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env={**os.environ, **server.get('env', {})}, text=True, encoding='utf-8',
            start_new_session=True,
        )
        self.responses = Queue()
        self.request_id = 0
        Thread(target=self._read, daemon=True).start()

    def __enter__(self):
        try:
            self.request('initialize', {
                'protocolVersion': '2025-03-26', 'capabilities': {},
                'clientInfo': {'name': 'gurman-menu-release', 'version': '1'},
            })
            self.send({'method': 'notifications/initialized'})
            for _ in range(12):
                status = self.call('figma_get_status', {})
                files = status.get('transport', {}).get('websocket', {}).get('connectedFiles', [])
                if FILE_KEY in {file['fileKey'] for file in files}:
                    return self
                sleep(2)
            raise ReleaseError('Open «Гурман» in Figma Desktop and run Figma Desktop Bridge')
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *_):
        if self.process.poll() is None:
            os.killpg(self.process.pid, signal.SIGTERM)
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait()
        self.process.stdin.close()
        self.process.stdout.close()

    def _read(self):
        for line in self.process.stdout:
            try:
                self.responses.put(json.loads(line))
            except ValueError:
                continue
        self.responses.put(None)

    def send(self, message):
        self.process.stdin.write(json.dumps({'jsonrpc': '2.0', **message}) + '\n')
        self.process.stdin.flush()

    def request(self, method, params):
        self.request_id += 1
        self.send({'id': self.request_id, 'method': method, 'params': params})
        try:
            while (response := self.responses.get(timeout=190)) is not None:
                if response.get('id') != self.request_id:
                    continue
                if 'error' in response:
                    raise ReleaseError(f"Figma MCP rejected {method}: {response['error']['code']}")
                return response['result']
        except Empty as exc:
            raise ReleaseError(f'Figma MCP timed out during {method}') from exc
        raise ReleaseError('Figma MCP stopped before returning a response')

    def call(self, name, arguments):
        response = self.request('tools/call', {'name': name, 'arguments': arguments})
        for content in response.get('content', []):
            if content['type'] == 'text':
                if response.get('isError'):
                    raise ReleaseError(f'Figma MCP tool {name}: {content["text"][:500]}')
                return json.loads(content['text'])
        raise ReleaseError(f'Figma MCP tool returned no data: {name}')

    def snapshot(self, request):
        script = (ROOT / 'scripts/figma_menu_snapshot.js').read_text(encoding='utf-8')
        reply = self.call('figma_execute', {
            'code': 'const request = ' + json.dumps(request) + ';\n' + script,
            'fileKey': FILE_KEY,
            'timeout': 180_000,
        })
        if not reply.get('success'):
            raise ReleaseError(reply.get('error') or 'Figma failed to export the frame')
        return reply['result']

    def export_frame(self, request):
        request = {**request, 'transferId': uuid4().hex}
        first = self.snapshot(request)
        total = first['total']
        parts = []
        offset = 0
        response = first
        try:
            while True:
                data = base64.b64decode(response['bytes'], validate=True)
                if response['offset'] != offset or response['total'] != total or not data:
                    raise ReleaseError('Figma PDF transfer did not match the requested chunk')
                parts.append(data)
                offset += len(data)
                if offset >= total:
                    if offset != total:
                        raise ReleaseError('Figma PDF transfer reported an invalid length')
                    return first['frame'], b''.join(parts)
                response = self.snapshot({**request, 'offset': offset})
        finally:
            if offset != total:
                with suppress(ReleaseError, OSError):
                    self.snapshot({**request, 'discard': True})


def read_text(path):
    return path.read_text(encoding='utf-8')


def version_links(text, filename, digest):
    pattern = re.compile(
        r'(?P<encoded>%2Ffiles%2F)?' + re.escape(filename)
        + r'(?:(?:\?v=|%3Fv%3D)[a-z0-9._-]+)?', re.IGNORECASE
    )

    def version(match):
        prefix = match['encoded'] or ''
        query = '%3Fv%3D' if prefix else '?v='
        return prefix + filename + query + digest

    return pattern.sub(version, text)


def validate_frames(menu, frames):
    if not frames or len({frame['id'] for frame in frames}) != len(frames):
        raise ReleaseError('The printable frames are empty or duplicated')
    hidden = [frame['name'] for frame in frames if not frame['visible']]
    if hidden:
        raise ReleaseError('Cannot publish hidden printable frame(s): ' + ', '.join(hidden))
    if menu == 'takeaway':
        if [(frame['id'], frame['name']) for frame in frames] != [('163:50', 'Мини 2')]:
            raise ReleaseError('Takeaway must be the single «Мини 2» frame')
        return
    if frames[0]['name'] != 'Обложка':
        raise ReleaseError('The banquet PDF must start with «Обложка»')
    for page_number, frame in enumerate(frames[1:], 1):
        numbered = FRAME_NUMBER.fullmatch(frame['name'])
        if not numbered or int(numbered[1]) != page_number:
            raise ReleaseError(f"Banquet frame {frame['name']}: expected {page_number}")
    if not any(frame['name'].endswith('(Фото)') for frame in frames):
        raise ReleaseError('The banquet PDF must include its photo pages')


def menu_portions(dish):
    prices = []
    for token in dish['price'].split('/'):
        match = re.fullmatch(r'\s*([0-9][0-9\s]*)\s*(?:р\.|₽)\s*', token)
        if not match:
            raise ReleaseError(f"Unrecognized price for {dish['name']}: {token}")
        prices.append(int(re.sub(r'\s+', '', match[1])))
    if len(prices) == 1:
        weights = [dish['weight']]
    else:
        weights = dish['weight'].split('/')
    weights = [' '.join(weight.split()) for weight in weights]
    if len(weights) != len(prices) or not all(weights):
        raise ReleaseError(f"Incorrect portion count for {dish['name']}")
    return list(zip(weights, prices))


def weight_in_grams(label):
    match = re.fullmatch(r'(\d+) (г|кг)', label)
    if not match:
        return None
    return int(match[1]) * (1000 if match[2] == 'кг' else 1)


def replace_card(article, dish):
    portions = menu_portions(dish)
    fields = list(PORTION.finditer(article))
    if len(fields) != len(portions):
        raise ReleaseError(f"HTML portion count differs for {dish['name']}")
    photo_portions = re.findall(r'\bdata-portion="(\d+)"', article)
    if photo_portions and [weight_in_grams(weight) for weight, _ in portions] != list(map(int, photo_portions)):
        raise ReleaseError(f"Confirm HTML photos for the changed portions of {dish['name']}")

    title = escape(' '.join(dish['name'].split()))
    article, count = re.subn(r'<h3>[^<]*</h3>', lambda _: f'<h3>{title}</h3>', article)
    if count != 1:
        raise ReleaseError(f"HTML title not found for {dish['name']}")

    values = iter(portions)

    def replace_portion(match):
        label, price = next(values)
        formatted = f'{price:,}'.replace(',', '&nbsp;')
        return f'<dt>{escape(label)}</dt>{match[1]}<data value="{price}">{formatted}&nbsp;₽</data>'

    article = PORTION.sub(replace_portion, article)
    description = escape(' '.join(dish['description'].split()))
    if DESCRIPTION.search(article):
        return DESCRIPTION.sub(
            lambda _: f'\n        <p class="dish-description">{description}</p>' if description else '',
            article,
        )
    if description:
        article = article.removesuffix('</article>').rstrip() + (
            f'\n        <p class="dish-description">{description}</p>\n      </article>'
        )
    return article


def sync_takeaway(html, dishes, mapping):
    cards = {}
    for dish in dishes:
        key = mapping.get(dish['id'])
        if not key:
            raise ReleaseError(f"Map Figma node {dish['id']} ({dish['name']}) to a website card")
        if key in cards:
            raise ReleaseError(f'Duplicate website dish mapping: {key}')
        cards[key] = dish
    original = [match[1] for match in ARTICLE.finditer(html)]
    if len(original) != len(set(original)) or set(original) != set(cards):
        raise ReleaseError(f'Figma and HTML dish sets differ: {sorted(set(original) ^ set(cards))}')
    return ARTICLE.sub(lambda match: replace_card(match[0], cards[match[1]]), html)


def pdf_document(data):
    from pypdf import PdfReader
    return PdfReader(BytesIO(data))


def join_pdfs(pages):
    from pypdf import PdfWriter

    writer = PdfWriter()
    for data in pages:
        page = pdf_document(data)
        if len(page.pages) != 1:
            raise ReleaseError('A Figma frame did not export to a single PDF page')
        writer.append(page, import_outline=False)
    result = BytesIO()
    writer.add_metadata({'/Producer': 'Gurman menu release'})
    writer.write(result)
    return result.getvalue()


PDF_COORD = rb'-?(?:\d+(?:\.\d*)?|\.\d+)'
RECTANGULAR_ALPHA_MASK = re.compile(
    rb'\s*0 g\s+(?P<path>(?P<left>' + PDF_COORD + rb') (?P<top>' + PDF_COORD + rb') m\s+'
    rb'(?P<right>' + PDF_COORD + rb') (?P=top) l\s+'
    rb'(?P=right) (?P<bottom>' + PDF_COORD + rb') l\s+'
    rb'(?P=left) (?P=bottom) l\s+(?P=left) (?P=top) l)\s+f\s*'
)
MASKED_FORM = re.compile(rb'^(/\w+) gs\n(/\w+ Do)\n(?=(/\w+) gs(?:\n|$))', re.MULTILINE)


def rectangular_alpha_clip(state):
    from decimal import Decimal

    if '/SMask' not in state or set(state) - {'/Type', '/SMask'}:
        return None
    mask = state['/SMask']
    if not isinstance(mask, dict) or set(mask) != {'/S', '/G'} or mask['/S'] != '/Alpha':
        return None
    form = mask['/G']
    group = form.get('/Group', {})
    if (form.get('/Subtype') != '/Form' or '/OC' in form or '/Ref' in form
            or form.get('/Matrix', [1, 0, 0, 1, 0, 0]) != [1, 0, 0, 1, 0, 0]
            or group.get('/S') != '/Transparency' or set(group) - {'/Type', '/S'}):
        return None
    match = RECTANGULAR_ALPHA_MASK.fullmatch(form.get_data())
    if not match:
        return None
    left, top, right, bottom = [
        Decimal(match[name].decode('ascii')) for name in ('left', 'top', 'right', 'bottom')
    ]
    x0, y0, x1, y1 = form['/BBox']
    if x0 <= left < right <= x1 and y0 <= bottom < top <= y1:
        return match['path'] + b' W n'
    return None


def normalize_banquet_clipping(pdf):
    from pypdf import PdfWriter
    from pypdf.generic import StreamObject

    # PDFKit can hide a form under Ghostscript's rectangular alpha mask.
    writer = PdfWriter(clone_from=pdf_document(pdf))
    changed = False
    for page in writer.pages:
        states = page['/Resources'].get('/ExtGState')
        if states is None or '/Contents' not in page:
            continue
        states = states.get_object()

        def replace_mask(match):
            mask, form, reset = match.groups()
            reset_name = reset.decode('ascii')
            mask_name = mask.decode('ascii')
            if reset_name not in states or mask_name not in states:
                return match[0]
            reset_state = states[reset_name]
            if reset_state.get('/SMask') != '/None' or set(reset_state) - {'/Type', '/SMask'}:
                return match[0]
            clip = rectangular_alpha_clip(states[mask_name])
            if clip is None:
                return match[0]
            return b'\n'.join((reset + b' gs', b'q', clip, form, b'Q', b''))

        contents = page.get_contents().get_data()
        normalized = MASKED_FORM.sub(replace_mask, contents)
        if normalized != contents:
            stream = StreamObject()
            stream.set_data(normalized)
            page.replace_contents(stream.flate_encode())
            changed = True
    if not changed:
        return pdf

    result = BytesIO()
    writer.write(result)
    return result.getvalue()


def optimize_banquet(pdf):
    with TemporaryDirectory(prefix='gurman-menu-') as temp:
        source = Path(temp) / 'source.pdf'
        target = Path(temp) / 'menu.pdf'
        source.write_bytes(pdf)
        try:
            subprocess.run([
                'gs', '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pdfwrite',
                '-dPDFSETTINGS=/ebook', '-dColorImageResolution=175', '-dGrayImageResolution=175',
                '-dAutoRotatePages=/None', '-dOmitInfoDate=true',
                f'-sOutputFile={target}', str(source),
            ], check=True)
        except FileNotFoundError as exc:
            raise ReleaseError('Install Ghostscript (gs) to export the web-size banquet PDF') from exc
        except subprocess.CalledProcessError as exc:
            raise ReleaseError('Ghostscript failed to prepare the banquet PDF') from exc
        return normalize_banquet_clipping(preserve_banquet_text(pdf, target.read_bytes()))


def preserve_banquet_text(original, optimized):
    from pypdf import PdfWriter

    source = pdf_document(original)
    compressed = pdf_document(optimized)
    if len(source.pages) != len(compressed.pages):
        raise ReleaseError('Banquet PDF changed page count during compression')
    unchanged = [
        a.extract_text() == b.extract_text()
        and list(a.mediabox) == list(b.mediabox)
        for a, b in zip(source.pages, compressed.pages)
    ]
    if all(unchanged):
        return optimized

    # Some Figma font subsets lose their Unicode mapping when Ghostscript rewrites them.
    writer = PdfWriter()
    for index, use_compressed in enumerate(unchanged):
        document = compressed if use_compressed else source
        writer.append(document, pages=[index], import_outline=False)
    result = BytesIO()
    writer.add_metadata({'/Producer': 'Gurman menu release'})
    writer.write(result)
    return result.getvalue()


def export_menu(bridge, menu):
    page_id, frame_id, _ = MENUS[menu]
    request = {'pageId': page_id, 'singleFrameId': frame_id}
    frames = bridge.snapshot(request)
    validate_frames(menu, frames)
    pages = []
    for index, frame in enumerate(frames, 1):
        print(f'{menu} {index}/{len(frames)}: {frame["name"]}', flush=True)
        exported_frame, pdf = bridge.export_frame({**request, 'frameId': frame['id']})
        if exported_frame != frame:
            raise ReleaseError('Figma menu changed during export. Export again once edits are complete.')
        pages.append(pdf)
    if bridge.snapshot(request) != frames:
        raise ReleaseError('Figma menu changed during export. Export again once edits are complete.')
    data = pages[0] if menu == 'takeaway' else optimize_banquet(join_pdfs(pages))
    if len(pdf_document(data).pages) != len(frames):
        raise ReleaseError(f'Incomplete {menu} PDF')
    manifest = {'schema': 1, 'file_key': FILE_KEY, 'page_id': page_id, 'frames': frames,
                'pdf_sha256': sha256(data).hexdigest()}
    return data, manifest


def site_metadata(root, releases):
    home = root / 'index.html'
    nginx = root / 'nginx.conf'
    takeaway = root / 'delivery/index.html'
    outputs = {}
    if 'banquet' in releases:
        data, manifest = releases['banquet']
        filename = MENUS['banquet'][2]
        digest = manifest['pdf_sha256'][:12]
        home_text = read_text(home)
        nginx_text = read_text(nginx)
        if filename not in home_text or filename not in nginx_text:
            raise ReleaseError('Banquet PDF links are missing')
        if 'menu-caucasian.pdf' in home_text:
            raise ReleaseError('The homepage must link to the combined banquet menu')
        home_text = version_links(home_text, filename, digest)
        size = f'{len(data) / 1_000_000:.1f}'.replace('.', ',')
        outputs[home] = re.sub(
            r'<p class="pdf-size">[^<]*</p>', f'<p class="pdf-size">PDF, около {size} МБ</p>',
            home_text, count=1,
        )
        outputs[nginx] = version_links(nginx_text, filename, digest)
    if 'takeaway' in releases:
        _, manifest = releases['takeaway']
        mapping = json.loads(read_text(ROOT / 'scripts/takeaway-dishes.json'))
        filename = MENUS['takeaway'][2]
        html = read_text(takeaway)
        if filename not in html:
            raise ReleaseError('Takeaway PDF link is missing')
        outputs[takeaway] = sync_takeaway(
            version_links(html, filename, manifest['pdf_sha256'][:12]),
            manifest['frames'][0]['dishes'], mapping,
        )
    return outputs


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        stream.write(data)
        temp_path = Path(stream.name)
    temp_path.chmod(0o644)
    temp_path.replace(path)


def apply_release(root, releases):
    text_updates = site_metadata(root, releases)
    for menu, (pdf, manifest) in releases.items():
        write(root / 'files' / MENUS[menu][2], pdf)
        write(root / 'menu-releases' / f'{menu}.json',
              (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode())
    for path, text in text_updates.items():
        write(path, text.encode())


def verify_release(root):
    releases = {}
    for menu, (page_id, _, filename) in MENUS.items():
        manifest = json.loads(read_text(root / 'menu-releases' / f'{menu}.json'))
        data = (root / 'files' / filename).read_bytes()
        if (manifest['schema'], manifest['file_key'], manifest['page_id']) != (1, FILE_KEY, page_id):
            raise ReleaseError(f'Unexpected {menu} source')
        validate_frames(menu, manifest['frames'])
        if sha256(data).hexdigest() != manifest['pdf_sha256']:
            raise ReleaseError(f'PDF for {menu} does not match the local export')
        if len(pdf_document(data).pages) != len(manifest['frames']):
            raise ReleaseError(f'PDF page count differs for {menu}')
        releases[menu] = (data, manifest)
    for path, text in site_metadata(root, releases).items():
        if read_text(path) != text:
            raise ReleaseError(f'{path.relative_to(root)} differs from the exported release')
    return {menu: len(manifest['frames']) for menu, (_, manifest) in releases.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    commands = parser.add_subparsers(dest='command', required=True)
    local = commands.add_parser('export', help='Export from the open Gurman file in Figma Desktop')
    local.add_argument('menu', choices=[*MENUS, 'all'], nargs='?', default='all')
    commands.add_parser('verify', help='Verify the local release without contacting Figma')
    args = parser.parse_args()
    if args.command == 'export':
        selected = MENUS if args.menu == 'all' else [args.menu]
        with FigmaBridge() as bridge:
            releases = {menu: export_menu(bridge, menu) for menu in selected}
        apply_release(args.root, releases)
        print('Local menu export complete')
    else:
        print('Verified PDF pages:', verify_release(args.root))


if __name__ == '__main__':
    try:
        main()
    except (ReleaseError, OSError, ValueError, KeyError) as error:
        sys.exit(str(error))
