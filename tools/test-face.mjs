// node tools/test-face.mjs [--url https://…/kham-pha/] [--out <folder>]
// Ticket #18 (human body fixes + "build a person"), headless Chrome with touch on iPad portrait 820×1180 and landscape
// 1180×820 (needs PW_DIR, see tools/pw.mjs): the body is still locked (keypad, 1234 opens it); the organs layer hides
// the skin, the skeleton is faint and the camera frames the torso organs (heart, lungs, liver, stomach, intestines big
// on screen); hands, feet, knees, elbows, shoulders, back are their own parts with their own names; the face button
// shows only on the body; it opens the round pictures (no text), every choice of every feature changes the head,
// flashes and says the feature's name, hair colours change the hair; the choice is remembered after a reload; the face
// parts (hair, eyes, nose, mouth, ears) can be tapped and named in VI and EN; bald hair is not asked in the game;
// the eye button closes face mode and hides the face; painting the head paints the face's skin too; 0 console errors.
// Writes results.json + JPEGs in --out (default tools/out/face). Exit 1 on failure.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/face')));
mkdirSync(OUT, { recursive: true });
let BASE = arg('--url'), srv = null;
if (!BASE) { srv = await serve(8773); BASE = 'http://localhost:8773/'; }
const cfg = JSON.parse(readFileSync(join(ROOT, 'objects/body/config.json'), 'utf8'));
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const shot = (page, n) => page.screenshot({ path: join(OUT, n + '.jpeg'), type: 'jpeg', quality: 70 });
const part = id => cfg.parts.find(p => p.id === id);
const OPTIONS = { hair: ['short', 'long', 'curly', 'ponytail', 'bald'], eyes: ['round', 'almond', 'happy', 'lashes'], nose: ['button', 'straight', 'wide'], mouth: ['smile', 'big', 'calm', 'grin'], ears: ['normal', 'small', 'big'] };
const NEW_SKIN = ['hand', 'foot', 'knee', 'elbow', 'shoulders', 'back', 'neck', 'tummy'];

async function open(w, h, { lang = 'vi', locked = false, keep = false } = {}) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locked });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await page.addInitScript(([l, keep]) => { localStorage.setItem('khampha.lang', l); if (!keep && !sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); localStorage.removeItem('khampha.face'); localStorage.removeItem('khampha.paint.body'); } }, [lang, keep]);
  return { context, page };
}
async function ready(page) { await page.waitForSelector('body[data-ready="body"]', { timeout: 120000 }); await sleep(800); }
async function settle(page) { for (let i = 0; i < 100 && (await V(page, 'moving') || await V(page, 'gliding')); i++) await sleep(100); await sleep(250); }
async function toLayer(page, k) { for (let i = 0; i < 4 && (await V(page, 'layer')) !== k; i++) { await page.tap('#xray'); await sleep(350); } return V(page, 'layer'); }
// a point on part `id` from a few directions, close or far
async function find(page, id, views = [[0.3, 0.1, 1], [-0.3, 0.1, 1], [1, 0.1, 0.2], [-1, 0.1, 0.2], [0.2, 0.1, -1], [0.3, 0.9, 0.4]]) {
  for (const d of views) for (const dist of [1, 0.45, 0.2]) {
    await V(page, 'look', [d]);
    await page.evaluate(k => { const { cam, ctr } = KhamPha.viewer.internals(); ctr.minDistance = 0.05; cam.position.lerp(ctr.target, 1 - k); ctr.update(); }, dist);
    await sleep(80);
    const p = await V(page, 'probe', [id]);
    if (p) return p;
  }
  return null;
}

