// node tools/test.mjs [--obj car|rover] [--url https://…/kham-pha/] [--out <folder>] [--inside] [--quick] [--only names,moves,special,camera,swap,orbits,xray,offline,first,prefetch]
// Headless Chrome (SwiftShader) test of one object in the app. Without --url it serves the repo on localhost.
// Saves screenshots + results.json in --out (default tools/out/<obj>/). --quick: fewer screenshots and
// movement checks (for the live run). Needs PW_DIR (see tools/pw.mjs). Exit code 1 if anything failed.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OBJ = arg('--obj', 'car');
const OUT = resolve(arg('--out', join(ROOT, 'tools/out', OBJ)));
const QUICK = process.argv.includes('--quick');
const ONLY = arg('--only') ? new Set(arg('--only').split(',')) : null;
const run = s => !ONLY || ONLY.has(s);
let BASE = arg('--url');
let srv = null;
if (!BASE) { const port = +process.env.PORT || 8765; srv = await serve(port); BASE = `http://localhost:${port}/`; }
const BASE_PATH = new URL(BASE).pathname;
mkdirSync(OUT, { recursive: true });

const cfg = JSON.parse(readFileSync(join(ROOT, `objects/${OBJ}/config.json`), 'utf8'));
const OBJECTS = JSON.parse(/const OBJECTS = (\[[^\]]*\])/.exec(readFileSync(join(ROOT, 'js/app.js'), 'utf8'))[1].replace(/'/g, '"'));
// an object with an inside model (xray.variant): --inside tests that side (eye button pressed after loading)
const SWAP = cfg.xray?.variant || null;
const INSIDE = process.argv.includes('--inside') && !!SWAP;
if (INSIDE) cfg.parts = SWAP.parts;
const SEE = !!cfg.xray && !SWAP; // x-ray that ghosts a shell: a help to reach parts inside
const moves = a => !!(a && a.type && a.type !== 'glow');
const FLASH = cfg.flash !== false; // #9: short amber flash on every tap (not on the solar system)
const GLIDE = cfg.glide !== false; // #9: false = a tap never moves the camera
const VIEW = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 }; // iPad Air landscape
const results = { obj: OBJ + (INSIDE ? ' (inside)' : ''), base: BASE, date: new Date().toISOString(), checks: [], errors: [], parts: [], movements: [], glow: [] };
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
const ready = async (page, id = OBJ) => {
  await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
  if (INSIDE && id === OBJ) { await page.click('#xray'); await sleep(200); while (await page.evaluate(() => KhamPha.viewer.fading())) await sleep(100); }
};
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const shot = (page, name, type = 'jpeg') => page.screenshot({ path: join(OUT, `${name}.${type}`), type, ...(type === 'jpeg' ? { quality: 62 } : {}) });
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);

async function setXray(page, on) {
  if (!SEE) return;
  const cur = await page.getAttribute('#xray', 'aria-pressed');
  if ((cur === 'true') !== on) { await page.click('#xray'); await sleep(150); }
}
async function glided(page, ms = 4000) { // wait until the camera glide has ended
  const t0 = Date.now();
  await sleep(100);
  while (Date.now() - t0 < ms && await V(page, 'gliding')) await sleep(100);
}
async function fit(page) { await page.click('#fit'); await glided(page); }
async function settle(page, ms = 9000) { // wait until no movement is running and the camera has stopped
  const t0 = Date.now();
  while (Date.now() - t0 < ms && ((await V(page, 'moving')) > 0 || await V(page, 'gliding'))) await sleep(150);
}

