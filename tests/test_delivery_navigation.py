"""Exercise the actual inline navigation script with anchor landing geometry."""
import json
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class DeliveryNavigationTest(unittest.TestCase):
    def test_anchor_landing_highlights_its_section(self):
        html = (ROOT / 'delivery/index.html').read_text()
        match = re.search(r'<script>(.*?)</script>', html, re.S)
        assert match is not None, 'Delivery navigation script is missing'
        script = match.group(1)
        nav_markup = html.split('<nav class="menu-nav"', 1)[1].split('</nav>', 1)[0]
        ids = re.findall(r'href="#([^"]+)"', nav_markup)
        self.assertEqual(ids[-1], 'sauces')
        harness = r"""
const vm = require('node:vm');
const assert = require('node:assert/strict');
let script = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => script += chunk);
process.stdin.on('end', () => {
  const ids = JSON.parse(process.argv[1]);
  // Real menu geometry at 390 px, 320 px and desktop, including subpixel rounding.
  for (const [navHeight, margin] of [[58, 61], [73, 76], [108, 128]]) {
    for (let selected = 0; selected < ids.length; selected++) {
      const clamped = selected === ids.length - 1;
      const links = ids.map((id, i) => ({
        offsetWidth: 80,
        getBoundingClientRect() { return {left: i * 100}; },
        hash: '#' + id,
        current: false,
        setAttribute() { this.current = true; },
        removeAttribute() { this.current = false; }
      }));
      const sections = links.map((link, i) => ({
        id: link.hash.slice(1),
        getBoundingClientRect() { return {top: margin + (clamped ? 40 : 0.3) + (i - selected) * 1000}; }
      }));
      const nav = {
        offsetHeight: navHeight, clientWidth: 320, scrollWidth: 600, scrollLeft: 0,
        getBoundingClientRect() { return {left: 0}; },
        scrollTo({left}) { this.scrollLeft = left; },
        querySelectorAll() { return links; }
      };
      vm.runInNewContext(script, {
        document: {documentElement: {scrollHeight: 5000}, querySelector(selector) {
          return selector === '.menu-nav' ? nav : sections.find(s => '#' + s.id === selector);
        }},
        window: {scrollY: clamped ? 4100 : 1000, innerHeight: 900, addEventListener() {},
          matchMedia() { return {matches: true}; }},
        location: {hostname: 'localhost'},
        getComputedStyle() { return {scrollMarginTop: margin + 'px'}; },
        requestAnimationFrame(callback) { callback(); }
      });
      assert.ok(selected * 100 - nav.scrollLeft + 80 <= nav.clientWidth, 'Current tab is outside viewport');
      assert.equal(links.find(link => link.current).hash, links[selected].hash,
        `nav=${navHeight}, margin=${margin}, selected=${selected}`);
    }
  }
});
"""
        result = subprocess.run(['node', '-e', harness, json.dumps(ids)], input=script, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == '__main__':
    unittest.main()
