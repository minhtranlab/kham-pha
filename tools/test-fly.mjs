// node tools/test-fly.mjs [--url https://…/kham-pha/] [--out folder] [--quick]
// Ticket #13 (solar system: the Sun flies through the Milky Way) in one run (headless Chrome, SwiftShader; needs
// PW_DIR, see tools/pw.mjs). The fly button (no text) only on the solar system; on: the plane tilts, the round
// paths fade, the Sun flies and every planet draws a trail that is a helix (same distance from the Sun all along,
// turning at least about once, stretched back along the way the Sun flies; ≤ `points` points); taps give
// name + voice only (camera still, no amber) and the orbits keep running; the game button still works and a fly
// switch ends a round; off: back to the normal view, trails gone. Game: small bodies (Mercury, Moon) can be asked,
// and a tap on them really takes them. Home and back: normal view. 0 console errors. Exit 1 on failure.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/fly')));
const QUICK = process.argv.includes('--quick');
let BASE = arg('--url');
if (!BASE) { const port = +process.env.PORT || 8772; await serve(port); BASE = `http://localhost:${port}/`; }
mkdirSync(OUT, { recursive: true });
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [], numbers: {} };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const pill = page => page.evaluate(() => { const l = document.getElementById('label'); return { on: l.classList.contains('show'), text: l.textContent }; });
const pressed = (page, id) => page.evaluate(i => document.getElementById(i).getAttribute('aria-pressed'), id);
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };
const near = (a, b, e = 1e-3) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);
const shot = (page, n) => page.screenshot({ path: join(OUT, n + '.jpeg'), type: 'jpeg', quality: 82 });

const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(120000);
page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
page.on('pageerror', e => results.errors.push(String(e)));
await page.addInitScript(() => {
  localStorage.setItem('khampha.lang', 'vi');
  window.__said = [];
  const sp = speechSynthesis.speak.bind(speechSynthesis);
  speechSynthesis.speak = u => { window.__said.push(u.text + '|' + u.lang); try { sp(u); } catch (e) {} };
});
const open = async id => { await page.goto(BASE + '#' + id); await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 }); await sleep(800); };

// 1. the button: only on the solar system, no text
await open('car');
check('car: no fly button', await page.evaluate(() => document.getElementById('fly').hidden));
await open('solar');
const btn = await page.evaluate(() => { const b = document.getElementById('fly'); return { shown: !b.hidden && b.offsetWidth > 0, text: b.innerText.trim() }; });
check('solar: fly button shown, no text', btn.shown && !btn.text);
await shot(page, '01-off');
const guidesOn = () => page.evaluate(() => KhamPha.viewer.internals().cur.guides.filter(m => m.visible && m.material.opacity > 0.01).length);
const g0 = await guidesOn();

// 2. game: small bodies can be asked in the normal view, and a tap on their middle takes them
const small = { mercury: 0, moon: 0, tapped: 0, tries: 0 };
for (let i = 0; i < (QUICK ? 4 : 10); i++) {
  const ids = await V(page, 'gameParts');
  for (const id of ['mercury', 'moon'].filter(x => ids.includes(x))) {
    small[id]++;
    const pt = await page.evaluate(id => {
      const { cur, cam, THREE } = KhamPha.viewer.internals(), m = cur.units.get(id)[0], r = document.querySelector('#stage canvas').getBoundingClientRect();
      const c = m.getWorldPosition(new THREE.Vector3()).project(cam);
      return { x: r.left + (c.x + 1) / 2 * r.width, y: r.top + (1 - c.y) / 2 * r.height };
    }, id);
    await page.mouse.click(pt.x, pt.y);
    small.tries++;
    if ((await V(page, 'selected'))?.id === id) small.tapped++;
    await page.mouse.click(5, 400); // empty space: deselect
  }
  await page.evaluate(() => KhamPha.viewer.speed(30)); await sleep(500); await page.evaluate(() => KhamPha.viewer.speed(1));
}
results.numbers.small = small;
check('game: Mercury / Moon can be asked', small.mercury + small.moon > 0, JSON.stringify(small));
check('game: an asked small body is taken by a tap on it', small.tries > 0 && small.tapped === small.tries, `${small.tapped}/${small.tries}`);

