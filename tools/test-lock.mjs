// node tools/test-lock.mjs [--url https://…/kham-pha/] [--out <folder>]
// #17 add-on (parent lock) + home scrolling, headless Chrome with touch (needs PW_DIR, see tools/pw.mjs):
// iPad portrait 820×1180 and landscape 1180×820: the home screen scrolls with a finger drag when the tiles do not
// fit and every tile can be reached; released objects (js/app.js OPEN) open with one tap; locked tiles are dimmed
// with a small lock, a tap shows the keypad (lock icon, 4 dots, 0–9 + delete, no words); a wrong code shakes the
// dots, clears and stays locked; 1234 opens the object; back home locks it again; a link straight to a locked
// object shows the keypad; 0 console errors. Writes results.json + JPEGs in --out (default tools/out/lock). Exit 1 on failure.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/lock')));
mkdirSync(OUT, { recursive: true });
let BASE = arg('--url'), srv = null;
if (!BASE) { srv = await serve(8772); BASE = 'http://localhost:8772/'; }
const app = readFileSync(join(ROOT, 'js/app.js'), 'utf8');
const list = re => JSON.parse(re.exec(app)[1].replace(/'/g, '"'));
const OBJECTS = list(/const OBJECTS = (\[[^\]]*\])/), OPEN = list(/const OPEN = (\[[^\]]*\])/);
const LOCKED = OBJECTS.filter(id => !OPEN.includes(id));
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();

async function open(w, h, hash = '#home') {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locked: true });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await page.goto(BASE + hash);
  await page.waitForFunction(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0));
  await sleep(500);
  return { context, page };
}
const tileInfo = page => page.evaluate(() => [...document.querySelectorAll('.tile')].map(t => {
  const b = t.getBoundingClientRect(), img = t.querySelector('img'), lock = t.querySelector('.lock');
  return { id: t.dataset.id, top: b.top, bottom: b.bottom, locked: t.classList.contains('locked'), lock: !!lock && !lock.hidden && lock.getBoundingClientRect().width > 0, op: +getComputedStyle(img).opacity };
}));
// a finger drag (touch scroll gesture) on the home screen
async function swipe(page, w, h, dy) {
  const cdp = await page.context().newCDPSession(page);
  const x = Math.round(w / 2), y0 = dy < 0 ? Math.round(h * 0.85) : Math.round(h * 0.15), y1 = dy < 0 ? Math.round(h * 0.15) : Math.round(h * 0.85);
  const T = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  for (let r = 0; r < Math.ceil(Math.abs(dy) / (h * 0.7)); r++) { // one finger drag per screen height
    await T('touchStart', y0);
    for (let i = 1; i <= 20; i++) { await T('touchMove', Math.round(y0 + (y1 - y0) * i / 20)); await sleep(16); }
    await T('touchEnd');
    await sleep(250);
  }
  await sleep(600);
}
const pinShown = page => page.evaluate(() => !document.getElementById('pin').hidden);
const dots = page => page.evaluate(() => document.querySelectorAll('#pindots i.on').length);
const key = (page, k) => page.tap(`#pinkeys button[data-k="${k}"]`);
const ready = (page, id) => page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });

// 1. scrolling + lock look, portrait and landscape --------------------------------------------------------
for (const [w, h] of [[820, 1180], [1180, 820]]) {
  const { context, page } = await open(w, h);
  const t0 = await tileInfo(page);
  await page.screenshot({ path: join(OUT, `home-${w}x${h}.jpeg`), quality: 65 });
  const m = await page.evaluate(() => { const e = document.getElementById('home'); return { sh: e.scrollHeight, ch: e.clientHeight, ov: getComputedStyle(e).overflowY }; });
  const fits = t0.every(t => t.bottom <= h + 1);
  check(`${w}×${h}: ${fits ? 'all ' + t0.length + ' tiles fit on the screen' : 'tiles go below the screen'} (home scrolls: overflow ${m.ov})`, m.ov === 'auto', `${m.sh}/${m.ch}`);
  // more objects later: copies of the tiles make the home screen longer than the screen, then a finger drags it
  if (fits) await page.evaluate(() => { const g = document.getElementById('grid'); [...g.children].forEach(t => { const c = t.cloneNode(true); c.dataset.id = 'copy'; g.append(c); }); });
  await sleep(300);
  Object.assign(m, await page.evaluate(() => { const e = document.getElementById('home'); return { sh: e.scrollHeight, ch: e.clientHeight }; }));
  {
    await swipe(page, w, h, -(m.sh - m.ch + 200));
    const st = await page.evaluate(() => document.getElementById('home').scrollTop);
    const t1 = await tileInfo(page);
    const reach = st > 0 && t1.at(-1).bottom <= h + 1;
    await page.screenshot({ path: join(OUT, `home-${w}x${h}-scrolled.jpeg`), quality: 65 });
    check(`${w}×${h}: finger drag scrolls the home screen down to the last tile`, reach, `scrollTop ${st}, last tile bottom ${Math.round(t1.at(-1).bottom)} / ${h}`);
    await swipe(page, w, h, m.sh);
    const back = await page.evaluate(() => document.getElementById('home').scrollTop);
    check(`${w}×${h}: dragging back down returns to the top`, back === 0, `scrollTop ${back}`);
  }
  const wrong = t0.filter(t => t.locked !== LOCKED.includes(t.id) || t.lock !== LOCKED.includes(t.id));
  check(`${w}×${h}: locked tiles dimmed + lock icon (${LOCKED.join(', ')}), released ones not (${OPEN.join(', ')})`, !wrong.length && t0.filter(t => t.locked).every(t => t.op < 0.5), wrong.map(t => t.id).join(' '));
  check(`${w}×${h}: no text on the home screen`, (await page.evaluate(() => document.body.innerText.trim())) === '');
  await context.close();
}

