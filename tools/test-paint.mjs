// node tools/test-paint.mjs [--url https://…/kham-pha/] [--out <folder>]
// Ticket #10 (paint mode) in one run (headless Chrome, SwiftShader; needs PW_DIR, see tools/pw.mjs):
// car, rover, dinosaur skin + skeleton: palette opens (no text), tapping paints a part + says its name (no camera
// move, no movement, no amber), a sub-piece paints on the second tap, glass only gets a light tint, a reload keeps
// the colours, "back to original" resets one part, a long press on it resets the whole object, closing the palette
// gives the normal explore mode back; the solar system has no palette. Writes results.json + JPEGs. Exit 1 on failure.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/paint')));
let BASE = arg('--url');
if (!BASE) { const port = +process.env.PORT || 8767; await serve(port); BASE = `http://localhost:${port}/`; }
mkdirSync(OUT, { recursive: true });
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const label = page => page.evaluate(() => { const l = document.getElementById('label'); return l.classList.contains('show') ? l.textContent : ''; });
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
const PAINTS = ['#D9463B', '#EF8B2C', '#F2C531', '#4CAF6A', '#3B7DD8', '#8A5CC7', '#EE8FB5', '#F4F2EE', '#26272B'];

async function ready(page, id, inside) {
  await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
  await sleep(700);
  if (inside) { await page.click('#xray'); await sleep(300); while (await V(page, 'fading')) await sleep(100); }
}
async function swatch(page, i) { await page.click(`#swatches button:nth-child(${i + 1})`); await sleep(80); } // 0…8 colours, 9 = reset
const VIEWS = [null, [0.3, 0.5, -1], [1, 0.35, 0], [-1, 0.35, 0.3]];
async function tap(page, id, kid) {
  for (const d of VIEWS) {
    if (d) { await V(page, 'look', [d]); await sleep(120); }
    const p = await V(page, 'probe', [id, kid]);
    if (p) { await page.mouse.click(p.x, p.y); await sleep(250); return p; }
  }
  return null;
}

