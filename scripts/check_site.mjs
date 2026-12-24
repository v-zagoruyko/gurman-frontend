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
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `${path} at ${width}px has ${overflow}px horizontal overflow`);

  async function click(selector) {
    await page.waitForSelector(selector, { visible: true });
    await page.$eval(selector, el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.click(selector);
  }
  await click('[data-reader]');
  await page.waitForFunction(() => document.querySelector('dialog.viewer[open] .view-image img')?.naturalWidth > 0);
  await click('dialog.viewer [aria-label="Закрыть просмотр"]');
  await page.waitForSelector('dialog.viewer[open]', { hidden: true });
  if (path === '/delivery/') {
    await click('.counter button:last-of-type');
    await click('.bag-btn');
    await page.waitForSelector('dialog.order-sheet[open]', { visible: true });
  }
  assert.deepEqual(errors, [], `${path} at ${width}px: ${errors.join(', ')}`);
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
}

async function audit(page, path, device) {
  const config = device === 'desktop' ? desktopConfig : undefined;
  const { lhr, report } = await lighthouse(origin + path, { output: 'html', blockedUrlPatterns }, config, page);
  const name = `${path === '/' ? 'home' : 'delivery'}-${device}`;
  writeFileSync(`reports/${name}.html`, report);
  writeFileSync(`reports/${name}.json`, JSON.stringify(lhr));
  assert.ok(!lhr.runtimeError, lhr.runtimeError?.message);
  const scores = ['performance', 'accessibility', 'best-practices', 'seo']
    .map(key => Math.round(lhr.categories[key].score * 100));
  const lcp = (lhr.audits['largest-contentful-paint'].numericValue / 1000).toFixed(2);
  const tbt = Math.round(lhr.audits['total-blocking-time'].numericValue);
  const cls = lhr.audits['cumulative-layout-shift'].numericValue.toFixed(3);
  summary(`| ${path} | ${device} | ${scores.join(' | ')} | ${lcp} | ${tbt} | ${cls} |`);
  if (scores[0] < 90) console.warn(`::warning::${name} Lighthouse performance ${scores[0]}/100`);
}

await checkMenu('banquet');
await checkMenu('delivery');
const browser = await puppeteer.launch({ channel: 'chrome' });
try {
  summary('## Lighthouse · локальный Nginx без внешнего счётчика\n');
  summary('| Страница | Устройство | Скорость | Доступность | Практики | SEO | LCP, с | TBT, мс | CLS |');
  summary('|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const path of ['/', '/delivery/']) {
    for (const device of ['mobile', 'desktop']) {
      const page = await browser.newPage();
      await audit(page, path, device);
      await page.close();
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
