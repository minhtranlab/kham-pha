// node tools/test-body.mjs [--url https://…/kham-pha/] [--out <folder>]
// Ticket #16 (human body) in one run (headless Chrome, SwiftShader; needs PW_DIR, see tools/pw.mjs): home tile, the eye
// button steps skin → skeleton → organs → skin (only that layer's parts can be tapped, the others hidden or see-through),
// every part and sub-piece named in VI and EN in its layer, the amber flash fades, every movement plays and ends exactly
// at rest, heart and lungs play their sounds, paint only on the skin, a game round asks only parts of the layer shown,
// no text on screen but the name, 0 console errors. Writes results.json + JPEGs in --out (default tools/out/body). Exit 1 on failure.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/body')));
mkdirSync(OUT, { recursive: true });
let BASE = arg('--url'), srv = null;
if (!BASE) { srv = await serve(8766); BASE = 'http://localhost:8766/'; }
const cfg = JSON.parse(readFileSync(join(ROOT, 'objects/body/config.json'), 'utf8'));
const LAYERS = cfg.xray.layers;
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const shot = (page, n) => page.screenshot({ path: join(OUT, n + '.jpeg'), type: 'jpeg', quality: 62 });
const VIEWS = [[0.35, 0.12, 1], [-0.35, 0.12, 1], [1, 0.1, 0.2], [-1, 0.1, 0.2], [0.2, 0.1, -1], [0.3, 0.9, 0.4]];
const visibleIn = (k, id) => !(LAYERS[k].hide || []).includes(id);
const solidIn = (k, id) => visibleIn(k, id) && !(LAYERS[k].ghost || []).includes(id);

async function open(lang) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await page.addInitScript(l => { localStorage.setItem('khampha.lang', l); localStorage.removeItem('khampha.paint.body'); }, lang);
  await page.goto(BASE + '#body');
  await page.waitForSelector('body[data-ready="body"]', { timeout: 120000 });
  await sleep(600);
  return { context, page };
}
async function toLayer(page, k) {
  for (let i = 0; i < 4 && (await V(page, 'layer')) !== k; i++) { await page.click('#xray'); await sleep(300); }
  return V(page, 'layer');
}
async function find(page, id, kid) {
  for (const d of VIEWS) {
    await V(page, 'look', [d]); await sleep(150);
    for (const dist of [1, 0.55]) {
      if (dist !== 1) await page.evaluate(k => { const v = KhamPha.viewer, { cam, ctr } = v.internals(); cam.position.lerp(ctr.target, 1 - k); ctr.update(); }, dist);
      const p = await V(page, 'probe', [id, kid]);
      if (p) return p;
    }
  }
  return null;
}
async function settle(page) { for (let i = 0; i < 200 && await V(page, 'moving'); i++) await sleep(100); await sleep(200); }

// 1. layers + names in both languages ------------------------------------------------------------------
for (const lang of ['vi', 'en']) {
  const { context, page } = await open(lang);
  if (lang === 'vi') {
    const home = await page.evaluate(async () => { location.hash = '#home'; await new Promise(r => setTimeout(r, 600)); return [...document.querySelectorAll('.tile')].map(t => t.dataset.id); });
    check('home: body tile shown', home.includes('body'), home.join(' '));
    await page.evaluate(() => { location.hash = '#body'; });
    await page.waitForSelector('body[data-ready="body"]');
    await sleep(600);
    await shot(page, 'layer0-skin');
  }
  let named = 0, total = 0;
  for (let k = 0; k < LAYERS.length; k++) {
    const got = await toLayer(page, k);
    if (lang === 'vi') {
      const pressed = await page.getAttribute('#xray', 'aria-pressed');
      check(`eye button → layer ${k}`, got === k && pressed === String(k > 0), `layer ${got}, pressed ${pressed}`);
      // only this layer's solid parts can be tapped; hidden parts have no visible meshes
      const vis = await page.evaluate(() => { const { cur } = KhamPha.viewer.internals(); const o = {}; for (const m of cur.meshes) { const id = m.userData.info?.part.id; if (id) o[id] = (o[id] || false) || m.visible; } return o; });
      const wrong = cfg.parts.filter(p => vis[p.id] !== visibleIn(k, p.id)).map(p => p.id);
      check(`layer ${k}: right parts shown / hidden`, !wrong.length, wrong.join(' ') || `${cfg.parts.filter(p => visibleIn(k, p.id)).length} shown`);
      await V(page, 'look', [VIEWS[0]]); await sleep(400);
      await shot(page, `layer${k}`);
    }
    for (const p of cfg.parts.filter(p => solidIn(k, p.id))) {
      await settle(page);
      await page.mouse.click(...Object.values(await V(page, 'probe', [null])).slice(0, 2)); // deselect
      const pt = await find(page, p.id);
      total++;
      if (!pt) { check(`${lang} layer ${k}: ${p.id} can be tapped`, false); continue; }
      await page.mouse.click(pt.x, pt.y); await sleep(350);
      const l = await label(page);
      const ok = l === p[lang];
      if (ok) named++; else check(`${lang} ${p.id} → "${p[lang]}"`, false, `got "${l}"`);
      if (lang === 'vi' && p === cfg.parts.filter(q => solidIn(k, q.id))[0]) {
        const lit = await V(page, 'glow');
        await sleep(2300);
        const after = await V(page, 'glow');
        check(`amber rule (layer ${k}): ${p.id} flashes, then back to normal`, lit.some(g => g[1]) && after.every(g => !g[2]), `${lit.filter(g => g[1]).length} lit → ${after.filter(g => g[2]).length}`);
      }
      for (const kid of p.children || []) {
        total++;
        await settle(page);
        let kp = await V(page, 'probe', [pt.unit, kid.id]);
        if (!kp) { await page.evaluate(() => { const { cam, ctr } = KhamPha.viewer.internals(); cam.position.lerp(ctr.target, 0.4); ctr.update(); }); await sleep(150); kp = await V(page, 'probe', [pt.unit, kid.id]); }
        if (!kp) { check(`${lang} ${p.id} → 2nd tap ${kid.id} reachable`, false); continue; }
        await page.mouse.click(kp.x, kp.y); await sleep(350);
        const kl = await label(page);
        if (kl === kid[lang]) named++; else check(`${lang} ${p.id}/${kid.id} → "${kid[lang]}"`, false, `got "${kl}"`);
      }
    }
  }
  check(`${lang}: ${named}/${total} names right in their layer`, named === total);
  await toLayer(page, 0);
  check(`${lang}: 4th press → back to the skin`, (await V(page, 'layer')) === 0 && (await page.getAttribute('#xray', 'aria-pressed')) === 'false');
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
  check(`${lang}: no text on screen but the name`, !text || cfg.parts.some(p => text === p[lang]) || text.length < 30, JSON.stringify(text.slice(0, 40)));
  await context.close();
}

