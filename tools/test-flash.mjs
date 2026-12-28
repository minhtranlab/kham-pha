// node tools/test-flash.mjs [--url https://…/kham-pha/] [--out <folder>] [--quick]
// Ticket #9 checks in one run (headless Chrome, SwiftShader; needs PW_DIR, see tools/pw.mjs):
//  1. frame strips of the amber flash (t = 0.3 / 1.5 / 2.5 s) on car windshield, car door, dino beak, dino skull
//     + the flash timed live (when it shows, when it is gone)
//  2. every dinosaur part and sub-piece, skin and skeleton: flash present, then gone (contact sheets)
//  3. solar system: camera identical after tapping 5 bodies, orbits keep moving under the name, Mercury and the
//     Moon tapped while moving, 10/10 names (+ sub-pieces) in both languages, no amber
//  4. car + rover regression: 5 parts each, name + flash + back to rest
// Writes results.json + JPEG sheets in --out (default tools/out/flash/). Exit 1 if anything failed.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/flash')));
const QUICK = process.argv.includes('--quick');
const PARTS = new Set((arg('--parts', '1,2,3,4')).split(',')); // which of the 4 sections to run
let BASE = arg('--url');
if (!BASE) { const port = +process.env.PORT || 8766; await serve(port); BASE = `http://localhost:${port}/`; }
mkdirSync(OUT, { recursive: true });
const cfgOf = id => JSON.parse(readFileSync(join(ROOT, `objects/${id}/config.json`), 'utf8'));
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();

async function open(id, inside = false) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await page.goto(BASE + '#' + id);
  await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
  await sleep(600);
  if (inside) { await page.click('#xray'); await sleep(300); while (await V(page, 'fading')) await sleep(100); }
  return { context, page };
}
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const grab = async (page, clip) => (await page.screenshot({ type: 'jpeg', quality: 70, ...(clip ? { clip } : {}) })).toString('base64');
async function settle(page, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms && ((await V(page, 'moving')) > 0 || await V(page, 'gliding'))) await sleep(150); }
async function sheet(page, name, items, cols = 4, scale = 0.5) {
  if (!items.length) return;
  const b64 = await page.evaluate(async ({ items, cols, scale }) => {
    const imgs = [];
    for (const it of items) { const im = new Image(); im.src = 'data:image/jpeg;base64,' + it.b64; await im.decode(); imgs.push(im); }
    const w = Math.round(imgs[0].width * scale), h = Math.round(imgs[0].height * scale), rows = Math.ceil(imgs.length / cols);
    const cv = new OffscreenCanvas(w * cols, h * rows), x = cv.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
    imgs.forEach((im, i) => {
      const X = (i % cols) * w, Y = Math.floor(i / cols) * h;
      x.drawImage(im, X, Y, w, h); x.strokeStyle = '#888'; x.strokeRect(X, Y, w, h);
      x.font = 'bold 18px sans-serif'; x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(X + 2, Y + 2, x.measureText(items[i].label).width + 14, 30); x.fillStyle = items[i].ok === false ? '#d00' : '#000'; x.fillText(items[i].label, X + 8, Y + 24);
    });
    const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.72 }); const a = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const v of a) s += String.fromCharCode(v); return btoa(s);
  }, { items, cols, scale });
  writeFileSync(join(OUT, `${name}.jpeg`), Buffer.from(b64, 'base64'));
}
const VIEWS = [null, [0.3, 0.5, -1], [1, 0.35, 0], [-1, 0.35, 0.3], [0.01, 1, 0.3], [0.4, -1, 0.3], [0.05, 0.35, -1]];
// tap part `id` (or sub-piece `kid` of unit `id`), turning the object if needed; x-ray (ghost shell) as a last try
async function tap(page, id, kid, xray = false) {
  for (const xr of xray ? [false, true] : [false]) {
    if (xr && (await page.getAttribute('#xray', 'aria-pressed')) !== 'true') { await page.click('#xray'); await sleep(200); }
    for (const d of VIEWS) {
      if (d) { await V(page, 'look', [d]); await sleep(150); }
      const p = await V(page, 'probe', [id, kid]);
      if (p) { await page.mouse.click(p.x, p.y); await sleep(200); return { ...p, label: await label(page) }; }
    }
  }
  return null;
}
const lit = g => g.length > 0 && g.every(([, v, o]) => v && o > 0.05);
const dark = g => g.every(([, v]) => !v);
async function flashCheck(page, name) { // held at 0.8 s (lit) and at 2.2 s (gone), live afterwards
  await V(page, 'flashAt', [0.8]); await sleep(120);
  const g1 = await V(page, 'glow'), img = await grab(page);
  await V(page, 'flashAt', [2.2]); await sleep(120);
  const g2 = await V(page, 'glow');
  await V(page, 'flashAt', [null]);
  return { name, on: lit(g1), off: dark(g2), meshes: g1.length, img };
}

