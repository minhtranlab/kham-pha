// node tools/render-face.mjs – the round pictures of "build a person" (#18): objects/body/face/<feature>-<choice>.jpg
// (each choice on the mannequin, close up on that feature) and cat-<feature>.jpg (the feature buttons, default face).
// Renders the app itself (headless Chrome; needs PW_DIR, see tools/pw.mjs). Run again after changing js/face.js.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = join(ROOT, 'objects/body/face');
mkdirSync(OUT, { recursive: true });
const srv = await serve(8797);
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 200, height: 200 }, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('pageerror', String(e)));
await page.addInitScript(() => { localStorage.removeItem('khampha.face'); localStorage.removeItem('khampha.paint.body'); });
await page.goto('http://localhost:8797/#body');
await page.waitForSelector('body[data-ready="body"]', { timeout: 180000 });
await page.addStyleTag({ content: '#obj>*:not(#stage){display:none!important}' });
// camera per feature: target (body coordinates), direction, distance (m)
const CAM = {
  hair: { t: [0, 1.565, 0.075], dir: [0.55, 0.3, 1], d: 0.46 },
  eyes: { t: [0, 1.552, 0.18], dir: [0.12, 0.04, 1], d: 0.2 },
  nose: { t: [0, 1.518, 0.19], dir: [0.9, 0.05, 1], d: 0.13 },
  mouth: { t: [0, 1.48, 0.19], dir: [0.18, -0.02, 1], d: 0.12 },
  ears: { t: [0.088, 1.545, 0.075], dir: [1, 0.08, 0.05], d: 0.15 },
};
const opts = await page.evaluate(() => import('./js/face.js').then(m => ({ OPTIONS: m.OPTIONS, DEFAULT: m.DEFAULT })));
async function shot(file, feature, choice) {
  await page.evaluate(([c, def, cam]) => {
    const v = KhamPha.viewer, { cur, cam: camera, ctr, THREE } = v.internals();
    v.setFace({ ...def, ...c });
    ctr.minDistance = 0.001;
    const t = cur.root.localToWorld(new THREE.Vector3(...cam.t));
    ctr.target.copy(t); camera.position.copy(t).addScaledVector(new THREE.Vector3(...cam.dir).normalize(), cam.d); ctr.update();
  }, [choice, opts.DEFAULT, CAM[feature]]);
  await sleep(500);
  writeFileSync(join(OUT, file), await page.screenshot({ type: 'jpeg', quality: 82 }));
}
for (const f of Object.keys(opts.OPTIONS)) {
  await shot(`cat-${f}.jpg`, f, {});
  for (const o of opts.OPTIONS[f]) await shot(`${f}-${o}.jpg`, f, { [f]: o, ...(f === 'ears' ? { hair: 'bald' } : {}) });
}
console.log('wrote', OUT);
await browser.close();
srv.close();
