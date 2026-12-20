// node tools/build-rover.mjs – builds objects/rover/model.glb from the NASA models (ticket #4):
//   research/rover/models/perseverance.glb + ingenuity.glb (NASA/JPL-Caltech, NASA 3D Resources).
//  1. Ingenuity is merged in (node "Ingenuity"), standing on the ground beside the rover, real size (metres).
//  2. The six wheels (one fused mesh "Wheels_objs") are split by code into six nodes "wheel_<L|R><F|M|B>",
//     each with its origin on its own hub, so each can roll on its own axle.
//  3. Only the NASA clips the app plays are kept (mast up/down, arm out/in with the turret).
//  4. Draco → meshopt, textures → WebP ≤ 2048 px, duplicates and unused data removed. Node names are kept.
// Needs GT_DIR (see tools/gt.mjs). Sources default to ../research/rover/models (read only).
import { writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIO, fn, sharp, MeshoptEncoder } from './gt.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.ROVER_SRC || join(HERE, '../../research/rover/models');
const OUT = join(HERE, '../objects/rover/model.glb');
const HELI_AT = [2.15, 0, -0.95];     // Ingenuity: beside the rover (right of it in the home view), on the ground
const HELI_YAW = -0.6;                // radians about +y
const KEEP_CLIPS = /^(CylinderAction|bottomAction|topAction|Cylinder\.002Action|probeMastAction|arm\.00[234]Action|armAction|turret_objAction|turret_cam_cover_01|turret\.001Action\.001|hingeAction)$/;

const io = await makeIO();
const doc = await io.read(join(SRC, 'perseverance.glb'));
const heli = await io.read(join(SRC, 'ingenuity.glb'));
const root = doc.getRoot();
const scene = root.listScenes()[0];

// 1. Ingenuity -------------------------------------------------------------------------------------
const heliScene = heli.getRoot().listScenes()[0];
const map = fn.mergeDocuments(doc, heli);
const merged = map.get(heliScene);
const heliNode = doc.createNode('Ingenuity').setTranslation(HELI_AT).setRotation([0, Math.sin(HELI_YAW / 2), 0, Math.cos(HELI_YAW / 2)]);
for (const n of merged.listChildren()) { merged.removeChild(n); heliNode.addChild(n); }
merged.dispose();
scene.addChild(heliNode);
// stand it on the ground: lowest point of its meshes at y = 0
{
  let minY = Infinity;
  const v = [0, 0, 0];
  heliNode.traverse(n => {
    const m = n.getMesh(); if (!m) return;
    const W = n.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const a = p.getAttribute('POSITION');
      for (let i = 0; i < a.getCount(); i += 7) { a.getElement(i, v); minY = Math.min(minY, W[1] * v[0] + W[5] * v[1] + W[9] * v[2] + W[13]); }
    }
  });
  const t = heliNode.getTranslation();
  heliNode.setTranslation([t[0], t[1] - minY, t[2]]);
  console.log('Ingenuity lifted by', (-minY).toFixed(3), 'm to stand on the ground');
}

