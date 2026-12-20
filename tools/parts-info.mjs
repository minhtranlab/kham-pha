// node tools/parts-info.mjs <id> – prints every unit's rest-pose box (world = model centred on the floor):
// centre, size, plus the object's size. Used to choose camera "view" presets in config.json.
import { serve } from './serve.mjs';
import { chromium } from './pw.mjs';

const id = process.argv[2] || 'car';
const srv = await serve(8792);
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
page.on('pageerror', e => console.log('pageerror', String(e)));
await page.goto(`http://localhost:8792/#${id}`);
await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
const out = await page.evaluate(() => {
  const { cur, THREE } = KhamPha.viewer.internals();
  const f = v => v.toArray().map(x => +x.toFixed(2));
  const rows = [`object size ${f(cur.size)} centre ${f(cur.center)} maxDim ${cur.maxDim.toFixed(2)}`];
  for (const [k, u] of cur.data) {
    if (k.includes('~')) continue;
    rows.push(`${k.padEnd(22)} c ${JSON.stringify(f(u.center))}  size ${JSON.stringify(f(u.box.getSize(new THREE.Vector3())))}`);
    for (const [kid, b] of u.kidBox) rows.push(`   /${kid.id.padEnd(18)} c ${JSON.stringify(f(b.getCenter(new THREE.Vector3())))}  size ${JSON.stringify(f(b.getSize(new THREE.Vector3())))}`);
  }
  return rows.join('\n');
});
console.log(out);
await browser.close();
srv.close();
