// node tools/test.mjs [--url https://…/kham-pha/] [--out <folder>] [--quick]
// Headless Chrome (SwiftShader) test of the app. Without --url it serves the repo on localhost.
// Saves screenshots + results.json in --out (default tools/out/). --quick: skip one screenshot per part.
// Needs PW_DIR (see tools/pw.mjs). Exit code 1 if anything failed.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out')));
const QUICK = process.argv.includes('--quick');
let BASE = arg('--url');
let srv = null;
if (!BASE) { srv = await serve(8765); BASE = 'http://localhost:8765/'; }
mkdirSync(OUT, { recursive: true });

const cfg = JSON.parse(readFileSync(join(ROOT, 'objects/car/config.json'), 'utf8'));
const VIEW = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 }; // iPad Air landscape
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [], parts: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };

const browser = await chromium();

async function newPage(opts = {}) {
  const context = await browser.newContext({ ...VIEW, ...opts });
  const page = await context.newPage();
  page.setDefaultTimeout(120000); // SwiftShader on a busy Mac can be slow
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  return { context, page };
}
const ready = page => page.waitForSelector('body[data-ready="car"]', { timeout: 60000 });
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const shot = (page, name, type = 'png') => page.screenshot({ path: join(OUT, `${name}.${type}`), type, ...(type === 'jpeg' ? { quality: 70 } : {}) });

async function setXray(page, on) {
  const cur = await page.getAttribute('#xray', 'aria-pressed');
  if ((cur === 'true') !== on) await page.click('#xray');
}
async function fit(page) { await page.click('#fit'); await sleep(1100); }

// Tap a part like a finger would; x-ray only when the part cannot be reached from outside.
async function tapPart(page, id, kid) {
  let p = await page.evaluate(([a, b]) => KhamPha.viewer.probe(a, b), [id, kid]);
  if (!p && !kid) {
    await setXray(page, true);
    await sleep(200);
    p = await page.evaluate(a => KhamPha.viewer.probe(a), id);
  }
  if (!p) return null;
  await page.mouse.click(p.x, p.y);
  await sleep(250);
  return label(page);
}

// 1. home, open car (cold load), tap tests ------------------------------------------
{
  const { context, page } = await newPage();
  const t0 = Date.now();
  await page.goto(BASE + '#home');
  await page.waitForFunction(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0));
  await sleep(400);
  await shot(page, '01-home');
  check('home: car tile visible, no text on screen', await page.evaluate(() => document.querySelectorAll('.tile').length === 1 && document.body.innerText.trim() === ''));
  await page.click('.tile');
  await ready(page);
  results.coldLoadMs = Date.now() - t0;
  await sleep(800);
  await shot(page, '02-car');
  const res = await page.evaluate(() => performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation'))
    .reduce((a, e) => a + (e.transferSize || e.encodedBodySize || 0), 0));
  results.pageTransferBytes = res;
  check('car loads', true, `cold load ${results.coldLoadMs} ms, page transfer ${(res / 1048576).toFixed(2)} MB`);

  check('tap wheel → "Bánh xe"', (await tapPart(page, 'wheel')) === 'Bánh xe');
  await sleep(700);
  await shot(page, '03-wheel-vi');
  await page.click('#fen');
  await sleep(300);
  check('switch to UK → "Wheel"', (await label(page)) === 'Wheel');
  await shot(page, '04-wheel-en');

  await fit(page);
  await setXray(page, true);
  await sleep(300);
  check('x-ray on + tap seat → "Seat"', (await tapPart(page, 'seat')) === 'Seat');
  await sleep(700);
  await shot(page, '05-xray-seat-en');

  // every part, both languages
  for (const lang of ['vi', 'en']) {
    await page.click(lang === 'vi' ? '#fvi' : '#fen');
    for (const p of cfg.parts) {
      await setXray(page, false);
      await fit(page);
      const got = await tapPart(page, p.id);
      const xray = (await page.getAttribute('#xray', 'aria-pressed')) === 'true';
      results.parts.push({ lang, id: p.id, want: p[lang], got, xray });
      check(`${lang} ${p.id} → "${p[lang]}"`, got === p[lang], got === p[lang] ? (xray ? 'x-ray' : '') : `got "${got}"`);
      if (lang === 'vi' && !QUICK) { await sleep(700); await shot(page, `part-${p.id}`, 'jpeg'); }
    }
  }
  await setXray(page, false);
  await fit(page);
  check('tap empty space → name hidden', await (async () => {
    await tapPart(page, 'wheel');
    await sleep(1000);
    const e = await page.evaluate(() => KhamPha.viewer.probe(null));
    await page.mouse.click(e.x, e.y);
    await sleep(300);
    return (await label(page)) === '';
  })());

  // language remembered
  await page.click('#fen');
  await page.reload();
  await ready(page);
  check('language remembered after reload (UK)', (await page.getAttribute('#fen', 'aria-pressed')) === 'true');
  await page.click('#fvi');
  check('back button → home', await (async () => { await page.click('#back'); await sleep(300); return page.isVisible('#home'); })());
  await context.close();
}