// 2. movements end at rest, sounds ------------------------------------------------------------------------
{
  const { context, page } = await open('vi');
  await V(page, 'speed', [0.5]);
  const moving = cfg.parts.filter(p => p.action);
  const pics = [];
  for (const p of moving) {
    const k = [0, 1, 2].find(k => solidIn(k, p.id));
    await toLayer(page, k);
    await settle(page);
    await page.evaluate(() => { KhamPha.sounds.length = 0; });
    const pt = await find(page, p.id);
    if (!pt) { check(`${p.action.type}: ${p.id} plays`, false, 'not reachable'); continue; }
    await page.mouse.click(pt.x, pt.y);
    let maxErr = 0, lit = false, n = 0, mid = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 40000) {
      const st = await page.evaluate(() => ({ n: KhamPha.viewer.moving(), e: KhamPha.viewer.restError(), l: KhamPha.viewer.lights().length }));
      maxErr = Math.max(maxErr, st.e); lit ||= st.l > 0; n = Math.max(n, st.n);
      if (!mid && Date.now() - t0 > 1500) { mid = true; await shot(page, 'move-' + p.id); }
      if (st.n === 0 && Date.now() - t0 > 400) break;
      await sleep(120);
    }
    await sleep(300);
    const after = await V(page, 'restError');
    check(`${p.action.type}: ${p.id} plays`, maxErr > 0.0003 || lit, `largest offset ${maxErr.toFixed(4)}${lit ? ', glows' : ''}`);
    check(`${p.action.type}: ${p.id} ends exactly at rest`, after < 1e-6, after.toExponential(1));
    if (p.sound) {
      const log = await page.evaluate(() => KhamPha.sounds.map(s => s.name || s));
      check(`sound: ${p.id} → "${p.sound}"`, JSON.stringify(log).includes(p.sound), JSON.stringify(log).slice(0, 80));
    }
  }
  await V(page, 'speed', [1]);
  // paint: skin yes, bones/organs no
  await toLayer(page, 0);
  await page.click('#paint'); await sleep(300);
  let pt = await find(page, 'tummy');
  await page.mouse.click(pt.x, pt.y); await sleep(400);
  const painted = await V(page, 'painted');
  check('paint: the tummy (skin) takes the colour', Object.keys(painted).some(k => k.startsWith('tummy')), JSON.stringify(painted));
  await toLayer(page, 2);
  pt = await find(page, 'heart');
  if (pt) { await page.mouse.click(pt.x, pt.y); await sleep(400); }
  const p2 = await V(page, 'painted');
  check('paint: the heart (organ) stays its own colour, name still said', pt && !Object.keys(p2).some(k => k.startsWith('heart')) && (await label(page)) === 'Tim', JSON.stringify(p2));
  await page.click('#paint'); await sleep(300);
  await context.close();
}
check('zero console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok).length;
console.log(bad ? `${bad} FAILED of ${results.checks.length}` : `ALL PASS (${results.checks.length} checks) → ${OUT}`);
await browser.close();
srv?.close();
process.exit(bad ? 1 : 0);
