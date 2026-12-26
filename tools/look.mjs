// node tools/look.mjs <id> <out.png> '<json list of shots>' – debug render sheet of one object in the app.
// Each shot: {"dir":[x,y,z], "dist":1, "hl":{"<regex on node names>":"#rrggbb", …}, "label":"…",
//             "target":[x,y,z] (model coordinates of the root) or "<node name>", "xray":false, "run":"<js>",
//             "taps":[{"id":"door"},{"id":"@sel","kid":"handle","wait":500}]}
// Nodes matching a regex are drawn flat in that colour (meshes below them too). Tiles are 600×420.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const [id, out, json] = process.argv.slice(2);
const shots = JSON.parse(json);
const srv = await serve(+process.env.PORT || 8791);
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 600, height: 420 }, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('pageerror', String(e)));
page.on('console', m => console.log('console:', m.text()));
await page.goto(`http://localhost:${process.env.PORT || 8791}/#${id}`);
await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 120000 });
await page.addStyleTag({ content: '#obj>*:not(#stage){display:none!important}' });
const bufs = [];
for (const s of shots) {
  await page.evaluate(async s => {
    const v = KhamPha.viewer, { cur, cam, ctr, THREE } = v.internals();
    cur.root.traverse(m => { if (m.userData.dbgOrig) { m.material = m.userData.dbgOrig; delete m.userData.dbgOrig; } });
    if (s.xray != null) { const b = document.getElementById('xray'); if ((b.getAttribute('aria-pressed') === 'true') !== s.xray) b.click(); }
    cur.root.traverse(m => {
      if (!m.isMesh || m.userData.overlay) return;
      for (const [re, col] of Object.entries(s.hl || {})) {
        let hit = false;
        for (let n = m; n; n = n.parent) if (n.name && new RegExp(re).test(n.name)) { hit = true; break; }
        if (hit) { m.userData.dbgOrig ??= m.material; m.material = new THREE.MeshBasicMaterial({ color: col }); }
      }
    });
    v.lookFrom(s.dir || [1, 0.42, 1.15], s.dist || 1);
    if (s.target) {
      const t = typeof s.target === 'string' ? new THREE.Box3().setFromObject(cur.root.getObjectByName(s.target)).getCenter(new THREE.Vector3())
        : cur.root.localToWorld(new THREE.Vector3(...s.target));
      const d = cam.position.clone().sub(ctr.target);
      ctr.target.copy(t); cam.position.copy(t).add(d); ctr.update();
    }
    if (s.run) await (new (Object.getPrototypeOf(async function () {}).constructor)('v', 'THREE', 'cur', s.run))(v, THREE, cur);
  }, s);
  for (const t of s.taps || []) { // real mouse taps: {"id":"<part or unit, or @sel = the selected unit>", "kid", "wait"}
    const p = await page.evaluate(t => { const v = KhamPha.viewer; const id = t.id === '@sel' ? v.selected()?.unit : t.id; return v.probe(id ?? null, t.kid); }, t);
    if (p) await page.mouse.click(p.x, p.y); else console.log('no point for', JSON.stringify(t));
    await sleep(t.wait || 300);
  }
  await sleep(s.wait || 700);
  bufs.push({ b64: (await page.screenshot({ type: 'png' })).toString('base64'), label: s.label || '' });
}
const C = Math.min(4, bufs.length), R = Math.ceil(bufs.length / C);
const sheet = await page.evaluate(async ({ bufs, C, R }) => {
  const cv = new OffscreenCanvas(C * 600, R * 420), x = cv.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
  for (const [i, b] of bufs.entries()) {
    const img = new Image(); img.src = 'data:image/png;base64,' + b.b64; await img.decode();
    const X = (i % C) * 600, Y = Math.floor(i / C) * 420;
    x.drawImage(img, X, Y); x.strokeStyle = '#999'; x.strokeRect(X, Y, 600, 420);
    x.font = 'bold 18px sans-serif'; x.fillStyle = '#000'; x.fillText(b.label, X + 8, Y + 24);
  }
  const blob = await cv.convertToBlob({ type: 'image/png' }); const a = new Uint8Array(await blob.arrayBuffer());
  let s = ''; for (const v of a) s += String.fromCharCode(v); return btoa(s);
}, { bufs, C, R });
writeFileSync(out, Buffer.from(sheet, 'base64'));
console.log('wrote', out);
await browser.close();
srv.close();
