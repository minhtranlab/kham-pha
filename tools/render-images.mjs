// node tools/render-images.mjs <id> [--icons]
// Renders objects/<id>/thumb.png (transparent PNG of the model, home view) with headless Chrome.
// --icons also writes icons/icon-180|192|512.png (the render on the app's grey background, no text).
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { chromium, sleep } from './pw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const id = process.argv[2] || 'car';
const icons = process.argv.includes('--icons');
const PORT = 8790;

const srv = await serve(PORT);
const browser = await chromium();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 3, colorScheme: 'light' });
await page.goto(`http://localhost:${PORT}/#${id}`);
await page.waitForSelector(`body[data-ready="${id}"]`, { timeout: 60000 });
await page.addStyleTag({ content: 'body{background:none!important}#obj>*:not(#stage){display:none!important}' });
await page.mouse.move(500, 350);
for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 120); await sleep(100); } // step back so the soft shadow is not cut
await sleep(2000);
const shot = await page.locator('#stage').screenshot({ omitBackground: true });

// trim transparent edges, scale, and (optionally) compose icons – done in the page with a canvas
const out = await page.evaluate(async ({ b64, icons }) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + b64;
  await img.decode();
  const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d');
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, img.width, img.height).data;
  const bbox = min => { // box of pixels with alpha > min
    let l = img.width, t = img.height, r = 0, b = 0;
    for (let y = 0; y < img.height; y++) for (let i = 0; i < img.width; i++) {
      if (d[(y * img.width + i) * 4 + 3] > min) { l = Math.min(l, i); r = Math.max(r, i); t = Math.min(t, y); b = Math.max(b, y); }
    }
    return { l, t, w: r - l + 1, h: b - t + 1 };
  };
  const { l, t, w, h } = bbox(2);   // model + its soft shadow
  const car = bbox(200);            // the model alone (for icons)
  const pad = Math.round(w * 0.03);
  const W = 960, s = (W - 2 * pad) / w, H = Math.round(h * s + 2 * pad);
  const toB64 = async cv => { const blob = await cv.convertToBlob({ type: 'image/png' }); const a = new Uint8Array(await blob.arrayBuffer()); let str = ''; for (const v of a) str += String.fromCharCode(v); return btoa(str); };
  const th = new OffscreenCanvas(W, H), tx = th.getContext('2d');
  tx.imageSmoothingQuality = 'high';
  tx.drawImage(img, l, t, w, h, pad, pad, w * s, h * s);
  const res = { thumb: await toB64(th) };
  if (icons) {
    for (const n of [180, 192, 512]) {
      const ic = new OffscreenCanvas(n, n), ix = ic.getContext('2d');
      const g = ix.createLinearGradient(0, 0, 0, n);
      g.addColorStop(0, '#E6E4DF'); g.addColorStop(0.55, '#E6E4DF'); g.addColorStop(1, '#CDC9C1');
      ix.fillStyle = g; ix.fillRect(0, 0, n, n);
      ix.imageSmoothingQuality = 'high';
      const k = n * 0.78 / car.w; // model 78 % wide: stays inside the maskable safe circle
      ix.drawImage(img, n / 2 - (car.l + car.w / 2) * k, n / 2 + n * 0.02 - (car.t + car.h / 2) * k, img.width * k, img.height * k);
      res['icon-' + n] = await toB64(ic);
    }
  }
  return res;
}, { b64: shot.toString('base64'), icons });

writeFileSync(join(ROOT, 'objects', id, 'thumb.png'), Buffer.from(out.thumb, 'base64'));
console.log('wrote objects/' + id + '/thumb.png');
for (const n of [180, 192, 512]) if (out['icon-' + n]) {
  writeFileSync(join(ROOT, 'icons', `icon-${n}.png`), Buffer.from(out['icon-' + n], 'base64'));
  console.log(`wrote icons/icon-${n}.png`);
}
await browser.close();
srv.close();
