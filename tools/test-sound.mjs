// node tools/test-sound.mjs [--url https://…/kham-pha/]
// Ticket #11 (sounds) in one run (headless Chrome, SwiftShader; needs PW_DIR, see tools/pw.mjs). Every part with a
// "sound" is tapped: its sound starts the right number of times at the right moment (log of real starts, see
// js/sound.js), fast repeated taps never pile a sound up, paint mode and the solar system stay silent, every
// sound file decodes, 0 console errors. Writes tools/out/sound/results.json. Exit 1 on failure.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/sound')));
let BASE = arg('--url');
if (!BASE) { const port = +process.env.PORT || 8768; await serve(port); BASE = `http://localhost:${port}/`; }
mkdirSync(OUT, { recursive: true });
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const VIEWS = [null, [0.3, 0.5, -1], [1, 0.35, 0], [-1, 0.35, 0.3], [0.5, 1, 0.3]];
async function point(page, id, kid) {
  for (const d of VIEWS) {
    if (d) { await V(page, 'look', [d]); await sleep(120); }
    const p = await V(page, 'probe', [id, kid]);
    if (p) return p;
  }
  return null;
}
const sounds = page => page.evaluate(() => KhamPha.sounds.splice(0));
async function open(page, id, inside) {
  await page.goto(BASE + '#' + id);
  await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
  await sleep(700);
  if (inside) { await page.click('#xray'); await sleep(300); while (await V(page, 'fading')) await sleep(100); }
  await page.evaluate(() => { window.__taps = []; addEventListener('pointerup', e => __taps.push(e.timeStamp), true); });
  await page.mouse.click(5, 400); // a first touch (iOS unlock) on empty space
  await sleep(200);
  await sounds(page);
}
async function quiet(page) { while (await V(page, 'moving')) await sleep(150); await sleep(300); await sounds(page); }

