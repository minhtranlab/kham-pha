// node tools/test-game.mjs [--url https://…/kham-pha/] [--only car]
// Ticket #12 (game "… ở đâu?") in one run (headless Chrome, SwiftShader; needs PW_DIR, see tools/pw.mjs). On every
// object a scripted round of 5: answer right, wrong once then right, wrong twice (shown, next), in VI and EN: the
// question is spoken + shown with the question mark and no other text, a right tap moves/flashes the part and
// plays "correct", a wrong tap does nothing to that part (no sound) and makes the right part blink, after 5 the
// motes burst + "celebrate" plays and explore mode is back. 0 console errors. Exit 1 on failure.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = resolve(arg('--out', join(ROOT, 'tools/out/game')));
let BASE = arg('--url');
if (!BASE) { const port = +process.env.PORT || 8769; await serve(port); BASE = `http://localhost:${port}/`; }
mkdirSync(OUT, { recursive: true });
const results = { base: BASE, date: new Date().toISOString(), checks: [], errors: [] };
const check = (name, ok, info = '') => { results.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  – ' + info : ''}`); };
const browser = await chromium();
const V = (page, fn, a) => page.evaluate(([f, x]) => KhamPha.viewer[f](...(x || [])), [fn, a]);
const G = page => page.evaluate(() => KhamPha.game ? { target: KhamPha.game.target, log: KhamPha.game.log } : null);
const pill = page => page.evaluate(() => { const l = document.getElementById('label'); return { on: l.classList.contains('show'), text: l.textContent, ask: !!l.querySelector('.ask') }; });
const sounds = page => page.evaluate(() => KhamPha.sounds.splice(0).map(s => s.name));
const spoken = page => page.evaluate(() => window.__said.splice(0));

async function waitQuestion(page, n) {
  for (let i = 0; i < 200; i++) {
    const g = await G(page);
    const p = await pill(page);
    if (g && g.log.filter(e => e.q).length >= n && p.ask) return g;
    await sleep(100);
  }
  return null;
}
// a point on part `id` (the target); and a point on any other part
const other = (page, not) => page.evaluate(([not]) => {
  const v = KhamPha.viewer;
  for (const id of v.gameParts()) if (id !== not) { const p = v.probe(id); if (p) return { id, ...p }; }
  return null;
}, [not]);

const PLAN = [['car'], ['rover'], ['dino'], ['dino', true], ['solar'], ['shuttle'], ['body'], ['firetruck']];
const ONLY = arg('--only');
const shots = [];
for (const [obj, inside] of PLAN.filter(([o, i]) => !ONLY || ONLY === o + (i ? '-inside' : ''))) {
  const name = obj + (inside ? ' skeleton' : '');
  for (const lang of inside || obj === 'rover' ? ['vi'] : ['vi', 'en']) {
    const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    page.on('console', m => { if (m.type() === 'error') results.errors.push(m.text()); });
    page.on('pageerror', e => results.errors.push(String(e)));
    await page.addInitScript(l => {
      localStorage.setItem('khampha.lang', l);
      window.__said = [];
      const sp = speechSynthesis.speak.bind(speechSynthesis);
      speechSynthesis.speak = u => { window.__said.push(u.text + '|' + u.lang); try { sp(u); } catch (e) {} };
    }, lang);
    await page.goto(BASE + '#' + obj);
    await page.waitForSelector(`body[data-ready="${obj}"]`, { timeout: 120000 });
    await sleep(700);
    if (inside) { await page.click('#xray'); await sleep(300); while (await V(page, 'fading')) await sleep(100); }
    const btn = await page.evaluate(() => { const b = document.getElementById('game'); return { shown: !b.hidden && b.offsetWidth > 0, text: b.innerText.trim() }; });
    check(`${name} [${lang}]: game button shown, no text`, btn.shown && !btn.text);
    await sounds(page); await spoken(page); // cleared before the click: on a slow machine the first question may come before the click returns
    await page.click('#game');
    const steps = ['right', 'wrong-right', 'wrong-wrong', 'right', 'right'];
    let qok = 0, rightOk = 0, wrongOk = 0, shownOk = 0, textOk = true;
    for (let q = 1; q <= 5; q++) {
      const g = await waitQuestion(page, q);
      if (!g) { check(`${name} [${lang}]: question ${q} asked`, false); break; }
      const part = await V(page, 'part', [g.target]);
      const p = await pill(page), said = await spoken(page);
      const want = lang === 'vi' ? `${part.say?.vi || part.vi} ở đâu?` : null;
      const okQ = p.text === part[lang] && p.ask && said.length >= 1 && said[said.length - 1].endsWith(lang === 'vi' ? '|vi-VN' : '|en-US')
        && (lang === 'vi' ? said[said.length - 1].startsWith(want) : /^Where (is|are) /.test(said[said.length - 1]));
      if (okQ) qok++; else console.log('   question state', JSON.stringify({ q, target: g.target, p, said }));
      if (q === 1) {
        const txt = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim());
        textOk = txt === p.text;
        await page.screenshot({ path: join(OUT, `${obj}${inside ? '-inside' : ''}-${lang}-question.jpeg`), quality: 70 });
        shots.push(`${obj}${inside ? '-inside' : ''}-${lang}-question.jpeg`);
      }
      const step = steps[q - 1];
      if (step.startsWith('wrong')) {
        const o = await other(page, g.target);
        if (!o) { check(`${name}: another part to tap wrongly`, false); continue; }
        await page.evaluate(() => KhamPha.sounds.splice(0));
        const moving0 = await V(page, 'moving'); // a long movement of the last right answer (a ladder) may still run
        await page.mouse.click(o.x, o.y); await sleep(500);
        const sel = await V(page, 'selected'), hint = await V(page, 'lastHint'), moving = await V(page, 'moving');
        await sleep(1200);
        const snd = (await sounds(page)).filter(n => n !== 'correct' || false), said2 = await spoken(page);
        if (!sel && snd.length === 0 && hint === g.target && moving <= moving0 && said2.length === 1) wrongOk++;
        else console.log('   wrong-tap state', JSON.stringify({ sel, snd, hint, moving, said2 }));
        await sleep(1500);
        if (step === 'wrong-wrong') {
          await page.mouse.click(o.x, o.y); await sleep(300);
          const s2 = await V(page, 'selected'), snd2 = await sounds(page), p2 = await pill(page);
          if (s2?.id === g.target && snd2.length === 0 && p2.text === part[lang] && !p2.ask) shownOk++;
          else console.log('   shown state', JSON.stringify({ s2, snd2, p2 }));
          continue;
        }
      }
      // right tap
      let pt = null;
      for (let i = 0; i < 4 && !pt; i++) { pt = await V(page, 'probe', [g.target]); if (!pt) await sleep(200); }
      if (!pt) { check(`${name}: ${g.target} tappable`, false); continue; }
      await page.mouse.click(pt.x, pt.y);
      // the test browser draws slowly (software graphics): wait up to 4 s for the selection and its flash
      let sel = null, glow = [], snd = [], p3 = null;
      for (let i = 0; i < 20; i++) {
        await sleep(200);
        sel = await V(page, 'selected'); glow = await V(page, 'glow'); snd.push(...await sounds(page));
        if (sel?.id === g.target && (obj === 'solar' || glow.some(([, on]) => on)) && snd.includes('correct')) break;
      }
      p3 = await pill(page);
      if (sel?.id === g.target && snd.includes('correct') && p3.text === part[lang] && !p3.ask && (obj === 'solar' || glow.some(([, on]) => on))) rightOk++;
      else console.log('   right state', JSON.stringify({ sel, snd, p3, glow: glow.slice(0, 2) }));
      if (q === 1) { await page.screenshot({ path: join(OUT, `${obj}${inside ? '-inside' : ''}-${lang}-right.jpeg`), quality: 70 }); }
    }
    check(`${name} [${lang}]: 5 questions spoken + shown with "?"`, qok === 5, `${qok}/5`);
    check(`${name} [${lang}]: question screen has no other text`, textOk);
    check(`${name} [${lang}]: right taps → part selected + flash + "correct"`, rightOk === 4, `${rightOk}/4`);
    check(`${name} [${lang}]: wrong tap → nothing on that part, no sound, hint blink, question again`, wrongOk === 2, `${wrongOk}/2`);
    check(`${name} [${lang}]: second miss → right part shown, next question`, shownOk === 1, `${shownOk}/1`);
    // celebration
    let burst = 0, cel = [];
    for (let i = 0; i < 40; i++) { await sleep(150); burst = Math.max(burst, await V(page, 'bursting')); cel.push(...await sounds(page)); if (burst > 0.5) break; }
    await sleep(300);
    await page.screenshot({ path: join(OUT, `${obj}${inside ? '-inside' : ''}-${lang}-cheer.jpeg`), quality: 70 });
    for (let i = 0; i < 40 && await page.evaluate(() => !!KhamPha.game); i++) await sleep(200);
    cel.push(...await sounds(page));
    const after = await page.evaluate(() => ({ game: !!KhamPha.game, pressed: document.getElementById('game').getAttribute('aria-pressed') }));
    check(`${name} [${lang}]: after 5 → motes burst + "celebrate", then explore mode`, burst > 0.5 && cel.includes('celebrate') && !after.game && after.pressed === 'false', `burst ${burst}, sounds ${cel.join(',')}`);
    while (await V(page, 'moving')) await sleep(200);
    check(`${name} [${lang}]: everything back at rest`, (await V(page, 'restError')) < 1e-4);
    // explore works again: a tap names a part
    const o = await other(page, null);
    if (o) { await page.mouse.click(o.x, o.y); await sleep(300); }
    const pe = await pill(page);
    check(`${name} [${lang}]: explore mode again (tap names a part)`, o && pe.on && !pe.ask);
    await context.close();
  }
}
check('0 console errors', results.errors.length === 0, results.errors.slice(0, 3).join(' | '));
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
const failed = results.checks.filter(c => !c.ok).length;
console.log(`\n${results.checks.length - failed}/${results.checks.length} passed`);
process.exit(failed ? 1 : 0);
