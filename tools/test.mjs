// node tools/test.mjs [--url https://…/kham-pha/] [--out <folder>] [--quick]
// Headless Chrome (SwiftShader) test of the app. Without --url it serves the repo on localhost.
// Saves screenshots + results.json in --out (default tools/out/). --quick: no screenshot per part,
// fewer movement checks (for the live run). Needs PW_DIR (see tools/pw.mjs). Exit code 1 if anything failed.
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
const BASE_PATH = new URL(BASE).pathname;
mkdirSync(OUT, { recursive: true });

const cfg = JSON.parse(readFileSync(join(ROOT, 'objects/car/config.json'), 'utf8'));
const VIEW = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 }; // iPad Air landscape
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [], parts: [], movements: [] };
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
const ready = page => page.waitForSelector('body[data-ready="car"]', { timeout: 90000 });
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const shot = (page, name, type = 'jpeg') => page.screenshot({ path: join(OUT, `${name}.${type}`), type, ...(type === 'jpeg' ? { quality: 62 } : {}) });
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);

async function setXray(page, on) {
  const cur = await page.getAttribute('#xray', 'aria-pressed');
  if ((cur === 'true') !== on) { await page.click('#xray'); await sleep(150); }
}
async function fit(page) { await page.click('#fit'); await sleep(1000); }
async function settle(page, ms = 9000) { // wait until no movement is running
  const t0 = Date.now();
  while (Date.now() - t0 < ms && (await V(page, 'moving')) > 0) await sleep(150);
}

// Tap like a finger would: from the current view, else turned to the back / side / top (as a child
// would turn the car with a finger), and with x-ray only when the part cannot be reached from outside.
// Returns { label, xray, view, unit } or null when no point on screen hits the part.
const VIEWS = { back: [0.3, 0.5, -1], side: [1, 0.35, 0], top: [0.01, 1, 0.3] };
async function tapPart(page, id, kid) {
  let view = 'front', p = await V(page, 'probe', [id, kid]);
  if (!kid) {
    for (const xr of [false, true]) {
      if (!p && xr) { await setXray(page, true); await V(page, 'look', [[1, 0.42, 1.15]]); await sleep(200); view = 'front'; p = await V(page, 'probe', [id]); }
      for (const [n, d] of Object.entries(VIEWS)) {
        if (p) break;
        await V(page, 'look', [d]);
        await sleep(200);
        view = n;
        p = await V(page, 'probe', [id]);
      }
      if (p) break;
    }
  }
  if (!p) return null;
  await page.mouse.click(p.x, p.y);
  await sleep(250);
  return { label: await label(page), xray: (await page.getAttribute('#xray', 'aria-pressed')) === 'true', view, unit: p.unit };
}

// 1. first open on a fresh profile: home, car, model downloaded once ----------------------------
let modelRequests = [];
{
  const { context, page } = await newPage();
  context.on('request', r => { if (/model\.glb/.test(r.url())) modelRequests.push({ url: r.url(), sw: !!r.serviceWorker() }); });
  const t0 = Date.now();
  await page.goto(BASE + '#home');
  await page.waitForFunction(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0));
  await sleep(500);
  await shot(page, '01-home', 'png');
  check('home: car tile visible, no text on screen', await page.evaluate(() => document.querySelectorAll('.tile').length === 1 && document.body.innerText.trim() === ''));
  check("home: car picture 96 % of the tile width (car ≈ 90 %)", await page.evaluate(() => {
    const t = document.querySelector('.tile').getBoundingClientRect(), i = document.querySelector('.tile img').getBoundingClientRect();
    return i.width / t.width >= 0.95;
  }));
  await page.click('.tile');
  await ready(page);
  results.coldLoadMs = Date.now() - t0;
  await sleep(1200);
  await shot(page, '02-car', 'png');
  check('car loads', true, `cold load ${results.coldLoadMs} ms`);
  // the model went through the service worker and was kept
  const kept = await page.evaluate(async () => {
    for (let i = 0; i < 60; i++) {
      const c = await caches.open('kham-pha-models');
      if ((await c.keys()).length) return (await c.keys()).map(r => r.url.split('/').slice(-3).join('/'));
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  });
  check('model kept in the model cache after first open', kept, kept ? kept.join(', ') : 'not cached');
  await page.reload();
  await ready(page);
  await sleep(500);
  const serverHits = srv ? srv.hits.get(BASE_PATH + 'objects/car/model.glb') || 0 : null;
  results.modelRequests = modelRequests;
  results.modelServerHits = serverHits;
  const netCount = modelRequests.filter(r => !r.sw).length; // page requests (answered by the SW or the network)
  check('first open + reload: model downloaded once',
    srv ? serverHits === 1 : modelRequests.filter(r => r.sw).length === 1,
    srv ? `server saw ${serverHits} request(s) for model.glb` : `network requests for model.glb from the service worker: ${modelRequests.filter(r => r.sw).length}, page requests: ${netCount}`);
  check('plate texture loaded', await page.evaluate(async () => (await fetch('objects/car/plate.png')).ok));
  await context.close();
}