// 3. fly on
await page.click('#fly');
check('fly on: button pressed', await pressed(page, 'fly') === 'true');
await until(async () => (await V(page, 'flying'))?.k === 1 && !(await V(page, 'gliding')), 15000);
const f1 = await V(page, 'flying');
check('fly on: plane tilted, camera glided', f1?.k === 1 && !(await V(page, 'gliding')), JSON.stringify(f1));
check('fly on: round paths faded away', g0 > 0 && (await guidesOn()) === 0, `${g0} → ${await guidesOn()}`);
check('fly on: drifting stars', f1?.dust === true);
await sleep(1500);
await shot(page, '02-on-start');
// let the trails grow (movement clock × 3)
await page.evaluate(() => KhamPha.viewer.speed(3));
await until(async () => (await V(page, 'trail', [1]))?.full > 40, 120000);
await page.evaluate(() => KhamPha.viewer.speed(1));
await sleep(500);
await shot(page, '03-on-helix');

// helix: rebuild each trail point's place on its orbit (add back how far the Sun flew since) – the same
// distance from the Sun all along, the angle turning steadily; and the trail itself stretched back along the way
const helix = [];
for (let i = 1; i <= 8; i++) {
  const t = await V(page, 'trail', [i]);
  const pts = t.points.map((p, j) => [p, t.ages[j]]).filter(([, a]) => a <= t.full - 0.5);
  const dir = t.dir, n = t.normal;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const q = pts.map(([p, a]) => p.map((v, k) => v + dir[k] * t.pace * a));
  const rs = q.map(v => Math.hypot(...v)), mean = rs.reduce((s, x) => s + x, 0) / rs.length, spread = Math.max(...rs.map(r => Math.abs(r - mean))) / mean;
  const off = Math.max(...q.map(v => Math.abs(dot(v, n)))) / mean; // stays in the orbit plane
  const e1 = [n[1], -n[0], 0].map(v => v / Math.hypot(n[0], n[1])), e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  let turn = 0;
  for (let j = 1; j < q.length; j++) {
    let d = Math.atan2(dot(q[j], e2), dot(q[j], e1)) - Math.atan2(dot(q[j - 1], e2), dot(q[j - 1], e1));
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    turn += d;
  }
  const along = Math.max(...pts.map(([p]) => dot(p, dir))) - Math.min(...pts.map(([p]) => dot(p, dir)));
  helix.push({ name: t.name, points: t.points.length, used: pts.length, radius: +mean.toFixed(2), spread: +spread.toFixed(3), plane: +off.toFixed(3), turns: +(Math.abs(turn) / 2 / Math.PI).toFixed(2), along: +along.toFixed(1) });
}
results.numbers.helix = helix;
console.log(helix.map(h => `${h.name}: r ${h.radius} ±${(h.spread * 100).toFixed(1)}% · ${h.turns} turns · ${h.along} back · ${h.points} pts`).join('\n'));
check('trails: same distance from the Sun all along (≤ 3 %), near the orbit plane (orbits tilt up to 14°)', helix.every(h => h.spread <= 0.03 && h.plane <= 0.3));
check('trails: stretched back along the way the Sun flies', helix.every(h => h.along > 5));
check('trails: Mercury turns at least once (a helix), all turn', helix[0].turns >= 1 && helix.every(h => h.turns > 0.1), helix.map(h => h.turns).join(' '));
const counts = (await V(page, 'flying')).counts;
check('trails: points capped (≤ 200 each)', counts.every(c => c <= 200), counts.join(' '));