// Tile several screenshots (buffers) into one labelled sheet, in the page (no image library needed).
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
      x.font = 'bold 20px sans-serif'; x.fillStyle = items[i].ok === false ? '#d00' : '#000'; x.fillText(items[i].label, X + 10, Y + 28);
    });
    const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.7 }); const a = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const v of a) s += String.fromCharCode(v); return btoa(s);
  }, { items, cols, scale });
  writeFileSync(join(OUT, `${name}.jpeg`), Buffer.from(b64, 'base64'));
}
const grab = async page => (await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64');

// Tap like a finger would: from the current view, else turned to the back / side / top / below (as a
// child would turn the object), and with x-ray only when the part cannot be reached from outside.
// Returns { label, xray, view, unit } or null when no point on screen hits the part.
const VIEWS = { back: [0.3, 0.5, -1], side: [1, 0.35, 0], other: [-1, 0.35, 0.3], top: [0.01, 1, 0.3], below: [0.4, -1, 0.3] };
async function tapPart(page, id, kid) {
  let view = 'front', p = await V(page, 'probe', [id, kid]);
  if (kid) { // a sub-piece: turn the object (x-ray stays as it is) until it shows
    for (const [n, d] of Object.entries({ ...VIEWS, driver: [0.05, 0.35, -1] })) {
      if (p) break;
      await V(page, 'look', [d]);
      await sleep(200);
      view = n;
      p = await V(page, 'probe', [id, kid]);
    }
  } else {
    for (const xr of SEE ? [false, true] : [false]) {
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
  return { label: await label(page), xray: cfg.xray ? (await page.getAttribute('#xray', 'aria-pressed')) === 'true' : false, view, unit: p.unit };
}

// 1. first open on a fresh profile: home, object, model downloaded once ---------------------------
if (run('first')) {
  const { context, page } = await newPage();
  const modelRequests = [];
  context.on('request', r => { if (new RegExp(`objects/${OBJ}/model\\.glb`).test(r.url())) modelRequests.push({ url: r.url(), sw: !!r.serviceWorker() }); });
  const t0 = Date.now();
  await page.goto(BASE + '#home');
  await page.waitForFunction(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0));
  await sleep(500);
  await shot(page, '01-home', 'png');
  check(`home: ${OBJECTS.length} tile(s), no text on screen`, await page.evaluate(n => document.querySelectorAll('.tile').length === n && document.body.innerText.trim() === '', OBJECTS.length));
  await page.click(`.tile[data-id="${OBJ}"]`);
  await ready(page);
  results.coldLoadMs = Date.now() - t0;
  await sleep(1200);
  await shot(page, `02-${OBJ}`, 'png');
  check(`${OBJ} loads`, true, `cold load ${results.coldLoadMs} ms`);
  check(`x-ray button ${cfg.xray ? 'shown' : 'hidden (no xray in config)'}`, (await page.isVisible('#xray')) === !!cfg.xray);
  const kept = await page.evaluate(async obj => {
    for (let i = 0; i < 60; i++) {
      const keys = (await (await caches.open('kham-pha-models')).keys()).map(r => r.url);
      if (keys.some(u => u.includes(`objects/${obj}/`))) return keys.map(u => u.split('/').slice(-3).join('/'));
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  }, OBJ);
  check('model kept in the model cache after first open', kept, kept ? kept.join(', ') : 'not cached');
  await page.reload();
  await ready(page);
  await sleep(500);
  const serverHits = srv ? srv.hits.get(BASE_PATH + `objects/${OBJ}/model.glb`) || 0 : null;
  results.modelRequests = modelRequests;
  check('first open + reload: model downloaded once',
    srv ? serverHits === 1 : modelRequests.filter(r => r.sw).length <= 1,
    srv ? `server saw ${serverHits} request(s) for model.glb` : `service-worker network requests: ${modelRequests.filter(r => r.sw).length}`);
  await context.close();
}

// 2. every part, both languages (children by second tap, inside parts through x-ray); amber rule ----
if (run('names')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(800);
  const amber = [];
  let want = 0;
  for (const lang of ['vi', 'en']) {
    await page.click(lang === 'vi' ? '#fvi' : '#fen');
    for (const p of cfg.parts) {
      want++;
      await setXray(page, false);
      await fit(page);
      await settle(page);
      const r = await tapPart(page, p.id);
      const got = r?.label ?? null;
      results.parts.push({ lang, id: p.id, want: p[lang], got, xray: r?.xray || false, view: r?.view, ok: got === p[lang] });
      check(`${lang} ${p.id} → "${p[lang]}"`, got === p[lang], got === p[lang] ? [r.view !== 'front' ? r.view + ' view' : '', r.xray ? 'x-ray' : ''].filter(Boolean).join(', ') : `got "${got}"`);
      if (lang === 'vi') {
        // amber rule (#9): every tap flashes amber ~1.9 s (moving parts too), then the part looks normal again
        await V(page, 'flashAt', [0.8]);
        await sleep(150);
        const g = await V(page, 'glow');
        const lit = g.length > 0 && g.every(([, v, o]) => v && o > 0.05);
        if (FLASH) amber.push({ b64: await grab(page), label: p.vi, ok: lit });
        await V(page, 'flashAt', [2.2]);
        await sleep(150);
        const gone = (await V(page, 'glow')).every(([, v]) => !v);
        await V(page, 'flashAt', [null]);
        const ok = FLASH ? lit && gone : g.every(([, v]) => !v);
        results.glow.push({ id: p.id, moves: moves(p.action), glow: g.slice(0, 4), gone, ok });
        check(`amber rule: ${p.id} ${FLASH ? 'flashes, then back to normal' : 'no amber on this object'}`, ok, `${g.filter(x => x[1]).length}/${g.length} meshes lit, after: ${gone ? 'normal' : 'still lit'}`);
      }
      for (const k of p.children || []) {
        want++;
        // first tap on the part, then a second tap on its sub-piece within the SAME unit
        await setXray(page, false);
        await fit(page);
        await settle(page); // a long movement of the first tap (a ladder) must be over before aiming again
        const first = await tapPart(page, p.id);
        await sleep(1000);
        await settle(page); // a door must have closed again before aiming at its handle
        const sel = await V(page, 'selected');
        const r2 = sel && await tapPart(page, sel.unit, k.id);
        const got2 = r2?.label ?? null;
        results.parts.push({ lang, id: `${p.id}/${k.id}`, want: k[lang], got: got2, first: first?.label, ok: got2 === k[lang] });
        check(`${lang} ${p.id} → 2nd tap ${k.id} → "${k[lang]}"`, got2 === k[lang], got2 === k[lang] ? '' : `got "${got2}" (first "${first?.label}")`);
        if (lang === 'vi') {
          await V(page, 'flashAt', [0.8]);
          await sleep(150);
          const g = await V(page, 'glow');
          const lit = g.length > 0 && g.every(([, v, o]) => v && o > 0.05);
          if (FLASH) amber.push({ b64: await grab(page), label: `${p.vi} → ${k.vi}`, ok: lit });
          await V(page, 'flashAt', [2.2]);
          await sleep(150);
          const gone = (await V(page, 'glow')).every(([, v]) => !v);
          await V(page, 'flashAt', [null]);
          const ok = FLASH ? lit && gone : g.every(([, v]) => !v);
          results.glow.push({ id: `${p.id}/${k.id}`, moves: false, glow: g.slice(0, 4), gone, ok });
          check(`amber rule: ${p.id}/${k.id} (sub-piece) ${FLASH ? 'flashes, then back to normal' : 'no amber'}`, ok, `${g.filter(x => x[1]).length}/${g.length} meshes lit`);
        }
      }
    }
  }
  await sheet(page, 'amber-sheet', amber);
  await setXray(page, false);
  await fit(page);
  check('tap empty space → name hidden', await (async () => {
    await tapPart(page, cfg.parts.find(p => !moves(p.action))?.id || cfg.parts[0].id);
    await setXray(page, false);
    await sleep(1000);
    const e = await V(page, 'probe', [null]);
    await page.mouse.click(e.x, e.y);
    await sleep(300);
    return (await label(page)) === '';
  })());
  check(`${results.parts.filter(p => p.ok).length}/${results.parts.length} names right (${want / 2} items × 2 languages)`,
    results.parts.length === want && results.parts.every(p => p.ok));
  await context.close();
}

// 3. movements: one mid-movement + one rest screenshot per movement; all end exactly at rest ----------
const MOVES = {
  car: [
    { id: 'door', type: 'open', at: 1.4 },
    { id: 'hood', type: 'open (hood)', at: 1.4 },
    { id: 'mirror', type: 'fold', at: 0.8 },
    { id: 'wheel', type: 'spin', at: 0.9 },
    { id: 'headlight', type: 'lightOn', at: 1.0, light: 'BodyHeadlights' },
    { id: 'taillight', type: 'lightOn (red)', at: 1.0, light: 'BodyTaillights' },
    { id: 'turnsignal', type: 'blink', at: 0, light: 'BodyTurnsignalsRear' },
    { id: 'wiper', type: 'swing', at: 0.5 },
    { id: 'steering', type: 'steer (+ front wheels)', at: 0.8 },
    { id: 'engine', type: 'shake', at: 0.4 },
    { id: 'accelerator', type: 'press → wheels spin', at: 0.6, minMoving: 5 },
    { id: 'brake', type: 'press → taillights', at: 0.6, light: 'BodyTaillights' },
  ],
  rover: [
    { id: 'wheel', type: 'spin (6 wheels)', at: 1.0 },
    { id: 'suspension', type: 'bounce', at: 0.45 },
    { id: 'mast', type: 'clip (NASA: mast down, then up again)', at: 3.5 },
    { id: 'head', type: 'turn', at: 1.2 },
    { id: 'arm', type: 'clip (NASA: arm out)', at: 4.0 },
    { id: 'turret', type: 'turn', at: 0.75 },
    { id: 'power', type: 'pulse', at: 0.5, light: 'Cube009' },
    { id: 'bigantenna', type: 'open (tilt)', at: 1.2 },
    { id: 'smallantenna', type: 'turn (wiggle)', at: 0.3 },
    { id: 'hazcams', type: 'group: covers open', at: 1.2, minMoving: 3 },
    { id: 'helicopter', type: 'lift + rotors spin', at: 2.0, minMoving: 3 },
  ],
  dino: [
    { id: 'head', type: 'swing (nod)', at: 0.7 },
    { id: 'horns', type: 'open (charge: neck + head dip)', at: 0.9, minMoving: 2 },
    { id: 'beak', type: 'turn (jaw)', at: 0.4 },
    { id: 'belly', type: 'morph (breathing)', at: 1.1 },
    { id: 'frontleg', type: 'open (step)', at: 0.8, minMoving: 2 },
    { id: 'backleg', type: 'open (step)', at: 0.8, minMoving: 2 },
    { id: 'tail', type: 'turn (sway)', at: 0.6 },
  ],
  solar: [], // #9: a tap only names the body (it keeps travelling and spinning)
  shuttle: [ // #15
    { id: 'booster', type: 'move: boosters fall away, then the tank', at: 3.2, minMoving: 3 },
    { id: 'tank', type: 'move: tank separates (boosters first)', at: 3.2, minMoving: 3 },
    { id: 'engines', type: 'flame (3 main engines)', at: 1.5 },
    { id: 'body', type: 'flame (5 engines) + the stack lifts', at: 1.8, minMoving: 2 },
    { id: 'bay', type: 'open (both cargo bay doors)', at: 1.6, minMoving: 2 },
    { id: 'heat', type: 'pulse (glows like re-entry)', at: 0.5, light: 'orb_heat' },
  ],
  firetruck: [ // #17
    { id: 'ladder', type: 'open + move + turn: ladder up, sections out, turntable turns, all back', at: 3.6, minMoving: 6 },
    { id: 'cannon', type: 'flame (water jet) + ladder up', at: 2.6, minMoving: 3 },
    { id: 'turntable', type: 'turn (+ ladder up a little)', at: 2.6, minMoving: 3 },
    { id: 'fan', type: 'spin (smoke fan)', at: 1.0 },
    { id: 'outrigger', type: 'move: 4 outriggers out, legs down', at: 1.9, minMoving: 5 },
    { id: 'locker', type: 'roll (roller shutter up)', at: 1.5 },
    { id: 'door', type: 'open', at: 1.4 },
    { id: 'mirror', type: 'fold', at: 0.8 },
    { id: 'wheel', type: 'spin (all 4 wheel sets)', at: 0.9, minMoving: 4 },
    { id: 'siren', type: 'blink (blue)', at: 0, light: 'beacon' },
    { id: 'headlight', type: 'lightOn', at: 1.0, light: 'headlight_' },
  ],
  'dino/inside': [
    { id: 'skull', type: 'clip (roar)', at: 3.6 },
    { id: 'beak', type: 'swing (jaw)', at: 0.4 },
    { id: 'tail', type: 'turn (sway)', at: 0.6 },
  ],
}[OBJ + (INSIDE ? '/inside' : '')] || [];
if (run('moves')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(800);
  const list = MOVES.filter(m => !QUICK || ['door', 'wheel', 'accelerator', 'brake', 'wiper', 'mast', 'arm', 'helicopter', 'hazcams'].includes(m.id));
  const SLOW = 0.35; // movements at 35 % speed so a picture can be taken mid-movement
  const pics = [];
  await V(page, 'speed', [SLOW]);
  for (const m of list) {
    await settle(page, 30000);
    await setXray(page, false);
    await fit(page);
    if (m.view) { await V(page, 'look', [m.view]); await sleep(200); }
    const r = await tapPart(page, m.id);
    const t0 = Date.now();
    let maxErr = 0, maxMoving = 0, lightSeen = false, mid = null;
    while (Date.now() - t0 < 60000) { // sample the whole movement
      const st = await page.evaluate(() => ({ n: KhamPha.viewer.moving(), e: KhamPha.viewer.restError(), l: KhamPha.viewer.lights() }));
      maxErr = Math.max(maxErr, st.e);
      maxMoving = Math.max(maxMoving, st.n);
      const lit = m.light ? st.l.some(n => n.includes(m.light)) : st.l.length > 0;
      lightSeen ||= lit;
      if (!mid && (m.light ? lit : Date.now() - t0 >= m.at * 1000 / SLOW)) mid = await grab(page);
      if (st.n === 0) break;
      await sleep(100);
    }
    await sleep(300);
    const after = await V(page, 'restError');
    const movedOk = (m.light ? lightSeen : (maxErr > 0.0002 || lightSeen)) && maxMoving >= (m.minMoving || 1);
    results.movements.push({ id: m.id, type: m.type, name: r?.label, xray: r?.xray, view: r?.view, maxMoving, maxOffset: maxErr, lightSeen, restErrorAfter: after });
    check(`${m.type}: ${m.id} plays`, r && movedOk, `${maxMoving} movement(s) at once, largest offset ${maxErr.toFixed(3)}${m.light ? ', light on: ' + lightSeen : ''}`);
    check(`${m.type}: ${m.id} ends exactly at the start pose`, after < 1e-6 && (await V(page, 'lights')).length === 0, `offset after ${after.toExponential(1)}`);
    if (mid) pics.push({ b64: mid, label: `${r?.label || m.id}: giữa cử động` });
    pics.push({ b64: await grab(page), label: `${r?.label || m.id}: về tư thế gốc` });
  }
  await sheet(page, 'moves-sheet', pics, 4, 0.5);
  await V(page, 'speed', [1]);

  // tapping again during a movement must not break it (slow motion, so it is surely still moving)
  const a = list[0];
  if (a) {
    await setXray(page, false);
    await fit(page);
    await V(page, 'speed', [0.03]);
    const d1 = await tapPart(page, a.id);
    await sleep(500);
    const before = await V(page, 'moving');
    const d2 = d1 && await tapPart(page, d1.unit);   // same unit again, mid-movement
    await sleep(200);
    const w = list[1] && await tapPart(page, list[1].id); // something else, mid-movement
    await sleep(200);
    const during = await V(page, 'moving');
    await V(page, 'speed', [1]);
    await settle(page, 60000);
    await V(page, 'speed', [1]);
    await sleep(300);
    check('tap again during a movement: it keeps going and still ends at rest',
      [cfg.parts.find(p => p.id === a.id), ...(cfg.parts.find(p => p.id === a.id).children || [])].some(p => p.vi === d2?.label) && (!list[1] || w) && during >= before && (await V(page, 'restError')) < 1e-6, `running ${before} → ${during}`);
  }
  await context.close();
}

// 4. ticket #4 part A rules: camera never moves on a tap, wheels roll on their axle, steering ends straight,
//    view from below with the underbody tapped ----------------------------------------------------------
if (run('special')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(1000);
  // camera: tap empty space → the camera stays (the glide to a tapped part is tested in "camera")
  const c0 = await V(page, 'camera');
  const e = await V(page, 'probe', [null]); if (e) await page.mouse.click(e.x, e.y);
  await sleep(1500);
  const c3 = await V(page, 'camera');
  const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  results.camera = { before: c0, afterEmpty: c3 };
  check('tap empty space: camera stays', e && same(c0, c3), `cam+target ${c3.join(',')}`);
  await settle(page, 20000);

  if (OBJ === 'car') {
    // wheels roll around their own axle: the hub stays put and the axle keeps its direction
    const SLOW = 0.15;
    await V(page, 'speed', [SLOW]);
    const wheelStats = () => page.evaluate(() => {
      const { cur, THREE } = KhamPha.viewer.internals();
      const out = {};
      for (const [k, u] of cur.data) {
        if (!k.startsWith('wheel:')) continue;
        let tire = null;
        (u.rig.nodes.find(n => !n.name) || u.rig.nodes[0]).traverse(m => { if (!tire && m.isMesh && !m.userData.overlay) tire = m; });
        tire.geometry.computeBoundingBox();
        const hub = tire.localToWorld(tire.geometry.boundingBox.getCenter(new THREE.Vector3()));
        const ax = new THREE.Vector3().setFromMatrixColumn(tire.matrixWorld, 0).normalize();
        const hubNode = u.nodes[0].getWorldPosition(new THREE.Vector3());
        out[k] = { hub: hub.toArray(), ax: ax.toArray(), hubNode: hubNode.toArray(), yaw: Math.atan2(-new THREE.Vector3().setFromMatrixColumn(u.nodes[0].matrixWorld, 0).z, new THREE.Vector3().setFromMatrixColumn(u.nodes[0].matrixWorld, 0).x) * 180 / Math.PI };
      }
      return out;
    });
    const rest = await wheelStats();
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // zoom on the front-left wheel from the side
    await page.evaluate(() => {
      const { cur, cam, ctr, THREE } = KhamPha.viewer.internals();
      const c = cur.data.get('wheel:WheelFrontL').nodes[0].getWorldPosition(new THREE.Vector3());
      ctr.target.copy(c); cam.position.copy(c).add(new THREE.Vector3(3.2, 0.2, 0.1)); ctr.update();
    });
    await sleep(500);
    const p = await V(page, 'probe', ['wheel:WheelFrontL']);
    await page.mouse.click(p.x, p.y);
    const frames = [];
    let hubDrift = 0, axisTilt = 0;
    const t0 = Date.now();
    for (let i = 0; i < 40 && Date.now() - t0 < 20000; i++) {
      const s = await wheelStats();
      const w = s['wheel:WheelFrontL'];
      hubDrift = Math.max(hubDrift, d(w.hub, rest['wheel:WheelFrontL'].hub));
      axisTilt = Math.max(axisTilt, Math.acos(Math.min(1, Math.abs(w.ax[0] * rest['wheel:WheelFrontL'].ax[0] + w.ax[1] * rest['wheel:WheelFrontL'].ax[1] + w.ax[2] * rest['wheel:WheelFrontL'].ax[2]))) * 180 / Math.PI);
      if ([1, 3, 5].includes(i)) frames.push({ b64: (await page.screenshot({ type: 'jpeg', quality: 75, clip: { x: 390, y: 210, width: 400, height: 400 } })).toString('base64'), label: `khung ${frames.length + 1}` });
      if (!(await V(page, 'moving'))) break;
      await sleep(250);
    }
    await sheet(page, 'wheel-roll-frames', frames, 3, 1);
    results.wheelRoll = { hubDriftM: hubDrift, axleTiltDeg: axisTilt, restFrontYawDeg: [rest['wheel:WheelFrontL'].yaw, rest['wheel:WheelFrontR'].yaw] };
    check('wheel rolls on its own axle (hub fixed, axle keeps its direction)', hubDrift < 1e-4 && axisTilt < 0.01, `hub drift ${hubDrift.toExponential(1)} m, axle tilt ${axisTilt.toFixed(4)}°`);
    check('front wheels straight at rest', Object.values(rest).every(w => Math.abs(w.yaw) < 0.01), Object.entries(rest).map(([k, w]) => `${k.slice(6)} ${w.yaw.toFixed(3)}°`).join(', '));
    await settle(page, 30000);

    // steering: wheel and front wheels go left, then right, then exactly straight
    await setXray(page, true);
    await V(page, 'look', [[1, 0.42, 1.15]]);
    await sleep(300);
    const sp = await V(page, 'probe', ['steering']);
    await page.mouse.click(sp.x, sp.y);
    let minYaw = 0, maxYaw = 0;
    for (let i = 0; i < 200; i++) {
      const s = await wheelStats();
      minYaw = Math.min(minYaw, s['wheel:WheelFrontL'].yaw); maxYaw = Math.max(maxYaw, s['wheel:WheelFrontL'].yaw);
      if (!(await V(page, 'moving'))) break;
      await sleep(150);
    }
    await sleep(300);
    const endSteer = await V(page, 'angles', ['steering']);
    const endWheels = [...(await V(page, 'angles', ['wheel:WheelFrontL'])), ...(await V(page, 'angles', ['wheel:WheelFrontR']))];
    const endYaw = await wheelStats();
    results.steering = { minYaw, maxYaw, endSteeringDeg: endSteer, endFrontWheelDeg: endWheels, endYaw: [endYaw['wheel:WheelFrontL'].yaw, endYaw['wheel:WheelFrontR'].yaw] };
    check('steering: front wheels turn left then right', maxYaw > 15 && minYaw < -15, `yaw range ${minYaw.toFixed(1)}° … ${maxYaw.toFixed(1)}°`);
    check('steering: end pose straight (steering wheel + front wheels = 0°)', [...endSteer, ...endWheels].every(a => a < 1e-3), `steering ${endSteer.join('/')}°, front wheels ${endWheels.join('/')}°`);
    await V(page, 'speed', [1]);
    await setXray(page, false);
  }
  if (OBJ === 'rover') { // ticket #8: mast upright at rest, tap lowers it and raises it again; Ingenuity ×2 on the ground
    const headY = () => page.evaluate(() => { const { cur, THREE } = KhamPha.viewer.internals(); return new THREE.Box3().setFromObject(cur.root.getObjectByName('head')).getCenter(new THREE.Vector3()).y; });
    const heli = await page.evaluate(() => { const { cur, THREE } = KhamPha.viewer.internals(); const b = new THREE.Box3().setFromObject(cur.root.getObjectByName('Ingenuity')); const r = new THREE.Box3(); cur.root.traverse(m => { if (!m.isMesh) return; for (let n = m; n; n = n.parent) if (/^wheel_[LR][FMB]$/.test(n.name)) { r.expandByObject(m); return; } }); return { h: b.max.y - b.min.y, w: b.max.x - b.min.x, floor: b.min.y, gap: b.min.x - r.max.x }; });
    check('helicopter ×2 (≈1.16 m tall, 2.4 m rotors), standing on the floor beside the rover', Math.abs(heli.h - 1.16) < 0.1 && Math.abs(heli.w - 2.43) < 0.1 && Math.abs(heli.floor) < 0.02 && heli.gap > 0, `height ${heli.h.toFixed(2)} m, width ${heli.w.toFixed(2)} m, floor ${heli.floor.toFixed(3)}, gap to wheels ${heli.gap.toFixed(2)} m`);
    await settle(page, 30000);
    const y0 = await headY();
    const pm = await V(page, 'probe', ['mast']); if (pm) await page.mouse.click(pm.x, pm.y);
    let yMin = y0;
    for (let i = 0; i < 40; i++) { await sleep(150); yMin = Math.min(yMin, await headY()); }
    await settle(page, 30000);
    const y1 = await headY();
    results.mast = { restHeadY: y0, lowest: yMin, after: y1 };
    check('mast upright at rest; tap → lowers, then upright again', y0 > 1.8 && yMin < y0 - 0.4 && Math.abs(y1 - y0) < 1e-4, `head at ${y0.toFixed(2)} m → ${yMin.toFixed(2)} m → ${y1.toFixed(2)} m`);
  }
  // second tap from a part to the part on it (mast → camera head, arm → turret): config "next"
  for (const p of cfg.parts.filter(p => p.next)) {
    const n = cfg.parts.find(q => q.id === p.next);
    await settle(page, 30000);
    await fit(page);
    const r1 = await tapPart(page, p.id);
    await sleep(800);
    await settle(page, 30000);
    const r2 = await tapPart(page, n.id);
    check(`2nd tap: ${p.vi} → ${n.vi}`, r1?.label === p.vi && r2?.label === n.vi, `got "${r1?.label}" → "${r2?.label}"`);
    await settle(page, 30000);
  }
  // look from below: floor shadow gone, underbody (if any) tappable
  await V(page, 'lookFrom', [[0.4, -1, 0.3], 0.9]);
  await sleep(800);
  const shadow = await page.evaluate(() => KhamPha.viewer.internals().cur.shadow.visible);
  const under = cfg.parts.find(p => p.id === 'underbody');
  let ul = null;
  if (under) {
    const u = await V(page, 'probe', ['underbody']);
    if (u) { await page.mouse.click(u.x, u.y); await sleep(1200); ul = await label(page); }
  }
  await shot(page, 'view-from-below');
  check('view from below: floor shadow hidden' + (under ? ', underbody tapped' : ''), !shadow && (!under || ul === under.vi), under ? `label "${ul}"` : '');
  await context.close();
}

// 4b. camera (ticket #8): first tap → calm glide to a good view of the part (preset or automatic), part
//     roughly centred and big enough; a second tap when already framed → no move; fit all → home view.
//     One contact sheet per object (camera-sheet.jpeg) + one for sub-pieces (camera-kids.jpeg).
if (run('camera') && GLIDE) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(1000);
  const tiles = [], kidTiles = [], same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  results.framing = [];
  // the home view right after opening = the "fit all" view
  const home = await V(page, 'camera');
  for (const p of cfg.parts) {
    await setXray(page, false);
    await fit(page);
    await settle(page);
    const before = await V(page, 'camera');
    const r = await tapPart(page, p.id);
    if (!r) { check(`camera: ${p.id} tapped`, false, 'no point'); continue; }
    const moved = !same(before, await V(page, 'camera')) || await V(page, 'gliding');
    await glided(page);
    const f = await V(page, 'framing');
    const t0 = Date.now();
    const img = await grab(page);
    const ok = f && Math.abs(f.x) <= 0.5 && Math.abs(f.y) <= 0.5 && f.size >= ((p.view?.min ?? 0) >= 9 ? 0.01 : 0.15); // "min": 9 = a wide view on purpose (a ladder going up, a water jet)
    results.framing.push({ id: p.id, view: r.view, xray: r.xray, preset: !!p.view, moved, ...f });
    check(`camera: ${p.id} → part centred and big enough after the glide`, ok,
      `${p.view ? 'preset' : 'auto'}${r.xray ? ', x-ray' : ''}, centre ${f?.x},${f?.y}, size ${f?.size}${moved ? '' : ', no move (already framed)'}`);
    tiles.push({ b64: img, label: `${p.vi}${p.view ? ' ★' : ''}${r.xray ? ' (x-ray)' : ''}`, ok });
    // second tap on the same part (not on a sub-piece) while it is framed: the camera stays
    await settle(page);
    const c1 = await V(page, 'camera');
    const again = await page.evaluate(([unit, id]) => {
      const v = KhamPha.viewer;
      for (let i = 0; i < 6; i++) { const q = v.probe(unit); if (q && v.at(q.x, q.y) === unit) return q; }
      return null;
    }, [r.unit, p.id]);
    if (again && !(p.children || []).length) {
      await page.mouse.click(again.x, again.y);
      await sleep(1500);
      const c2 = await V(page, 'camera');
      results.framing.at(-1).secondTapSame = same(c1, c2);
      if (!same(c1, c2)) check(`camera: ${p.id} 2nd tap → camera stays`, false, `${c1} → ${c2}`);
    }
    await settle(page);
    for (const k of p.children || []) {
      const sel = await V(page, 'selected');
      if (sel?.unit !== r.unit) await tapPart(page, p.id);
      await settle(page);
      const r2 = await tapPart(page, r.unit, k.id);
      await glided(page);
      const f2 = await V(page, 'framing');
      const ok2 = r2?.label === k.vi && f2 && (f2.size >= 0.09 || f2.closest && f2.size >= 0.06); // tiny piece: as close as the child can zoom
      results.framing.push({ id: `${p.id}/${k.id}`, ...f2 });
      check(`camera: ${p.id}/${k.id} visible after the 2nd tap`, ok2, `centre ${f2?.x},${f2?.y}, size ${f2?.size}${f2?.closest ? ' (closest zoom)' : ''}`);
      kidTiles.push({ b64: await grab(page), label: `${p.vi} → ${k.vi}`, ok: ok2 });
      await settle(page);
      // tap the sub-piece again: it is framed now, the camera stays
      const c3 = await V(page, 'camera');
      const q = await V(page, 'probe', [r.unit, k.id]);
      if (q) { await page.mouse.click(q.x, q.y); await sleep(1400); }
      const c4 = await V(page, 'camera');
      if (q && !same(c3, c4)) check(`camera: ${p.id}/${k.id} tapped again → camera stays`, false, '');
      results.framing.at(-1).secondTapSame = !q || same(c3, c4);
    }
  }
  const second = results.framing.filter(f => f.secondTapSame != null);
  check('camera: tapping a part that is already framed again → no move', second.length > 0 && second.every(f => f.secondTapSame), `${second.filter(f => f.secondTapSame).length}/${second.length}`);
  const presets = results.framing.filter(f => f.preset);
  check(`camera: ${presets.length} preset views used`, presets.length === cfg.parts.filter(p => p.view).length);
  // already framed → no move: zoom on a part by hand, tap it → the camera stays
  const big = cfg.parts.find(p => !p.view && !(p.children || []).length) || cfg.parts[0];
  await setXray(page, false);
  await fit(page);
  const r0 = await tapPart(page, big.id);
  await settle(page);
  const e = await V(page, 'probe', [null]); if (e) { await page.mouse.click(e.x, e.y); await sleep(300); }
  const c5 = await V(page, 'camera');
  const q = await V(page, 'probe', [r0?.unit || big.id]);
  if (q) { await page.mouse.click(q.x, q.y); await sleep(1500); }
  check(`camera: ${big.id} already framed (after deselect) → tap does not move the camera`, q && same(c5, await V(page, 'camera')));
  // fit all → home view (3/4)
  await fit(page);
  check('fit all → the whole object, 3/4 home view', same(await V(page, 'camera'), home), (await V(page, 'camera')).join(','));
  await sheet(page, 'camera-sheet', tiles);
  await sheet(page, 'camera-kids', kidTiles);
  await context.close();
}

// 4c. inside model (xray.variant): the eye button swaps outside ↔ inside -------------------------------------
if (run('swap') && SWAP && !INSIDE) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(800);
  const state = () => V(page, 'shown'), done = async () => { await sleep(200); while (await V(page, 'fading')) await sleep(100); };
  const s0 = await state();
  const a = await tapPart(page, cfg.parts.find(p => !moves(p.action)).id);
  await glided(page);
  const c0 = await V(page, 'camera');
  await page.click('#xray');
  await sleep(150);
  const cleared = (await label(page)) === '' && !(await V(page, 'selected'));
  await done();
  const s1 = await state(), c1 = await V(page, 'camera');
  check('eye button: outside → inside', s0.outside && !s0.inside && !s1.outside && s1.inside, JSON.stringify([s0, s1]));
  check('swap: name and selection cleared, camera stays', a && cleared && c0.every((v, i) => Math.abs(v - c1[i]) < 1e-6));
  await fit(page);
  await shot(page, 'swap-2-inside', 'png');
  const p = SWAP.parts.find(p => !cfg.parts.some(q => q.vi === p.vi)); // a name that only the inside has
  const b = await tapPart(page, p.id);
  check('inside: tapping names an inside part', b?.label === p.vi, `"${b?.label}"`);
  await settle(page, 30000);
  await page.click('#xray');
  await done();
  const s2 = await state();
  check('eye button: inside → outside', s2.outside && !s2.inside && s2.k === 1, JSON.stringify(s2));
  await fit(page);
  await shot(page, 'swap-1-outside', 'png');
  await V(page, 'fadeAt', [0.55]);
  await sleep(300);
  await shot(page, 'swap-half', 'png');
  await V(page, 'fadeAt', [1]);
  // quick double press: ends on the outside, whole
  await page.click('#xray'); await sleep(120); await page.click('#xray'); await done();
  const s3 = await state();
  check('eye pressed twice quickly: outside again, whole', s3.outside && !s3.inside && s3.k === 1, JSON.stringify(s3));
  await context.close();
}

// 4d. travelling parts (config "orbits", #9): a tap only names the body – nothing stops, the camera stays,
//     the bodies keep travelling (and spinning) while the name shows; small moving bodies can be tapped.
if (run('orbits') && cfg.orbits) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  await sleep(1000);
  const orbits = () => V(page, 'orbits');
  const a = await orbits(); await sleep(1500); const b = await orbits();
  check('orbits: all turn on their own', Object.keys(a).every(k => b[k].a > a[k].a), `${Object.keys(a).length} turning nodes`);
  const same = (x, y) => x.every((v, i) => Math.abs(v - y[i]) < 1e-6);
  const cam0 = await V(page, 'camera');
  results.orbits = [];
  for (const p of cfg.parts) {
    const t0 = await orbits();
    const r = await tapPart(page, p.id);
    if (!r) { check(`orbits: ${p.id} tapped`, false, 'no point'); continue; }
    await sleep(900);
    const t1 = await orbits(), name = await label(page);
    const allOn = Object.keys(t0).every(k => t1[k].a > t0[k].a && t1[k].rate > 0);
    const camSame = same(cam0, await V(page, 'camera')) && !(await V(page, 'gliding'));
    const noAmber = (await V(page, 'glow')).every(([, v]) => !v);
    results.orbits.push({ id: p.id, name, allOn, camSame, noAmber, view: r.view });
    check(`orbits: ${p.id} → "${name}", everything keeps moving, camera stays, no amber`, name === p.vi && allOn && (r.view !== 'front' || camSame) && noAmber);
    if (r.view !== 'front') { await V(page, 'look', [cfg.view.dir]); }
  }
  await fit(page);
  await V(page, 'speed', [40]); await sleep(4000); await V(page, 'speed', [1]);
  await shot(page, 'orbits-later', 'png');
  await context.close();
}