// 2. released objects open with one tap; a locked one needs the code, once ---------------------------------
{
  const { context, page } = await open(1180, 820);
  for (const id of OPEN.slice(0, 2)) {
    await page.tap(`.tile[data-id="${id}"]`);
    await ready(page, id);
    check(`released: ${id} opens with one tap (no keypad)`, !(await pinShown(page)));
    await page.tap('#back'); await sleep(500);
  }
  const id = LOCKED.at(-1);
  await page.evaluate(i => document.querySelector(`.tile[data-id="${i}"]`).scrollIntoView(), id);
  await page.tap(`.tile[data-id="${id}"]`); await sleep(400);
  const ui = await page.evaluate(() => ({ text: document.getElementById('pin').innerText.replace(/\s/g, ''), keys: document.querySelectorAll('#pinkeys button[data-k]').length, dots: document.querySelectorAll('#pindots i').length }));
  await page.screenshot({ path: join(OUT, 'keypad.jpeg'), quality: 70 });
  check(`locked: ${id} → keypad (lock, 4 dots, 0–9 + delete, no words)`, (await pinShown(page)) && ui.keys === 11 && ui.dots === 4 && /^[0-9]*$/.test(ui.text), JSON.stringify(ui));
  for (const k of ['5', '5', '5']) await key(page, k);
  await key(page, 'del');
  check('delete key takes the last digit away', (await dots(page)) === 2);
  for (const k of ['5', '5']) await key(page, k);
  await sleep(150);
  const shook = await page.evaluate(() => document.getElementById('pindots').classList.contains('shake'));
  await sleep(700);
  check('wrong code: dots shake and clear, still locked', shook && (await dots(page)) === 0 && (await pinShown(page)) && (await page.evaluate(() => document.body.dataset.ready)) !== id, `shake ${shook}`);
  await page.mouse.click(10, 10); await sleep(300);
  check('tap outside the keypad closes it', !(await pinShown(page)));
  await page.tap(`.tile[data-id="${id}"]`); await sleep(300);
  for (const k of '1234') await key(page, k);
  await ready(page, id);
  await sleep(800);
  await page.screenshot({ path: join(OUT, `opened-${id}.jpeg`), quality: 60 });
  check(`code 1234 opens ${id}`, !(await pinShown(page)));
  // the game and paint work inside an opened locked object
  await page.tap('#game'); await sleep(2500);
  const asked = await page.evaluate(() => !!KhamPha.game && document.getElementById('label').classList.contains('show'));
  await page.tap('#game'); await sleep(300);
  check(`inside ${id}: the game asks a question`, asked);
  await page.tap('#back'); await sleep(600);
  const again = await tileInfo(page);
  check('back home: the object is locked again (lock shown, a tap asks for the code)', again.find(t => t.id === id).locked && again.find(t => t.id === id).lock && (await page.tap(`.tile[data-id="${id}"]`), await sleep(300), await pinShown(page)));
  await page.mouse.click(10, 10); await sleep(200);
  await context.close();
}

// 3. a link straight to a locked object asks for the code ---------------------------------------------------
{
  const id = LOCKED[0];
  const { context, page } = await open(820, 1180, '#' + id);
  await sleep(600);
  check(`link #${id}: keypad shown, object not opened`, (await pinShown(page)) && !(await page.evaluate(() => document.body.dataset.ready)));
  for (const k of '1234') await key(page, k);
  await ready(page, id);
  check(`link #${id}: code 1234 opens it`, true);
  await context.close();
}
check('zero console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok).length;
console.log(bad ? `${bad} FAILED of ${results.checks.length}` : `ALL PASS (${results.checks.length} checks) → ${OUT}`);
await browser.close();
srv?.close();
process.exit(bad ? 1 : 0);