// 4. taps while flying: name + voice, camera still, no amber, orbits keep running
let tapsOk = 0;
const TAPS = [['earth', 'Trái Đất'], ['jupiter', 'Sao Mộc'], ['sun', 'Mặt Trời'], ['saturn', 'Sao Thổ']];
for (const [id, vi] of TAPS) {
  const p = await V(page, 'probe', [id]);
  if (!p) { console.log('  no point on', id); continue; }
  await page.evaluate(() => window.__said.splice(0));
  const cam0 = await V(page, 'camera'), orb0 = (await V(page, 'orbits')).earth_orbit.a;
  await page.mouse.click(p.x, p.y);
  await sleep(700);
  const lb = await pill(page), said = await page.evaluate(() => window.__said.splice(0)), cam1 = await V(page, 'camera');
  const glow = await V(page, 'glow'), orb1 = (await V(page, 'orbits')).earth_orbit.a, sel = await V(page, 'selected');
  const ok = sel?.id === id && lb.on && lb.text === vi && said.some(s => s.startsWith(vi)) && near(cam0, cam1, 1e-3) && glow.every(g => !g[1]) && orb1 > orb0;
  if (ok) tapsOk++;
  else console.log('  tap', id, JSON.stringify({ sel, lb, said, cam: near(cam0, cam1, 1e-3), glow, orb0, orb1 }));
  if (id === 'earth') await shot(page, '04-on-tap-earth');
}
check('taps while flying: name + voice, camera still, no amber, orbits run', tapsOk === TAPS.length, `${tapsOk}/${TAPS.length}`);

// 5. the game while flying; switching fly ends the round
await page.mouse.click(5, 400);
const camF = await V(page, 'camera');
await page.click('#game');
const asked = await until(() => page.evaluate(() => !!KhamPha.game?.target), 15000);
await sleep(300);
check('game while flying: a question comes, still flying, the fly view kept', asked && (await V(page, 'flying')).on && near(camF, await V(page, 'camera'), 1e-2));
await shot(page, '05-on-game');
await page.click('#fly');
await sleep(300);
check('fly switch ends the game round', await page.evaluate(() => KhamPha.game === null) && await pressed(page, 'game') === 'false' && await pressed(page, 'fly') === 'false');

// 6. off: normal view back, trails gone
await until(async () => { const f = await V(page, 'flying'); return f.k === 0 && f.out === 0 && !(await V(page, 'gliding')); }, 15000);
await sleep(400);
const f2 = await V(page, 'flying'), q = await page.evaluate(() => KhamPha.viewer.internals().main.holder.quaternion.toArray());
check('fly off: plane back, trails gone, stars gone, paths back', f2.counts.every(c => c === 0) && !f2.dust && near(q, [0, 0, 0, 1], 1e-9) && (await guidesOn()) === g0, JSON.stringify(f2));
await shot(page, '06-off-again');

// 7. home while flying, then back: normal view
await page.click('#fly');
await sleep(1500);
await page.click('#back');
await sleep(500);
await open('solar');
check('home while flying, back: fly off, normal view', await pressed(page, 'fly') === 'false' && (await V(page, 'flying')) === null
  && near(await page.evaluate(() => KhamPha.viewer.internals().main.holder.quaternion.toArray()), [0, 0, 0, 1], 1e-9));

// 8. a moment of frames with the trails full (SwiftShader: only a rough number)
await page.click('#fly');
await page.evaluate(() => KhamPha.viewer.speed(3));
await sleep(15000);
await page.evaluate(() => KhamPha.viewer.speed(1));
results.numbers.fps = await page.evaluate(() => new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 3000) requestAnimationFrame(f); else r(+(n / 3).toFixed(1)); }; requestAnimationFrame(f); }));
console.log('fps (SwiftShader):', results.numbers.fps);

check('0 console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.checks.filter(c => !c.ok).length;
console.log(`\n${results.checks.length - bad}/${results.checks.length} passed · ${OUT}`);
process.exit(bad ? 1 : 0);