for (const [w, h] of [[820, 1180], [1180, 820]]) {
  const tag = `${w}x${h}`;
  // 1. still locked; 1234 opens it ---------------------------------------------------------------------------------
  {
    const { context, page } = await open(w, h, { locked: true });
    await page.goto(BASE + '#home');
    await page.waitForSelector('.tile[data-id="body"]');
    const locked = await page.evaluate(() => document.querySelector('.tile[data-id="body"]').classList.contains('locked'));
    check(`${tag}: body tile is still locked`, locked);
    await page.tap('.tile[data-id="body"]'); await sleep(300);
    for (const k of '1234') { await page.tap(`#pinkeys button[data-k="${k}"]`); await sleep(120); }
    await ready(page);
    check(`${tag}: 1234 opens the body`, true);
    await context.close();
  }
  const { context, page } = await open(w, h);
  await page.goto(BASE + '#car');
  await page.waitForSelector('body[data-ready="car"]', { timeout: 120000 });
  check(`${tag}: no face button on the car`, await page.isHidden('#face'));
  await page.goto(BASE + '#body');
  await ready(page);
  check(`${tag}: face button on the body`, await page.isVisible('#face'));
  await shot(page, `${tag}-skin`);

  // 2. organs layer: skin hidden, skeleton faint, torso organs big on screen --------------------------------------------
  await toLayer(page, 2);
  await settle(page);
  const org = await page.evaluate(() => {
    const v = KhamPha.viewer, { cur, cam, THREE } = v.internals(), out = {};
    for (const m of cur.meshes) {
      const id = m.userData.info?.part.id; if (!id) continue;
      out[id] ??= { vis: false, ghost: false, op: 1 };
      out[id].vis ||= m.visible; out[id].ghost ||= !!m.userData.ghost;
      if (m.userData.ghost) out[id].op = [].concat(m.material)[0].opacity;
    }
    const sz = {};
    for (const id of ['heart', 'lungs', 'liver', 'stomach', 'intestines']) {
      const box = new THREE.Box3(); cur.meshes.filter(m => m.userData.info?.part.id === id).forEach(m => box.expandByObject(m));
      const c = box.getCenter(new THREE.Vector3()).project(cam);
      sz[id] = { x: +c.x.toFixed(2), y: +c.y.toFixed(2) };
    }
    const all = new THREE.Box3(); cur.meshes.filter(m => ['heart', 'lungs', 'liver', 'stomach', 'intestines'].includes(m.userData.info?.part.id)).forEach(m => all.expandByObject(m));
    const a = all.min.clone().project(cam), b = all.max.clone().project(cam);
    return { parts: out, centres: sz, h: +Math.max(Math.abs(b.y - a.y) / 2, Math.abs(b.x - a.x) / 2).toFixed(2) };
  });
  const skinHidden = ['head', 'chest', 'tummy', 'arm', 'leg', 'hand', 'foot', 'hair', 'eyes'].every(id => !org.parts[id].vis);
  check(`${tag} organs: skin + face hidden`, skinHidden);
  check(`${tag} organs: skeleton faint (≤ 0.07)`, org.parts.ribs.ghost && org.parts.ribs.op <= 0.07, `opacity ${org.parts.ribs.op}`);
  const onScreen = Object.values(org.centres).every(c => Math.abs(c.x) < 0.8 && Math.abs(c.y) < 0.8);
  check(`${tag} organs: heart, lungs, liver, stomach, intestines framed (${Math.round(org.h * 100)} % of the screen)`, onScreen && org.h > 0.4, JSON.stringify(org.centres));
  await shot(page, `${tag}-organs`);
  for (const id of ['heart', 'lungs', 'liver', 'stomach', 'intestines']) {
    await settle(page);
    const p = await V(page, 'probe', [id]);
    if (!p) { check(`${tag} organs: ${id} tappable in the framed view`, false); continue; }
    await page.touchscreen.tap(p.x, p.y); await sleep(350);
    check(`${tag} organs: ${id} → "${part(id).vi}"`, (await label(page)) === part(id).vi);
  }
  const dist = c => Math.hypot(c[0] - c[3], c[1] - c[4], c[2] - c[5]);
  const near = await V(page, 'camera');
  await toLayer(page, 0);
  await settle(page);
  const home = await V(page, 'camera');
  check(`${tag}: back to the skin → camera back to the whole body`, dist(home) > dist(near) * 1.3, `${dist(near).toFixed(2)} → ${dist(home).toFixed(2)} m`);

  // 3. new everyday skin parts with their own names -------------------------------------------------------------------
  for (const id of NEW_SKIN) {
    await settle(page);
    await page.evaluate(() => KhamPha.viewer.deselect());
    const p = await find(page, id);
    if (!p) { check(`${tag} skin: ${id} tappable`, false); continue; }
    await page.touchscreen.tap(p.x, p.y); await sleep(350);
    const l = await label(page);
    check(`${tag} skin: ${id} → "${part(id).vi}"`, l === part(id).vi, `got "${l}"`);
  }
  await V(page, 'fitAll'); await settle(page);

  // 4. face mode -----------------------------------------------------------------------------------------------------------
  await page.tap('#face'); await sleep(300); await settle(page);
  const kit = await page.evaluate(() => ({ shown: !document.getElementById('facekit').hidden, cats: document.querySelectorAll('#facecats button').length,
    opts: document.querySelectorAll('#faceopts button').length, text: document.getElementById('facekit').innerText.trim(),
    imgs: [...document.querySelectorAll('#facekit img')].every(i => i.complete && i.naturalWidth > 0) }));
  check(`${tag} face: kit open, 5 features, 5 hair choices, pictures only (no text)`, kit.shown && kit.cats === 5 && kit.opts === 5 && !kit.text && kit.imgs, JSON.stringify(kit));
  const fr = await page.evaluate(() => { const v = KhamPha.viewer, { cur, cam, THREE } = v.internals(); const h = cur.root.getObjectByName('skin_head'); const b = new THREE.Box3().setFromObject(h); const a = b.min.clone().project(cam), c = b.max.clone().project(cam); return +Math.max(Math.abs(c.y - a.y) / 2, Math.abs(c.x - a.x) / 2).toFixed(2); });
  check(`${tag} face: camera comes close to the head`, fr > 0.22, `head ${Math.round(fr * 100)} % of the screen`);
  await shot(page, `${tag}-face-kit`);
  const cats = Object.keys(OPTIONS);
  for (const [ci, f] of cats.entries()) {
    await page.tap(`#facecats button:nth-child(${ci + 1})`); await sleep(250);
    for (const [oi, o] of OPTIONS[f].entries()) {
      const before = await page.evaluate(f => { const a = KhamPha.viewer.internals().cur.root.getObjectByName('face_' + f).geometry.attributes.position.array; let h = a.length; for (let i = 0; i < a.length; i += 7) h += a[i] * (i % 13 + 1); return +h.toFixed(5); }, f);
      await page.tap(`#faceopts button:nth-child(${oi + 1})`); await sleep(450);
      const st = await V(page, 'face'), l = await label(page);
      const after = await page.evaluate(f => { const a = KhamPha.viewer.internals().cur.root.getObjectByName('face_' + f).geometry.attributes.position.array; let h = a.length; for (let i = 0; i < a.length; i += 7) h += a[i] * (i % 13 + 1); return +h.toFixed(5); }, f);
      const pressed = await page.getAttribute(`#faceopts button:nth-child(${oi + 1})`, 'aria-pressed');
      const first = oi === 0 && o === 'short' || o === 'round' && f === 'eyes' || o === 'button' || o === 'smile' || o === 'normal'; // the default: no change
      check(`${tag} face: ${f} → ${o}`, st[f] === o && l === part(f).vi && pressed === 'true' && (first || after !== before), `${l}, ${before}→${after}`);
    }
    if (f === 'hair') {
      await page.tap('#faceopts button:nth-child(1)'); await sleep(300); // short again: colours shown
      const n = await page.evaluate(() => document.querySelectorAll('#facetints button').length);
      await page.tap('#facetints button:nth-child(4)'); await sleep(400);
      const hc = await page.evaluate(() => '#' + [].concat(KhamPha.viewer.internals().cur.root.getObjectByName('face_hair').material)[0].color.getHexString());
      check(`${tag} face: 5 hair colours, blond chosen`, n === 5 && (await V(page, 'face')).color === '#c9a05c' && hc === '#c9a05c', hc);
    }
  }
  await shot(page, `${tag}-face-made`);
  const made = await V(page, 'face');
  // remembered after a reload
  await page.reload(); await ready(page);
  const again = await V(page, 'face');
  check(`${tag} face: remembered after reload`, JSON.stringify(again) === JSON.stringify(made), JSON.stringify(again));
  // the face parts can be tapped and named (both languages)
  for (const lang of ['vi', 'en']) {
    if (lang === 'en') { await page.tap('#fen'); await sleep(300); }
    for (const id of ['hair', 'eyes', 'nose', 'mouth', 'ears']) {
      await settle(page);
      await page.evaluate(() => KhamPha.viewer.deselect());
      const views = id === 'ears' ? [[1, 0.1, 0.1], [-1, 0.1, 0.1]] : id === 'hair' ? [[0.3, 0.5, 1], [0.2, 0.3, -1]] : [[0.15, 0.05, 1], [0.4, 0, 1]];
      const p = await find(page, id, views);
      if (!p) { check(`${tag} ${lang}: ${id} tappable`, false); continue; }
      await page.touchscreen.tap(p.x, p.y); await sleep(350);
      const l = await label(page);
      check(`${tag} ${lang}: ${id} → "${part(id)[lang]}"`, l === part(id)[lang], `got "${l}"`);
    }
  }
  await page.tap('#fvi'); await sleep(200);
  // eyes blink and end at rest
  await settle(page);
  await page.evaluate(() => KhamPha.viewer.deselect());
  const pe = await find(page, 'eyes', [[0.15, 0.05, 1]]);
  await V(page, 'speed', [0.2]);
  if (pe) { await page.touchscreen.tap(pe.x, pe.y); await sleep(100); }
  const played = await V(page, 'moving');
  const sq = await page.evaluate(async () => { const e = KhamPha.viewer.internals().cur.root.getObjectByName('face_eyes'); let k = 1; for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 100)); k = Math.min(k, e.scale.y); } return k; });
  await V(page, 'speed', [1]);
  await settle(page);
  await sleep(300);
  const rest = await V(page, 'restError');
  check(`${tag}: eyes blink (squeeze to ${Math.round(sq * 100)} %) and end exactly at rest`, pe && played > 0 && sq < 0.8 && rest < 1e-6, `${played} moving, rest ${rest.toExponential(1)}`);
  // bald: hair not asked in the game
  await page.evaluate(() => KhamPha.viewer.setFace({ hair: 'bald' }));
  await V(page, 'faceView'); await settle(page);
  const gp = await V(page, 'gameParts');
  check(`${tag}: bald → hair is not a game question`, !gp.includes('hair') && gp.includes('eyes'), gp.join(' '));
  await page.evaluate(() => KhamPha.viewer.setFace({ hair: 'short' }));
  // eye button closes face mode, face hidden in the skeleton layer
  await page.tap('#face'); await sleep(300);
  await page.tap('#xray'); await sleep(400);
  const lay = await page.evaluate(() => ({ kit: document.getElementById('facekit').hidden, face: document.getElementById('face').getAttribute('aria-pressed'), hair: KhamPha.viewer.internals().cur.root.getObjectByName('face_hair').visible }));
  check(`${tag}: eye button closes face mode, face hidden on the skeleton`, lay.kit && lay.face === 'false' && !lay.hair, JSON.stringify(lay));
  await toLayer(page, 0);
  // paint the head → the face's skin takes the colour, the eyes keep theirs
  await page.tap('#paint'); await sleep(300);
  await settle(page);
  const ph = await find(page, 'head', [[0.2, 0.6, 0.6], [0.2, 0.9, -0.3]]);
  if (ph) { await page.touchscreen.tap(ph.x, ph.y); await sleep(400); }
  const pt = await page.evaluate(() => { const r = KhamPha.viewer.internals().cur.root; const on = n => [].concat(r.getObjectByName(n).material).map(m => !!(m.userData.paintU && m.userData.paintU.on.value > 0)); return { nose: on('face_nose'), eyes: on('face_eyes'), painted: KhamPha.viewer.painted() }; });
  check(`${tag}: painting the head paints the nose and the skin round the eyes, not the eyes`, ph && pt.nose[0] && pt.eyes[0] && !pt.eyes[1], JSON.stringify(pt));
  await page.tap('#paint'); await sleep(200);
  await shot(page, `${tag}-painted`);
  await context.close();
}
check('zero console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok).length;
console.log(bad ? `${bad} FAILED of ${results.checks.length}` : `ALL PASS (${results.checks.length} checks) → ${OUT}`);
await browser.close();
srv?.close();
process.exit(bad ? 1 : 0);