// obj, inside, [part, colour index], [part with a sub-piece, sub-piece], glass part
const PLAN = [
  { obj: 'car', parts: [['body', 4], ['hood', 6], ['door', 5], ['wheel', 2], ['windshield', 3]], kid: ['wheel', 'rim', 8], glass: 'windshield' },
  { obj: 'rover', parts: [['body', 0], ['wheel', 4], ['mast', 2], ['arm', 7]], kid: ['helicopter', 'solar', 3] },
  { obj: 'dino', parts: [['back', 3], ['skin', 3], ['horns', 2], ['frill', 5], ['tail', 0], ['belly', 4]], kid: ['frontleg', 'toes', 8] },
  { obj: 'firetruck', parts: [['body', 4], ['cab', 2], ['door', 5], ['ladder', 3], ['locker', 6]], kid: ['wheel', 'rim', 8], glass: null },
  { obj: 'dino', inside: true, parts: [['skull', 7], ['ribs', 1], ['backbone', 4], ['tail', 5]], kid: ['horns', 'nose', 0] },
];
const ONLY = arg('--only'); // e.g. car
const tiles = [];
for (const t of PLAN.filter(t => !ONLY || ONLY === t.obj + (t.inside ? '-inside' : ''))) {
  const name = t.obj + (t.inside ? ' skeleton' : '');
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await page.goto(BASE + '#' + t.obj);
  await ready(page, t.obj, t.inside);
  await page.click('#paint');
  await sleep(300);
  const ui = await page.evaluate(() => ({ shown: !document.getElementById('swatches').hidden, n: document.querySelectorAll('#swatches button').length, text: document.body.innerText.trim() }));
  check(`${name}: palette opens – 9 colours + reset, no text on screen`, ui.shown && ui.n === 10 && ui.text === '', JSON.stringify(ui));
  // paint parts
  let names = 0, calm = true;
  const want = {};
  for (const [id, ci] of t.parts) {
    await swatch(page, ci);
    await page.click('#fit'); await sleep(200);
    while (await V(page, 'gliding')) await sleep(100);
    const p = await tap(page, id);
    if (!p) { check(`${name}: ${id} tapped`, false, 'no point'); continue; }
    await sleep(300);
    const lb = await label(page);
    const part = (await page.evaluate(([obj, inside]) => fetch(`objects/${obj}/config.json`).then(r => r.json()).then(c => (inside ? c.xray.variant.parts : c.parts)), [t.obj, !!t.inside])).find(q => q.id === id);
    if (lb === part.vi) names++;
    const quiet = (await V(page, 'moving')) === 0 && !(await V(page, 'gliding')) && (await V(page, 'glow')).every(([, v]) => !v);
    calm &&= quiet;
    want[p.unit] = PAINTS[ci].toLowerCase();
    const got = await V(page, 'paintOf', [p.unit]);
    check(`${name}: ${id} painted ${PAINTS[ci]} – "${lb}", no movement / glide / amber`, got === PAINTS[ci].toLowerCase() && lb === part.vi && quiet, `got ${got}`);
  }
  // camera stays on a paint tap (from the home view)
  await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
  const c1 = await V(page, 'camera');
  const pp = await V(page, 'probe', [t.parts[0][0]]);
  if (pp) { await page.mouse.click(pp.x, pp.y); await sleep(1500); want[pp.unit] = PAINTS[t.parts.at(-1)[1]].toLowerCase(); } // painted again with the brush in hand
  check(`${name}: paint tap does not move the camera`, pp && same(c1, await V(page, 'camera')));
  // a sub-piece on the second tap
  if (t.kid) {
    const [id, kid, ci] = t.kid;
    await swatch(page, ci);
    const p1 = await tap(page, id);
    await sleep(200);
    const sel = await V(page, 'selected');
    const p2 = sel && await tap(page, sel.unit, kid);
    const key = sel?.unit + '/' + kid;
    const got = await V(page, 'paintOf', [key]);
    want[sel?.unit] = PAINTS[ci].toLowerCase();
    want[key] = PAINTS[ci].toLowerCase();
    check(`${name}: second tap paints the sub-piece ${kid} only`, p1 && p2 && got === PAINTS[ci].toLowerCase() && (await label(page)) !== '', `got ${got}, label "${await label(page)}"`);
    // the first tap painted the whole unit; now its other sub-pieces keep that colour
  }
  if (t.glass) {
    const g = await page.evaluate(id => { const { cur } = KhamPha.viewer.internals(); const ms = [...cur.units].filter(([k]) => k === id || k.startsWith(id + ':')).flatMap(([, v]) => v); return ms.flatMap(m => [].concat(m.material)).filter(x => x.userData.glass).map(x => x.userData.paintU?.on.value); }, t.glass);
    check(`${name}: glass of ${t.glass} only lightly tinted`, g.length > 0 && g.every(v => v > 0 && v <= 0.4), JSON.stringify(g));
  }
  await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
  await sleep(300);
  const shot1 = (await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64');
  const before = await V(page, 'painted');
  // reload: colours kept (the inside side needs the eye button again)
  await page.reload();
  await ready(page, t.obj, t.inside);
  const after = await V(page, 'painted');
  const kept = await Promise.all(Object.keys(want).map(async k => (await V(page, 'paintOf', [k])) === want[k]));
  check(`${name}: reload keeps the colours`, JSON.stringify(before) === JSON.stringify(after) && kept.every(Boolean), `${kept.filter(Boolean).length}/${kept.length} shown, ${Object.keys(after).length} stored${kept.every(Boolean) ? '' : ' – wrong: ' + Object.keys(want).filter((k, i) => !kept[i]).join(', ')}`);
  const shot2 = (await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64');
  // back to original: one part
  await page.click('#paint'); await sleep(200);
  await swatch(page, 9);
  const [rid] = t.parts.at(-1);
  const rp = await tap(page, rid);
  check(`${name}: "back to original" resets ${rid}`, rp && (await V(page, 'paintOf', [rp.unit])) === null && !(rp.unit in (await V(page, 'painted'))));
  // long press: the whole object (both sides)
  const box = await page.locator('#swatches .reset').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await sleep(900); await page.mouse.up();
  await sleep(300);
  const left = await V(page, 'painted'), still = await Promise.all(Object.keys(want).map(k => V(page, 'paintOf', [k])));
  const stored = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('khampha.paint.')).map(k => [k, Object.keys(JSON.parse(localStorage.getItem(k))).length]));
  check(`${name}: long press on reset → whole object back to its own colours`, Object.keys(left).length === 0 && still.every(v => v === null) && stored.every(([, n]) => n === 0), JSON.stringify(stored));
  // close the palette: exploring again (name + flash, and movement where the part has one)
  await page.click('#paint'); await sleep(200);
  await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
  const ep = await tap(page, t.parts[0][0]);
  await V(page, 'flashAt', [0.8]); await sleep(200);
  const lit = (await V(page, 'glow')).some(([, v]) => v);
  await V(page, 'flashAt', [null]);
  const elb = await label(page);
  check(`${name}: palette closed → normal explore mode (name + amber flash)`, ep && elb !== '' && lit && !(await page.isVisible('#swatches')), `"${elb}", amber ${lit}`);
  tiles.push({ b64: shot1, label: `${name}: đã tô` }, { b64: shot2, label: `${name}: sau khi tải lại` });
  if (t === PLAN.at(-1)) {
    // solar system: no palette
    await page.goto(BASE + '#solar');
    await ready(page, 'solar');
    check('solar: no paint button', !(await page.isVisible('#paint')));
    const b64 = await page.evaluate(async ({ items }) => {
      const imgs = [];
      for (const it of items) { const im = new Image(); im.src = 'data:image/jpeg;base64,' + it.b64; await im.decode(); imgs.push(im); }
      const cols = 2, w = imgs[0].width / 2, h = imgs[0].height / 2, cv = new OffscreenCanvas(w * cols, h * Math.ceil(imgs.length / cols)), x = cv.getContext('2d');
      imgs.forEach((im, i) => {
        const X = (i % cols) * w, Y = Math.floor(i / cols) * h;
        x.drawImage(im, X, Y, w, h); x.strokeStyle = '#888'; x.strokeRect(X, Y, w, h);
        x.font = 'bold 18px sans-serif'; x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(X + 2, Y + 2, x.measureText(items[i].label).width + 14, 30); x.fillStyle = '#000'; x.fillText(items[i].label, X + 8, Y + 24);
      });
      const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.75 }); const a = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (const v of a) s += String.fromCharCode(v); return btoa(s);
    }, { items: tiles });
    writeFileSync(join(OUT, 'paint-sheet.jpeg'), Buffer.from(b64, 'base64'));
  }
  await context.close();
}
const errs = results.errors.filter(e => !/GL Driver Message|GPU stall/.test(e));
check('zero console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok);
console.log(bad.length ? `${bad.length} FAILED of ${results.checks.length}` : `ALL PASS (${results.checks.length} checks) → ${OUT}`);
await browser.close();
process.exit(bad.length ? 1 : 0);