// obj, inside, part, [kid], sound name, starts, [seconds of the starts after the tap], wait (s)
const PLAN = [
  ['car', false, 'steering', 'horn', 'horn', [0], true],
  ['car', false, 'engine', null, 'engine', [0], true],
  ['car', false, 'accelerator', null, 'engine', [0], true],
  ['car', false, 'door', null, 'door', [3.15]],
  ['car', false, 'wiper', null, 'wiper', [0]],
  ['car', false, 'turnsignal', null, 'tick', [0]],
  ['rover', false, 'wheel', null, 'gravel', [0]],
  ['rover', false, 'helicopter', null, 'rotor', [0]],
  ['rover', false, 'mast', null, 'servo', [0.4, 4.6]],
  ['rover', false, 'arm', null, 'servo', [0.4, 3.5, 6.6]],
  ['dino', false, 'head', null, 'roar', [0]],
  ['dino', false, 'frontleg', null, 'step', [1.55]],
  ['dino', false, 'backleg', null, 'step', [1.55]],
  ['dino', false, 'tail', null, 'swish', [0.35, 2.35]],
  ['dino', true, 'skull', null, 'roar', [0.3]],
  ['shuttle', false, 'engines', null, 'launch', [0]],
  ['shuttle', false, 'booster', null, 'separate', [0.15]],
  ['shuttle', false, 'tank', null, 'separate', [0.15]],
  ['shuttle', false, 'body', null, 'launch', [0]],
  ['firetruck', false, 'siren', null, 'siren', [0]],
  ['firetruck', false, 'cab', null, 'airhorn', [0]],
  ['firetruck', false, 'ladder', null, 'hydraulic', [0, 2.7, 5.4]],
  ['firetruck', false, 'cannon', null, 'water', [1.5]],
  ['firetruck', false, 'outrigger', null, 'hydraulic', [0]],
  ['firetruck', false, 'turntable', null, 'hydraulic', [0]],
  ['firetruck', false, 'door', null, 'door', [3.15]],
];
// #16 body: heart and lungs are tested in tools/test-body.mjs (they sit in x-ray layers)
const ONLY = arg('--only'); // car | rover | dino | dino+ | solar | shuttle | firetruck
const groups = [...new Set(PLAN.map(p => p[0] + (p[1] ? '+' : '')))].filter(g => !ONLY || g === ONLY);
for (const g of groups) {
  const [obj, inside] = [g.replace('+', ''), g.endsWith('+')];
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  page.on('pageerror', e => results.errors.push(String(e)));
  await open(page, obj, inside);
  let see = false;
  for (const [, , id, kid, name, at, xr = false] of PLAN.filter(p => p[0] === obj && p[1] === inside)) {
    await quiet(page);
    if (xr !== see) { await page.click('#xray'); see = xr; await sleep(400); } // inside parts: x-ray on
    await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
    await page.mouse.click(5, 400); await sleep(100);
    let p = await point(page, id);
    if (!p) { check(`${obj}: ${id} found`, false); continue; }
    await page.mouse.click(p.x, p.y);
    if (kid) { // the sub-piece on the second tap
      await sleep(400); await quiet(page);
      p = await V(page, 'probe', [id, kid]);
      if (!p) { check(`${obj}: ${id}/${kid} found`, false); continue; }
      await page.mouse.click(p.x, p.y);
    }
    await sleep((Math.max(...at) + 1.2) * 1000);
    const log = (await sounds(page)).filter(s => s.t > 0);
    const got = log.filter(s => s.name === name);
    const tap = await page.evaluate(() => __taps[__taps.length - 1]); // the tap, as the page saw it
    const times = got.map(s => +((s.t - tap) / 1000).toFixed(2));
    // in the test browser (software graphics) finding the tapped part takes ~0.2–0.6 s before anything starts
    // (movement and sound alike): 0.8 s allowed; the starts themselves are timed on the audio clock
    const okTimes = times.length === at.length && times.every((t, i) => t - at[i] > -0.05 && t - at[i] < 0.8);
    check(`${obj}${inside ? ' skeleton' : ''}: ${kid || id} → "${name}" ×${at.length} at ${at.join(', ')} s`, okTimes && log.length === got.length, `starts at ${times.join(', ')} s; others: ${log.filter(s => s.name !== name).map(s => s.name).join(',') || 'none'}`);
  }
  // fast taps: the same part 5 times in ~1 s → its sound starts once
  const fast = { car: 'wiper', rover: 'helicopter', dino: 'head' }[obj];
  if (fast && !inside) {
    await quiet(page);
    await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
    await page.mouse.click(5, 400); await sleep(100);
    const p = await point(page, fast);
    for (let i = 0; i < 5; i++) { await page.mouse.click(p.x, p.y); await sleep(200); }
    await sleep(800);
    const log = await sounds(page);
    check(`${obj}: ${fast} tapped 5× fast → one sound`, log.length === 1, log.map(s => s.name).join(','));
  }
  if (obj === 'car') { // paint mode: silent
    await quiet(page);
    if (!see) { await page.click('#xray'); see = true; await sleep(400); }
    await page.click('#paint'); await sleep(200);
    await page.click('#fit'); await sleep(200); while (await V(page, 'gliding')) await sleep(100);
    const p = await point(page, 'engine');
    await page.mouse.click(p.x, p.y); await sleep(1500);
    const log = await sounds(page);
    check('car: paint mode tap on Động cơ → no sound', log.length === 0, log.map(s => s.name).join(',') || 'none');
    await page.click('#paint'); await sleep(200);
    // every sound file decodes
    const dec = await page.evaluate(async () => {
      const m = await fetch('sounds/sounds.json').then(r => r.json()), c = new AudioContext(), out = {};
      for (const [k, v] of Object.entries(m)) {
        const a = await fetch('sounds/' + v.file).then(r => r.arrayBuffer()), kb = Math.round(a.byteLength / 1024);
        const b = await c.decodeAudioData(a); // (takes the bytes away)
        out[k] = [+b.duration.toFixed(2), kb];
      }
      return out;
    });
    const ok = Object.values(dec).every(([d, kb]) => d > 0.2 && d < 4.5 && kb <= 60);
    check(`all ${Object.keys(dec).length} sound files decode, 0.2–4.5 s, ≤ 60 KB`, ok, Object.entries(dec).map(([k, [d, kb]]) => `${k} ${d}s ${kb}KB`).join(' · '));
  }
  await context.close();
}
if (!ONLY || ONLY === 'solar') { // solar system: silent
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  await open(page, 'solar');
  let n = 0;
  for (const id of ['earth', 'jupiter', 'sun']) { const p = await V(page, 'probe', [id]); if (p) { await page.mouse.click(p.x, p.y); n++; await sleep(800); } }
  const log = await sounds(page);
  check(`solar system: ${n} bodies tapped → no sound`, n >= 2 && log.length === 0, log.map(s => s.name).join(',') || 'none');
  await context.close();
}
if (!ONLY || ONLY === 'offline') { // offline after the first open: every sound comes from the cache
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
  await page.goto(BASE + '#car');
  await page.waitForSelector('body[data-ready="car"]', { timeout: 120000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 60000 });
  await sleep(4000);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('body[data-ready="car"]', { timeout: 120000 });
  const got = await page.evaluate(async () => {
    const m = await fetch('sounds/sounds.json').then(r => r.json()), c = new AudioContext();
    let ok = 0;
    for (const v of Object.values(m)) { try { await c.decodeAudioData(await fetch('sounds/' + v.file).then(r => r.arrayBuffer())); ok++; } catch (e) { /* missing */ } }
    return [ok, Object.keys(m).length];
  });
  await sounds(page);
  const p = await point(page, 'wiper');
  await page.mouse.click(p.x, p.y); await sleep(1200);
  const log = await sounds(page);
  check(`offline: ${got[0]}/${got[1]} sounds from the cache, a tap still plays its sound`, got[0] === got[1] && log.includes ? log.some(x => x.name === 'wiper') : false, log.map(x => x.name).join(','));
  await context.close();
}
check('0 console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const failed = results.checks.filter(c => !c.ok).length;
console.log(`\n${results.checks.length - failed}/${results.checks.length} passed`);
process.exit(failed ? 1 : 0);