// 2. every part, both languages (children by second tap, inside parts through x-ray) ------------
if (!process.argv.includes('--no-names')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#car');
  await ready(page);
  await sleep(800);
  for (const lang of ['vi', 'en']) {
    await page.click(lang === 'vi' ? '#fvi' : '#fen');
    for (const p of cfg.parts) {
      await setXray(page, false);
      await fit(page);
      const r = await tapPart(page, p.id);
      const got = r?.label ?? null;
      results.parts.push({ lang, id: p.id, want: p[lang], got, xray: r?.xray || false, view: r?.view, ok: got === p[lang] });
      check(`${lang} ${p.id} → "${p[lang]}"`, got === p[lang], got === p[lang] ? [r.view !== 'front' ? r.view + ' view' : '', r.xray ? 'x-ray' : ''].filter(Boolean).join(', ') : `got "${got}"`);
      if (lang === 'vi' && !QUICK) { await sleep(900); await shot(page, `part-${p.id}`); }
      for (const k of p.children || []) {
        // first tap on the part, then a second tap on its sub-piece within the SAME unit
        await setXray(page, false);
        await fit(page);
        const first = await tapPart(page, p.id);
        await sleep(1000);
        await settle(page); // a door must have closed again before aiming at its handle
        const sel = await V(page, 'selected');
        const r2 = sel && await tapPart(page, sel.unit, k.id);
        const got2 = r2?.label ?? null;
        results.parts.push({ lang, id: `${p.id}/${k.id}`, want: k[lang], got: got2, first: first?.label, ok: got2 === k[lang] });
        check(`${lang} ${p.id} → 2nd tap ${k.id} → "${k[lang]}"`, got2 === k[lang], got2 === k[lang] ? '' : `got "${got2}" (first "${first?.label}")`);
        if (lang === 'vi' && !QUICK) { await sleep(500); await shot(page, `part-${p.id}-${k.id}`); }
      }
    }
  }
  await setXray(page, false);
  await fit(page);
  check('tap empty space → name hidden', await (async () => {
    await tapPart(page, 'seat');
    await setXray(page, false);
    await sleep(1000);
    const e = await V(page, 'probe', [null]);
    await page.mouse.click(e.x, e.y);
    await sleep(300);
    return (await label(page)) === '';
  })());
  check(`${results.parts.filter(p => p.ok).length}/${results.parts.length} names right (26 parts × 2 languages)`,
    results.parts.length === 52 && results.parts.every(p => p.ok));
  await context.close();
}

