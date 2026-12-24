// Run against the local production image. See .github/workflows/performance.yml.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import lighthouse, { desktopConfig } from 'lighthouse';
import puppeteer from 'puppeteer-core';

const origin = 'http://127.0.0.1:8089';
const blockedUrlPatterns = ['*://mc.yandex.ru/*', '*://mc.yandex.com/*'];
mkdirSync('reports', { recursive: true });

async function get(path) {
  const response = await fetch(origin + path, { redirect: 'manual' });
  assert.equal(response.status, 200, path);
  return response;
}

async function checkMenu(menu) {
  const pdf = await get(`/files/menu-${menu}.pdf`);
  const version = createHash('sha256').update(new Uint8Array(await pdf.arrayBuffer())).digest('hex').slice(0, 12);
  const manifest = await (await get(`/files/pages/${menu}.json`)).json();
  assert.equal(manifest.version, version);
  assert.ok(Number.isInteger(manifest.pages) && manifest.pages > 0);
  for (const n of new Set([1, manifest.pages])) {
    const page = await get(`/files/pages/${menu}-${n}.jpg?v=${version}`);
    assert.equal(page.headers.get('content-type'), 'image/jpeg');
    assert.ok((await page.arrayBuffer()).byteLength > 0);
  }
  if (menu === 'banquet') {
    for (const alias of ['menu', 'menu-caucasian']) {
      const redirect = await fetch(`${origin}/files/${alias}.pdf`, { redirect: 'manual' });
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get('location'), `/files/menu-banquet.pdf?v=${version}`);
    }
  }
  return `/files/menu-${menu}.pdf?v=${version}`;
}

async function checkGoals(page, path, pdf) {
  if (path === '/') {
    await page.$eval('#contacts', el => el.scrollIntoView({ behavior: 'instant' }));
    await page.waitForFunction(() => window.ym.a.some(call => call[2] === 'contacts_seen'));
  }
  await page.evaluate((home, pdf) => {
    // Use the real queue left by the blocked counter. Never follow links or dial numbers.
    const queue = window.ym.a;
    const id = 113656126;
    const all = selector => [...document.querySelectorAll(selector)];
    const verify = (ok, message) => { if (!ok) throw Error(message); };
    verify(queue[0][0] === id && queue[0][1] === 'init', 'Metrika init');
    verify(queue.filter(([n, cmd, goal]) => n === id && cmd === 'reachGoal' && goal === 'contacts_seen').length === Number(home), 'contacts_seen');
    document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault(); }, true);

    function check(link, goal, params = {}) {
      if (link.dataset.place && !params.place) params.place = link.dataset.place;
      const before = queue.length;
      link.click();
      const [counter, method, name, data] = queue[before] || [];
      verify(queue.length === before + 1 && counter === id && method === 'reachGoal' && name === goal &&
        Object.keys(data).length === Object.keys(params).length &&
        Object.entries(params).every(([key, value]) => data[key] === value), goal + ' ' + link.outerHTML);
    }
    const calls = { 'tel:+79044992299': 'call_banquet', 'tel:+73452218115': 'call_restaurant', 'tel:+73452217565': 'call_delivery' };
    const phones = all('a[href^="tel:"]');
    verify(phones.length >= (home ? 8 : 4), 'Missing phone links');
    for (const link of phones) {
      const place = link.dataset.place;
      verify(calls[link.href] && (home ? place : place === 'delivery-page'), link.outerHTML);
      check(link, calls[link.href]);
    }
    const maps = all('a[href^="https://2gis.ru/tyumen/firm/70000001025905903"]');
    verify(maps.length === (home ? 2 : 1), 'Map links');
    for (const link of maps) check(link, 'map_open');
    const takeaway = all('a[href="/delivery/"]');
    verify(takeaway.length === (home ? 3 : 0), 'Takeaway links');
    for (const link of takeaway) check(link, 'menu_open', { menu: 'delivery' });
    const menu = home ? 'banquet' : 'delivery';
    const readers = all('[data-reader]');
    verify(readers.length === (home ? 2 : 1), 'PDF links');
    for (const link of readers) {
      verify(link.href === location.origin + pdf, 'Reader PDF version');
      check(link, 'menu_open', { menu });
      const viewer = document.querySelector('dialog.viewer[open]');
      for (const goal of ['menu_open', 'menu_download']) {
        const action = viewer.querySelector('[data-goal="' + goal + '"]');
        verify(action.href === link.href, goal + ' PDF version');
        check(action, goal, { menu, place: 'reader' });
      }
      viewer.close();
    }
    if (home) {
      const file = document.querySelector('main a[download]');
      verify(file.href === location.origin + pdf, 'Download PDF version');
      check(file, 'menu_download', { menu });
    }
    for (const menu of home ? ['banquet', 'delivery'] : ['delivery']) {
      document.querySelector('[data-share="' + menu + '"]').click();
      const dialog = document.querySelector('.share-sheet[open]');
      const url = 'https://xn----7sbblh9beecscegov.xn--p1ai' + (menu === 'banquet' ? pdf : '/delivery/');
      verify(dialog.querySelector('input').value === url, 'Copied URL');
      for (const via of ['telegram', 'max']) {
        const action = dialog.querySelector('[data-via="' + via + '"]');
        const target = new URL(action.href);
        verify(via === 'telegram'
          ? target.origin + target.pathname === 'https://t.me/share/url' && target.searchParams.get('url') === url
          : target.origin + target.pathname === 'https://max.ru/:share' && target.searchParams.get('text').endsWith('\n' + url), via);
        check(action, 'menu_share', { menu, via });
      }
      dialog.close();
    }
  }, path === '/', pdf);
}