// 2. six wheels ------------------------------------------------------------------------------------
const wheelsNode = root.listNodes().find(n => n.getName() === 'Wheels_objs');
const wmesh = wheelsNode.getMesh();
{
  // connected components (vertices welded by position), then each component goes to the nearest big one (a wheel)
  const groups = []; // per primitive: { prim, compOfTri }
  const comps = [];
  for (const prim of wmesh.listPrimitives()) {
    const idx = prim.getIndices().getArray(), pos = prim.getAttribute('POSITION'), n = pos.getCount();
    const par = new Int32Array(n).map((_, i) => i);
    const find = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const key = new Map(), rep = new Int32Array(n), v = [0, 0, 0];
    for (let i = 0; i < n; i++) { pos.getElement(i, v); const k = v.map(a => Math.round(a * 1e4)).join(','); if (key.has(k)) rep[i] = key.get(k); else { key.set(k, i); rep[i] = i; } }
    for (let t = 0; t < idx.length; t += 3) { const a = find(rep[idx[t]]), b = find(rep[idx[t + 1]]), c = find(rep[idx[t + 2]]); par[b] = a; par[find(c)] = a; }
    const byRoot = new Map(), compOfTri = new Int32Array(idx.length / 3);
    for (let t = 0; t < idx.length; t += 3) {
      const r = find(rep[idx[t]]);
      let c = byRoot.get(r);
      if (!c) { c = { tris: 0, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], id: comps.length }; byRoot.set(r, c); comps.push(c); }
      c.tris++;
      compOfTri[t / 3] = c.id;
      for (let j = 0; j < 3; j++) { pos.getElement(idx[t + j], v); for (let k = 0; k < 3; k++) { c.min[k] = Math.min(c.min[k], v[k]); c.max[k] = Math.max(c.max[k], v[k]); } }
    }
    groups.push({ prim, compOfTri });
  }
  comps.forEach(c => { c.center = c.min.map((a, i) => (a + c.max[i]) / 2); });
  const wheels = [...comps].sort((a, b) => b.tris - a.tris).slice(0, 6).map(c => ({ center: c.center, name: 'wheel_' + (c.center[0] > 0 ? 'L' : 'R') + (c.center[2] > 0.5 ? 'F' : c.center[2] < -0.5 ? 'B' : 'M') }));
  const near = c => wheels.reduce((best, w, i) => (Math.hypot(...w.center.map((x, k) => x - c.center[k])) < Math.hypot(...wheels[best].center.map((x, k) => x - c.center[k])) ? i : best), 0);
  const wheelOfComp = comps.map(near);
  for (const [wi, w] of wheels.entries()) {
    const mesh = doc.createMesh(w.name);
    for (const { prim, compOfTri } of groups) {
      const idx = prim.getIndices().getArray();
      const tris = [];
      for (let t = 0; t < compOfTri.length; t++) if (wheelOfComp[compOfTri[t]] === wi) tris.push(t);
      if (!tris.length) continue;
      const remap = new Map(), newIdx = [];
      for (const t of tris) for (let j = 0; j < 3; j++) { const o = idx[t * 3 + j]; if (!remap.has(o)) remap.set(o, remap.size); newIdx.push(remap.get(o)); }
      const np = doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
      for (const sem of prim.listSemantics()) {
        const a = prim.getAttribute(sem), size = a.getElementSize();
        const arr = new Float32Array(remap.size * size), e = [];
        for (const [o, nIdx] of remap) {
          a.getElement(o, e);
          if (sem === 'POSITION') for (let k = 0; k < 3; k++) e[k] -= w.center[k];
          arr.set(e.slice(0, size), nIdx * size);
        }
        np.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(arr).setBuffer(root.listBuffers()[0]));
      }
      np.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(newIdx)).setBuffer(root.listBuffers()[0]));
      mesh.addPrimitive(np);
    }
    wheelsNode.addChild(doc.createNode(w.name).setTranslation(w.center).setMesh(mesh));
    console.log(w.name, 'hub', w.center.map(x => x.toFixed(3)).join(','), mesh.listPrimitives().reduce((n, p) => n + p.getIndices().getCount() / 3, 0), 'tri');
  }
  wheelsNode.setMesh(null);
  wmesh.dispose();
}

// 3. clips -----------------------------------------------------------------------------------------
for (const a of root.listAnimations()) {
  if (a.getName() === 'Action' && a.listChannels().some(c => c.getTargetNode()?.getName() === 'probe.001')) a.setName('probeMastAction');
  if (!KEEP_CLIPS.test(a.getName())) a.dispose();
}
console.log('clips kept:', root.listAnimations().map(a => a.getName()).join(', '));

// 4. compress --------------------------------------------------------------------------------------
root.listExtensionsUsed().filter(e => e.extensionName === 'KHR_draco_mesh_compression').forEach(e => e.dispose());
await doc.transform(
  fn.unpartition(), fn.prune(), fn.dedup(),
  fn.textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [2048, 2048], quality: Number(process.env.Q || 80) }),
  fn.meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
writeFileSync(OUT, await io.writeBinary(doc));
console.log('wrote', OUT, (statSync(OUT).size / 1e6).toFixed(2), 'MB');