// 3. movements: one mid-movement screenshot per type + linked ones; all end exactly at rest ------
{
  const { context, page } = await newPage();
  await page.goto(BASE + '#car');
  await ready(page);
  await sleep(800);
  const MOVES = [
    { id: 'door', type: 'open', at: 1.4 },
    { id: 'hood', type: 'open (hood)', at: 1.4 },
    { id: 'mirror', type: 'fold', at: 0.8 },
    { id: 'wheel', type: 'spin', at: 0.9 },
    { id: 'headlight', type: 'lightOn', at: 1.0, light: 'BodyHeadlights' },
    { id: 'taillight', type: 'lightOn (red)', at: 1.0, light: 'BodyTaillights' },
    { id: 'turnsignal', type: 'blink', at: 0, light: 'BodyTurnsignalsRear' },
    { id: 'wiper', type: 'swing', at: 0.5 },
    { id: 'steering', type: 'steer (+ front wheels)', at: 1.0, also: 'WheelFront' },
    { id: 'engine', type: 'shake', at: 0.4 },
    { id: 'accelerator', type: 'press → wheels spin', at: 0.6, minMoving: 5 },
    { id: 'brake', type: 'press → taillights', at: 0.6, light: 'BodyTaillights' },
  ].filter(m => !QUICK || ['door', 'wheel', 'accelerator', 'brake', 'wiper'].includes(m.id));
  const SLOW = 0.35; // movements at 35 % speed so a picture can be taken mid-movement
  await V(page, 'speed', [SLOW]);
  for (const m of MOVES) {
    await settle(page, 30000);
    await setXray(page, false);
    await fit(page);
    const r = await tapPart(page, m.id);
    const t0 = Date.now();
    let maxErr = 0, maxMoving = 0, lightSeen = false, shotTaken = false;
    while (Date.now() - t0 < 30000) { // sample the whole movement
      const st = await page.evaluate(() => ({ n: KhamPha.viewer.moving(), e: KhamPha.viewer.restError(), l: KhamPha.viewer.lights() }));
      maxErr = Math.max(maxErr, st.e);
      maxMoving = Math.max(maxMoving, st.n);
      const lit = m.light && st.l.includes(m.light);
      lightSeen ||= lit;
      if (!shotTaken && (m.light ? lit : Date.now() - t0 >= m.at * 1000 / SLOW)) {
        shotTaken = true;
        if (!QUICK || m.id === 'door') await shot(page, `move-${m.id}`);
      }
      if (st.n === 0) break;
      await sleep(100);
    }
    await sleep(300);
    const after = await V(page, 'restError');
    const movedOk = (m.light ? lightSeen : maxErr > 0.002) && maxMoving >= (m.minMoving || 1);
    results.movements.push({ id: m.id, type: m.type, name: r?.label, xray: r?.xray, view: r?.view, maxMoving, maxOffset: maxErr, lightSeen, restErrorAfter: after });
    check(`${m.type}: ${m.id} plays`, r && movedOk, `${maxMoving} movement(s) at once, largest offset ${maxErr.toFixed(3)}${m.light ? ', light on: ' + lightSeen : ''}`);
    check(`${m.type}: ${m.id} ends exactly at the start pose`, after < 1e-6 && (await V(page, 'lights')).length === 0, `offset after ${after.toExponential(1)}`);
  }
  await V(page, 'speed', [1]);
  await fit(page);
  await shot(page, 'move-after-rest');

  // tapping again during a movement must not break it (slow motion, so the door is surely still moving)
  await setXray(page, false);
  await fit(page);
  await V(page, 'speed', [SLOW]);
  const d1 = await tapPart(page, 'door');
  await sleep(500);
  const before = await V(page, 'moving');
  const d2 = d1 && await tapPart(page, d1.unit);   // same door again, mid-movement
  await sleep(200);
  const w = await tapPart(page, 'wheel');          // something else, mid-movement
  await sleep(200);
  const during = await V(page, 'moving');
  await settle(page, 30000);
  await V(page, 'speed', [1]);
  await sleep(300);
  check('tap again during a movement: it keeps going and still ends at rest',
    d2?.label === 'Cửa xe' && w && during >= before && (await V(page, 'restError')) < 1e-6, `running ${before} → ${during}`);
  await context.close();
}

// 4. x-ray before/after, dark mode ------------------------------------------------------------
{
  const { context, page } = await newPage();
  await page.goto(BASE + '#car');
  await ready(page);
  await sleep(1200);
  await shot(page, 'xray-1-off', 'png');
  await setXray(page, true);
  await sleep(600);
  await shot(page, 'xray-2-on', 'png');
  const s = await tapPart(page, 'steering');
  await sleep(1500);
  await shot(page, 'xray-3-steering');
  check('x-ray: steering wheel tappable inside', s?.label === 'Vô lăng');
  await context.close();

  const { context: c2, page: p2 } = await newPage({ colorScheme: 'dark' });
  await p2.goto(BASE + '#car');
  await ready(p2);
  await sleep(800);
  await tapPart(p2, 'door');
  await sleep(1300);
  await shot(p2, 'dark');
  check('dark mode background #1F2226', await p2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toUpperCase() === '#1F2226'));
  await p2.click('#fen');
  await p2.reload();
  await ready(p2);
  check('language remembered after reload (UK)', (await p2.getAttribute('#fen', 'aria-pressed')) === 'true');
  check('back button → home', await (async () => { await p2.click('#back'); await sleep(300); return p2.isVisible('#home'); })());
  await c2.close();
}

// 5. offline: load once, go offline, reload ---------------------------------------------------
{
  const { context, page } = await newPage();
  await page.goto(BASE + '#car');
  await ready(page);
  const cached = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const want = await (await fetch('sw.js')).text();
    const n = (want.match(/const FILES = \[([\s\S]*?)\];/)[1].match(/'/g) || []).length / 2;
    for (let i = 0; i < 120; i++) { // wait for the precache + model cache
      const keys = await caches.keys();
      const c = keys.find(k => k.startsWith('kham-pha-') && k !== 'kham-pha-models');
      const models = (await (await caches.open('kham-pha-models')).keys()).length;
      if (c && (await (await caches.open(c)).keys()).length >= n && models) return { cache: c, files: n, models };
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  });
  check('service worker: shell precached + model kept', cached, cached ? `${cached.files} files in ${cached.cache}, ${cached.models} model` : 'timeout');
  await context.setOffline(true);
  const t0 = Date.now();
  await page.reload();
  await ready(page);
  results.offlineLoadMs = Date.now() - t0;
  await sleep(900);
  const r = await tapPart(page, 'wheel');
  await sleep(600);
  await shot(page, 'offline', 'png');
  check('offline reload → car loads and a tap still names the part', r?.label === 'Bánh xe', `${results.offlineLoadMs} ms`);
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
