// node tools/fix-car.mjs – one-off fixes to objects/car/model.glb (ticket #4, run once; kept for the record):
//  1. the licence plate gets the made-up plate (tools/car-plate.png) as its own texture; the old Khronos logo image
//     (also used, by mistake, as the emissive map of rims / mirror / brake / hardware) is removed for good;
//  3. the tyre sidewall's colour texture (KHRONOS + 3D Commerce logos printed in white/green) becomes its
//     plain rubber colour; the moulded sidewall relief (normal map) stays.
//  2. the front wheels stand straight (the model had them turned ~30°): each front wheel node is turned
//     about the vertical through its own hub (= the node origin) until its axle is the car's x axis.
// Needs GT_DIR (see tools/gt.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIO, fn, sharp } from './gt.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../objects/car');
const io = await makeIO();
const doc = await io.read(join(DIR, 'model.glb'));
const root = doc.getRoot();

// 1. plate texture, logo out
const lic = root.listMaterials().find(m => m.getName() === 'License');
const logo = lic.getBaseColorTexture();
if (logo.getName() !== 'plate') { // (the script can be run again: each step is done only once)
const plate = doc.createTexture('plate').setMimeType('image/webp')
  .setImage(await sharp(readFileSync(join(DIR, '../../tools/car-plate.png'))).webp({ quality: 90 }).toBuffer());
lic.setBaseColorTexture(plate);
for (const m of root.listMaterials()) if (m.getEmissiveTexture() === logo) {
  m.setEmissiveTexture(null).setEmissiveFactor([0, 0, 0]);
  console.log('emissive logo map removed from', JSON.stringify(m.getName()));
}
logo.dispose();
}

// 3. tyre sidewall without logos
const side = root.listMaterials().find(m => m.getName() === 'Tireside');
const st = side.getBaseColorTexture();
if (st && st.getName() !== 'tyre-plain') {
  const img = sharp(Buffer.from(st.getImage()));
  const { dominant } = await img.stats();
  const { channels } = await img.stats();
  const rgb = channels.slice(0, 3).map(c => Math.round(c.mean)); // the logos are a tiny share of the image
  console.log('tyre sidewall colour', rgb.join(','), 'dominant', JSON.stringify(dominant));
  st.setName('tyre-plain').setMimeType('image/webp')
    .setImage(await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).webp({ lossless: true }).toBuffer());
}

// 2. front wheels straight
const q = {
  mul: (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]],
  inv: a => [-a[0], -a[1], -a[2], a[3]],
  rot: (a, v) => { const p = q.mul(q.mul(a, [...v, 0]), q.inv(a)); return p.slice(0, 3); },
  axis: (v, t) => [v[0] * Math.sin(t / 2), v[1] * Math.sin(t / 2), v[2] * Math.sin(t / 2), Math.cos(t / 2)],
};
for (const n of root.listNodes().filter(n => /^WheelFront[LR]$/.test(n.getName()))) {
  const parentQ = n.getParentNode().getWorldRotation?.() ?? [0, 0, 0, 1];
  const world = q.mul(parentQ, n.getRotation());
  const a = q.rot(world, [1, 0, 0]);              // the axle in world space
  const yaw = -Math.atan2(-a[2], a[0]);           // turn about +y that brings it onto +x
  const fix = q.axis([0, 1, 0], yaw);
  const local = q.mul(q.mul(q.inv(parentQ), fix), world);
  n.setRotation(local);
  console.log(n.getName(), 'axle', a.map(v => v.toFixed(3)).join(','), '→ turned', (yaw * 180 / Math.PI).toFixed(1) + '°', '→', q.rot(q.mul(parentQ, local), [1, 0, 0]).map(v => v.toFixed(4)).join(','));
}

await doc.transform(fn.prune());
writeFileSync(join(DIR, 'model.glb'), await io.writeBinary(doc));
console.log('wrote objects/car/model.glb');