async function checkLayout(page, path, width) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.url().startsWith(origin) && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.setViewport({ width, height: 900, isMobile: width < 768, hasTouch: width < 768 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const session = await page.createCDPSession();
  await session.send('Network.enable');
  await session.send('Network.setBlockedURLs', { urls: blockedUrlPatterns });
  await page.goto(origin + path);
  await page.evaluate(async () => { await document.fonts.ready; });
  if (width === 390 || width === 1440) {
    await page.screenshot({ path: 'reports/' + (path === '/' ? 'home' : 'delivery') + '-' + width + '.jpg', quality: 90 });
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${path} at ${width}px has ${overflow}px horizontal overflow`);

  async function click(selector) {
    await page.waitForSelector(selector, { visible: true });
    await page.$eval(selector, el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click(selector);
  }
  if (path === '/delivery/') {
    const sections = await page.evaluate(() => ['sets', 'snacks', 'salads', 'bakery', 'sauces'].map(id => {
      const grid = document.querySelector('#' + id + ' .dish-grid');
      const photos = [...grid.querySelectorAll('.dish-photo')];
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        square: photos.length > 0 && photos.every(photo => Math.abs(photo.offsetHeight - photo.offsetWidth) <= 1),
      };
    }));
    sections.forEach(({columns, square}, i) => {
      assert.equal(columns, width > 970 ? 4 : !i && width <= 740 ? 1 : 2);
      assert.ok(square, 'Square photos and placeholders');
    });
  } else {
    await click('.hero .turn button:last-child');
    assert.equal(await page.$eval('.meter', el => el.firstChild.data), '02');
    await click('.gallery .rail button');
    await page.waitForFunction(() => document.querySelector('dialog.viewer[open] img')?.naturalWidth > 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.viewer[open]', { hidden: true });
  }
  await click('[data-reader]');
  await page.waitForFunction(() => document.querySelector('dialog.viewer[open] .view-image img')?.naturalWidth > 0);
  if (path === '/') {
    if (await page.$('.view-pages:not([hidden])')) {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('.view-image img').alt === 'Страница 2');
    }
    await click('[data-zoom]');
    await page.waitForSelector('.view-image.zoomed');
  }
  await click('dialog.viewer [aria-label="Закрыть просмотр"]');
  await page.waitForSelector('dialog.viewer[open]', { hidden: true });
  if (width === 390) await checkGoals(page, path, pdfs[path]);
  if (path === '/delivery/') {
    const photo = await page.$eval('.zoom-photo img', img => ({ original: img.src, displayed: img.currentSrc }));
    if (width === 390) assert.match(photo.displayed, /\/assets\/thumbs\//);
    await click('.zoom-photo');
    await page.waitForFunction(url => {
      const img = document.querySelector('dialog.viewer[open] img');
      return img?.naturalWidth > 0 && img.src === url;
    }, {}, photo.original);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.viewer[open]', { hidden: true });
    await click('.counter button:last-of-type');
    await page.hover('.bag-btn');
    const contrast = await page.$eval('.bag-btn', el => {
      const style = getComputedStyle(el);
      return style.color !== style.backgroundColor;
    });
    assert.ok(contrast, 'Order button text on hover');
    await click('.bag-btn');
    await page.waitForSelector('dialog.order-sheet[open]', { visible: true });
    assert.equal(await page.$eval('.total strong', el => el.textContent.replace(/\D/g, '')),
      await page.$eval('.dish data', el => el.value));
  }
  assert.deepEqual(errors, [], `${path} at ${width}px: ${errors.join(', ')}`);
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
}

async function audit(page, path, device, round) {
  const config = device === 'desktop' ? desktopConfig : undefined;
  const { lhr, report } = await lighthouse(origin + path, { output: 'html', blockedUrlPatterns }, config, page);
  const name = `${path === '/' ? 'home' : 'delivery'}-${device}-${round}`;
  writeFileSync(`reports/${name}.html`, report);
  writeFileSync(`reports/${name}.json`, JSON.stringify(lhr));
  assert.ok(!lhr.runtimeError, lhr.runtimeError?.message);
  const scores = ['performance', 'accessibility', 'best-practices', 'seo']
    .map(key => Math.round(lhr.categories[key].score * 100));
  const lcp = (lhr.audits['largest-contentful-paint'].numericValue / 1000).toFixed(2);
  const tbt = Math.round(lhr.audits['total-blocking-time'].numericValue);
  const cls = lhr.audits['cumulative-layout-shift'].numericValue.toFixed(3);
  console.log(name, 'scores', ...scores, 'LCP', lcp, 'TBT', tbt, 'CLS', cls);
  if (tbt > 200) console.log(name, 'long tasks', lhr.audits['long-tasks']?.details?.items?.slice(0, 3));
  for (const key of ['performance', 'accessibility', 'best-practices', 'seo']) {
    const failed = lhr.categories[key].auditRefs.filter(ref => ref.weight && lhr.audits[ref.id].score === 0);
    if (failed.length) console.log(name, key, failed.map(ref => ref.id).join(', '));
  }
  return [...scores, lcp, tbt, cls];
}

const pdfs = { '/': await checkMenu('banquet'), '/delivery/': await checkMenu('delivery') };
const browser = await puppeteer.launch({ channel: 'chrome' });
try {
  summary('## Lighthouse · медианы трёх прогонов на Nginx без внешнего счётчика\n');
  summary('| Страница | Устройство | Скорость | Доступность | Практики | SEO | LCP, с | TBT, мс | CLS |');
  summary('|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const path of ['/', '/delivery/']) {
    for (const device of ['mobile', 'desktop']) {
      // A shared runner may stall briefly. Keep every report and summarize each metric separately.
      const runs = [];
      for (let round = 1; round <= 3; round++) {
        const context = await browser.createBrowserContext();
        runs.push(await audit(await context.newPage(), path, device, round));
        await context.close();
      }
      const medians = runs[0].map((_, i) => runs.map(row => row[i]).sort((a, b) => a - b)[1]);
      summary(`| ${path} | ${device} | ${medians.join(' | ')} |`);
      if (medians[0] < 90) console.warn(`::warning::${path} ${device} Lighthouse performance ${medians[0]}/100`);
    }
  }
  for (const path of ['/', '/delivery/']) {
    for (const width of [320, 390, 768, 1440]) {
      console.log(`Checking ${path} at ${width}px`);
      const page = await browser.newPage();
      try {
        await checkLayout(page, path, width);
      } catch (error) {
        await page.screenshot({ path: `reports/failure-${width}.png` });
        throw error;
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
}