// 1. frame strips + live timing -------------------------------------------------------------------------
if (PARTS.has('1')) {
  const targets = [['car', 'windshield', false], ['car', 'door', false], ['dino', 'beak', false], ['dino', 'skull', true]];
  const strips = [];
  results.timing = [];
  for (const [obj, id, inside] of targets) {
    const { context, page } = await open(obj, inside);
    const r = await tap(page, id, null, obj === 'car');
    await settle(page);
    // live: sample the overlay after a fresh tap on the same spot
    await V(page, 'freeze', [null]);
    const p = await V(page, 'probe', [r?.unit || id]);
    const e = await V(page, 'probe', [null]); if (e) { await page.mouse.click(e.x, e.y); await sleep(300); } // deselect first
    // sampled in the page, every frame, from the moment the tap selected the part (SwiftShader is slow:
    // the browser clock is what the child would see)
    await page.evaluate(() => {
      const v = KhamPha.viewer, out = window.__flash = [];
      let t0 = null;
      const step = now => {
        if (t0 == null && v.selected()) t0 = now;
        if (t0 != null) out.push([Math.round(now - t0), v.glow().every(([, on, o]) => on && o > 0.05) && v.glow().length > 0]);
        if (t0 == null || now - t0 < 3200) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await V(page, 'freeze', [null]);
    if (p) await page.mouse.click(p.x, p.y);
    await page.waitForFunction(() => window.__flash.length && window.__flash.at(-1)[0] >= 3000, null, { timeout: 60000 });
    const samples = await page.evaluate(() => window.__flash);
    const firstOn = samples.find(s => s[1])?.[0], lastOn = [...samples].reverse().find(s => s[1])?.[0];
    const offAt = samples.find(s => s[0] > (lastOn ?? 0) && !s[1])?.[0];
    results.timing.push({ obj, id, firstOnMs: firstOn, lastOnMs: lastOn, offAtMs: offAt });
    check(`flash timing ${obj}/${id}: shows, then gone by ~2 s (still selected)`, firstOn != null && lastOn < 2000 && offAt != null && !!(await V(page, 'selected')),
      `on at ${firstOn} ms, last seen ${lastOn} ms, gone in the next frame at ${offAt} ms (SwiftShader frames are slow)`);
    await settle(page);
    // frozen frames: movement and flash held at the same t
    const box = await page.evaluate(unit => { const { cur, cam, THREE } = KhamPha.viewer.internals(); const b = cur.data.get(unit).box; const c = b.getCenter(new THREE.Vector3()).project(cam); return [(c.x + 1) / 2 * 1180, (1 - c.y) / 2 * 820]; }, r?.unit || id);
    const W = 520, H = 420, clip = { x: Math.max(0, Math.min(1180 - W, box[0] - W / 2)), y: Math.max(0, Math.min(820 - H, box[1] - H / 2)), width: W, height: H };
    for (const t of [0.3, 1.5, 2.5]) {
      await V(page, 'freeze', [r?.unit || id, t]);
      await V(page, 'flashAt', [t]);
      await sleep(250);
      const g = await V(page, 'glow');
      strips.push({ b64: await grab(page, clip), label: `${r?.label} · t = ${t} s · ${lit(g) ? 'vàng' : 'bình thường'}`, ok: t < 2 ? lit(g) : dark(g) });
    }
    await V(page, 'flashAt', [null]); await V(page, 'freeze', [null]);
    check(`flash frames ${obj}/${id}: lit at 0.3 + 1.5 s, normal at 2.5 s`, strips.slice(-3).every(s => s.ok), r?.label);
    if (obj === targets.at(-1)[0] || true) await sheet(page, `flash-${obj}-${id}`, strips.slice(-3), 3, 1);
    if (strips.length === 12) await sheet(page, 'flash-strips', strips, 3, 0.62);
    await context.close();
  }
}

// 2. every dinosaur part and sub-piece, both views ---------------------------------------------------------
for (const inside of PARTS.has('2') ? [false, true] : []) {
  const cfg = cfgOf('dino'), parts = inside ? cfg.xray.variant.parts : cfg.parts;
  const { context, page } = await open('dino', inside);
  const tiles = [];
  let n = 0, good = 0;
  for (const p of parts) {
    await page.click('#fit'); await sleep(200); await settle(page);
    const r = await tap(page, p.id);
    const f = r && r.label === p.vi ? await flashCheck(page, p.vi) : null;
    n++; if (f?.on && f.off) good++;
    if (!f?.on || !f?.off) check(`dino${inside ? ' skeleton' : ''} ${p.id}: flash then normal`, false, r ? `"${r.label}" on=${f?.on} off=${f?.off}` : 'not tapped');
    tiles.push({ b64: f?.img || await grab(page), label: p.vi, ok: !!(f?.on && f.off) });
    await settle(page);
    for (const k of p.children || []) {
      const sel = await V(page, 'selected');
      if (sel?.id !== p.id) await tap(page, p.id);
      await settle(page);
      const s2 = await V(page, 'selected');
      const r2 = s2 && await tap(page, s2.unit, k.id);
      const f2 = r2 && r2.label === k.vi ? await flashCheck(page, k.vi) : null;
      n++; if (f2?.on && f2.off) good++;
      if (!f2?.on || !f2?.off) check(`dino${inside ? ' skeleton' : ''} ${p.id}/${k.id}: flash then normal`, false, r2 ? `"${r2.label}"` : 'not tapped');
      tiles.push({ b64: f2?.img || await grab(page), label: `${p.vi} → ${k.vi}`, ok: !!(f2?.on && f2.off) });
    }
  }
  check(`dino ${inside ? 'skeleton' : 'skin'}: every part + sub-piece flashes, then back to normal`, good === n, `${good}/${n}`);
  await sheet(page, `dino-${inside ? 'xuong' : 'da'}-flash`, tiles, 4, 0.4);
  await context.close();
}

// 3. solar system ---------------------------------------------------------------------------------------------
if (PARTS.has('3')) {
  const cfg = cfgOf('solar');
  const { context, page } = await open('solar');
  const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  const cam0 = await V(page, 'camera');
  const pics = [];
  let camOk = true, moveOk = true, amberOk = true;
  for (const id of ['sun', 'earth', 'jupiter', 'saturn', 'mars']) {
    const p = await V(page, 'probe', [id]);
    const o0 = await V(page, 'orbits');
    if (p) await page.mouse.click(p.x, p.y);
    await sleep(700);
    const name = await label(page), o1 = await V(page, 'orbits');
    await sleep(700);
    const o2 = await V(page, 'orbits'), cam = await V(page, 'camera');
    const moving = Object.keys(o0).every(k => o1[k].a > o0[k].a && o2[k].a > o1[k].a);
    camOk &&= same(cam0, cam) && !(await V(page, 'gliding'));
    moveOk &&= moving;
    amberOk &&= dark(await V(page, 'glow'));
    pics.push({ b64: await grab(page), label: `${name} (${(o2[id + '_orbit']?.a ?? o2[id + '_spin'].a).toFixed(1)}°)`, ok: !!p && moving });
  }
  check('solar: camera identical before/after tapping 5 bodies', camOk, cam0.join(','));
  check('solar: all orbits + spins keep moving while the name shows', moveOk);
  check('solar: no amber', amberOk);
  // small moving bodies: wait between tries so they are somewhere else each time
  for (const id of ['mercury', 'moon']) {
    let hits = 0;
    for (let i = 0; i < 3; i++) { const p = await V(page, 'probe', [id]); if (p) { await page.mouse.click(p.x, p.y); await sleep(300); if (await label(page) === cfg.parts.find(q => q.id === id).vi) hits++; } await sleep(1500); }
    check(`solar: ${id} tapped while moving`, hits === 3, `${hits}/3`);
  }
  // names in both languages; sub-pieces by a second tap
  const names = [];
  for (const lang of ['vi', 'en']) {
    await page.click(lang === 'vi' ? '#fvi' : '#fen');
    for (const p of cfg.parts) {
      await V(page, 'look', [cfg.view.dir]);
      const r = await tap(page, p.id);
      names.push(r?.label === p[lang]);
      for (const k of p.children || []) {
        await sleep(200);
        // zoom on the body (by hand, like the child) so the sub-piece is big enough to aim at
        await page.evaluate(id => { const { cur, cam, ctr, THREE } = KhamPha.viewer.internals(); const m = cur.data.get(id).meshes[0], c = m.getWorldPosition(new THREE.Vector3()); ctr.target.copy(c); cam.position.copy(c).add(new THREE.Vector3(0.6, 0.5, 1).normalize().multiplyScalar(6)); ctr.update(); }, p.id);
        await sleep(200);
        let r2 = null;
        for (let i = 0; i < 12 && !r2; i++) { r2 = await V(page, 'probe', [p.id, k.id]); if (!r2) { await V(page, 'speed', [8]); await sleep(400); await V(page, 'speed', [1]); } }
        let got = null;
        if (r2) { await page.mouse.click(r2.x, r2.y); await sleep(250); got = await label(page); }
        names.push(got === k[lang]);
        if (got !== k[lang]) check(`solar ${lang} ${p.id}/${k.id}`, false, `got "${got}"`);
        if (lang === 'vi') pics.push({ b64: await grab(page), label: got || k.vi, ok: got === k.vi });
      }
    }
  }
  check('solar: names right in both languages', names.every(Boolean), `${names.filter(Boolean).length}/${names.length}`);
  await page.click('#fvi');
  await V(page, 'look', [cfg.view.dir]); await sleep(400);
  pics.unshift({ b64: await grab(page), label: 'góc nhìn mở đầu' });
  await sheet(page, 'solar', pics, 3, 0.5);
  await context.close();
}

// 4. car + rover regression --------------------------------------------------------------------------------------
for (const [obj, ids] of !PARTS.has('4') ? [] : [['car', ['door', 'wheel', 'windshield', 'steering', 'headlight']], ['rover', ['mast', 'wheel', 'arm', 'helicopter', 'body']]]) {
  const cfg = cfgOf(obj);
  const { context, page } = await open(obj);
  const tiles = [];
  for (const id of ids.filter(id => cfg.parts.some(p => p.id === id)).slice(0, 5)) {
    const part = cfg.parts.find(p => p.id === id);
    await settle(page);
    if ((await page.getAttribute('#xray', 'aria-pressed')) === 'true') { await page.click('#xray'); await sleep(200); }
    await page.click('#fit'); await sleep(200); await settle(page);
    const r = await tap(page, id, null, !!cfg.xray);
    const f = r && await flashCheck(page, part.vi);
    await settle(page, 30000); await sleep(300);
    const rest = await V(page, 'restError');
    check(`${obj} ${id}: "${part.vi}", flash then normal, back at rest`, r?.label === part.vi && f.on && f.off && rest < 1e-6, `"${r?.label}", rest offset ${rest?.toExponential(1)}`);
    tiles.push({ b64: f?.img || await grab(page), label: part.vi, ok: !!(f?.on && f.off) });
  }
  await sheet(page, `${obj}-regression`, tiles, 5, 0.4);
  await context.close();
}

const errs = results.errors.filter(e => !/GL Driver Message|GPU stall/.test(e));
check('zero console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok);
console.log(bad.length ? `${bad.length} FAILED of ${results.checks.length}` : `ALL PASS (${results.checks.length} checks) → ${OUT}`);
await browser.close();
process.exit(bad.length ? 1 : 0);