// 5. x-ray before/after, dark mode, language, back ------------------------------------------------
if (run('xray')) {
  if (SEE) {
    const { context, page } = await newPage();
    await page.goto(BASE + '#' + OBJ);
    await ready(page);
    await sleep(1200);
    await shot(page, 'xray-1-off', 'png');
    await setXray(page, true);
    await sleep(600);
    await shot(page, 'xray-2-on', 'png');
    await context.close();
  }
  const { context: c2, page: p2 } = await newPage({ colorScheme: 'dark' });
  await p2.goto(BASE + '#' + OBJ);
  await ready(p2);
  await sleep(800);
  await tapPart(p2, cfg.parts[0].id);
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

// 6. offline: open once, go offline, reload -------------------------------------------------------
if (run('offline')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#' + OBJ);
  await ready(page);
  const cached = await page.evaluate(async obj => {
    await navigator.serviceWorker.ready;
    const want = await (await fetch('sw.js')).text();
    const n = (want.match(/const FILES = \[([\s\S]*?)\];/)[1].match(/'/g) || []).length / 2;
    for (let i = 0; i < 120; i++) { // wait for the precache + model cache
      const keys = await caches.keys();
      const c = keys.find(k => k.startsWith('kham-pha-') && k !== 'kham-pha-models');
      const models = (await (await caches.open('kham-pha-models')).keys()).map(r => r.url);
      if (c && (await (await caches.open(c)).keys()).length >= n && models.some(u => u.includes(`objects/${obj}/`))) return { cache: c, files: n, models: models.length };
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  }, OBJ);
  check('service worker: shell precached + model kept', cached, cached ? `${cached.files} files in ${cached.cache}, ${cached.models} model(s)` : 'timeout');
  await context.setOffline(true);
  const t0 = Date.now();
  await page.reload();
  await ready(page);
  results.offlineLoadMs = Date.now() - t0;
  await sleep(900);
  const first = cfg.parts.find(p => !moves(p.action)) || cfg.parts[0];
  const r = await tapPart(page, first.id);
  await sleep(600);
  await shot(page, 'offline', 'png');
  check('offline reload → object loads and a tap still names the part', r?.label === first.vi, `${results.offlineLoadMs} ms`);
  await page.goto(BASE + '#home');
  await sleep(500);
  check('offline: home tile images still show', await page.evaluate(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0)));
  await context.close();
}

// 7. background caching: after only the home screen, every model is cached; then offline, every object opens --
if (run('prefetch')) {
  const { context, page } = await newPage();
  await page.goto(BASE + '#home');
  await page.waitForFunction(() => [...document.querySelectorAll('.tile img')].every(i => i.complete && i.naturalWidth > 0));
  const models = await page.evaluate(async () => [...(await (await fetch('sw.js')).text()).match(/const MODELS = \{([\s\S]*?)\};/)[1].matchAll(/'([^']+\.glb)'/g)].map(m => m[1]));
  const t0 = Date.now();
  let got = [];
  while (Date.now() - t0 < 240000) {
    got = await page.evaluate(async () => (await (await caches.open('kham-pha-models')).keys()).map(r => r.url.split('/').slice(-3).join('/').split('?')[0]));
    if (models.every(m => got.includes(m))) break;
    await sleep(1000);
  }
  results.prefetch = { models, cached: got, ms: Date.now() - t0 };
  check('home only: all models cached in the background', models.length > 1 && models.every(m => got.includes(m)), `${got.length}/${models.length} in ${Date.now() - t0} ms`);
  await context.setOffline(true);
  for (const id of OBJECTS) {
    await page.goto(BASE + '#' + id);
    const ok = await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 60000 }).then(() => true, () => false);
    await sleep(800);
    await shot(page, `prefetch-offline-${id}`, 'jpeg');
    check(`offline (never opened online): ${id} opens`, ok);
    await page.goto(BASE + '#home');
  }
  await context.close();
}

const errs = results.errors.filter(e => !/GL Driver Message|GPU stall/.test(e));
check('zero console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
results.ok = results.checks.every(c => c.ok);
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(results.ok ? `ALL PASS (${results.checks.length} checks)` : `SOME CHECKS FAILED (${results.checks.filter(c => !c.ok).length}/${results.checks.length})`, '→', OUT);
await browser.close();
srv?.close();
process.exit(results.ok ? 0 : 1);