// 2. schema: children (second tap) + regions, via a test-only config -----------------
{
  const { context, page } = await newPage();
  const extra = JSON.parse(JSON.stringify(cfg));
  extra.parts.find(p => p.id === 'wheel').children = [{ id: 'disc', vi: 'Phanh đĩa', en: 'Disc brake', match: ['BrakeDisc'] }];
  await page.route('**/objects/car/config.json', r => r.fulfill({ json: extra }));
  await page.goto(BASE + '#car');
  await ready(page);
  await sleep(500);
  await tapPart(page, 'wheel');
  await sleep(1200);
  check('second tap on wheel sub-piece → "Phanh đĩa"', (await tapPart(page, 'wheel', 'disc')) === 'Phanh đĩa');
  await shot(page, '08-children-test', 'jpeg');
  await context.close();

  const { context: c2, page: p2 } = await newPage();
  const reg = JSON.parse(JSON.stringify(cfg));
  reg.parts.unshift({ id: 'zone', vi: 'Vùng thử', en: 'Test zone', regions: [{ sphere: [0, 0, 0, 100] }] });
  await p2.route('**/objects/car/config.json', r => r.fulfill({ json: reg }));
  await p2.goto(BASE + '#car');
  await ready(p2);
  await sleep(500);
  await p2.mouse.click(590, 410);
  await sleep(250);
  check('regions: tap inside a region → "Vùng thử"', (await label(p2)) === 'Vùng thử');
  await c2.close();
}

// 3. dark mode -----------------------------------------------------------------------
{
  const { context, page } = await newPage({ colorScheme: 'dark' });
  await page.goto(BASE + '#car');
  await ready(page);
  await sleep(800);
  await tapPart(page, 'door');
  await sleep(900);
  await shot(page, '06-dark');
  check('dark mode background #1F2226', await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toUpperCase() === '#1F2226'));
  await context.close();
}

// 4. offline: load once, go offline, reload ------------------------------------------
{
  const { context, page } = await newPage();
  await page.goto(BASE + '#car');
  await ready(page);
  const cached = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const want = await (await fetch('sw.js')).text();
    const n = (want.match(/^ {2}'.*',$/gm) || []).length;
    for (let i = 0; i < 120; i++) { // wait for the precache to finish
      const keys = await caches.keys();
      const c = keys.find(k => k.startsWith('kham-pha-'));
      if (c && (await (await caches.open(c)).keys()).length >= n) return { cache: c, files: n };
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  });
  check('service worker precached every file', cached, cached ? `${cached.files} files in ${cached.cache}` : 'timeout');
  await context.setOffline(true);
  const t0 = Date.now();
  await page.reload();
  await ready(page);
  results.offlineLoadMs = Date.now() - t0;
  await sleep(800);
  await shot(page, '07-offline');
  check('offline reload → car still loads', true, `${results.offlineLoadMs} ms`);
  await page.goto(BASE + '#home');
  await sleep(500);
  check('offline: home tile image still shows', await page.evaluate(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0)));
  await context.close();
}

const errs = results.errors.filter(e => !/GL Driver Message|GPU stall/.test(e));
check('zero console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
results.ok = results.checks.every(c => c.ok);
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(results.ok ? `ALL PASS (${results.checks.length} checks)` : 'SOME CHECKS FAILED', '→', OUT);
await browser.close();
srv?.close();
process.exit(results.ok ? 0 : 1);
