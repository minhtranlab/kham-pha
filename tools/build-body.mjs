// node tools/build-body.mjs <skin.json> – builds objects/body/model.glb (ticket #16), the human body in 3 layers:
//   skeleton + organs: research/body/models/body-bp3d-small.glb (BodyParts3D, © The Database Center for Life Science, CC BY 4.0;
//   10 bone groups + 10 organs, metres, y up) – turned round to face +z, arm/hand/leg/foot bones split into left and right
//   (a hand under its arm, a foot under its leg, so they move together), organ colours made softer (no blood red);
//   skin: the smooth mannequin made by tools/body-skin.py (no genitals; the face is added in the app, js/face.js), simplified,
//   one soft neutral colour.
// Node names: skin_<part>[_L|_R], bone groups (skull, jaw, spine, ribcage, shoulder, pelvis, arm_bones_L, hand_bones_L, …),
// organs (brain, heart, lung_l, lung_r, stomach, liver, small_intestine, large_intestine, kidney_l, kidney_r).
// Needs GT_DIR (see tools/gt.mjs). Source: BODY_SRC (read only).
import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIO, core, ext, fn, MeshoptEncoder, MeshoptSimplifier } from './gt.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.BODY_SRC || join(HERE, '../../research/body/models');
const OUT = join(HERE, '../objects/body/model.glb');
const skin = JSON.parse(readFileSync(process.argv[2], 'utf8'));
// organ colours: clear textbook colours (#18: on the iPad the pale ones were hard to see), still soft – no blood red
const SOFT = { heart: [0.66, 0.12, 0.14], liver: [0.42, 0.13, 0.08], kidney_r: [0.55, 0.17, 0.14], lung_r: [0.93, 0.62, 0.64],
  brain: [0.86, 0.5, 0.56], stomach: [0.85, 0.42, 0.26], small_intestine: [0.92, 0.55, 0.38], large_intestine: [0.62, 0.34, 0.2] };

const io = await makeIO();
const doc = new core.Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('body');
const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);
const prim = (pos, nor, idx, mat) => doc.createPrimitive().setMaterial(mat).setIndices(acc('SCALAR', new Uint32Array(idx)))
  .setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)));
const meshNode = (name, pos, nor, idx, mat) => doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim(pos, nor, idx, mat)));

// ---- skeleton + organs ----------------------------------------------------------------------------------
const src = await io.read(join(SRC, 'body-bp3d-small.glb'));
const mats = new Map();
const matFor = m => {
  if (!mats.has(m.getName())) {
    const c = SOFT[m.getName()] || m.getBaseColorFactor().slice(0, 3);
    mats.set(m.getName(), doc.createMaterial(m.getName()).setBaseColorFactor([...c, 1]).setRoughnessFactor(m.getName() === 'bone' ? 0.65 : 0.55).setMetallicFactor(0));
  }
  return mats.get(m.getName());
};
const SPLIT = /^(arm_bones|hand_bones|leg_bones|foot_bones)$/;
const nodes = {};
for (const n of src.getRoot().listNodes()) {
  const m = n.getMesh(); if (!m) continue;
  const W = n.getWorldMatrix(), name = n.getName();
  for (const p of m.listPrimitives()) {
    const a = p.getAttribute('POSITION'), na = p.getAttribute('NORMAL'), ix = p.getIndices().getArray();
    const N = a.getCount(), pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), t = [], s = [];
    for (let i = 0; i < N; i++) { // world, then turned 180° about y (x → −x, z → −z): the body faces +z
      a.getElement(i, t);
      const x = W[0] * t[0] + W[4] * t[1] + W[8] * t[2] + W[12], y = W[1] * t[0] + W[5] * t[1] + W[9] * t[2] + W[13], z = W[2] * t[0] + W[6] * t[1] + W[10] * t[2] + W[14];
      pos.set([-x, y, -z], i * 3);
      na.getElement(i, s);
      const nx = W[0] * s[0] + W[4] * s[1] + W[8] * s[2], ny = W[1] * s[0] + W[5] * s[1] + W[9] * s[2], nz = W[2] * s[0] + W[6] * s[1] + W[10] * s[2], l = Math.hypot(nx, ny, nz) || 1;
      nor.set([-nx / l, ny / l, -nz / l], i * 3);
    }
    const sides = SPLIT.test(name) ? { L: [], R: [] } : { '': [] };
    for (let f = 0; f < ix.length; f += 3) {
      const cx = pos[ix[f] * 3] + pos[ix[f + 1] * 3] + pos[ix[f + 2] * 3];
      (SPLIT.test(name) ? sides[cx > 0 ? 'L' : 'R'] : sides['']).push(ix[f], ix[f + 1], ix[f + 2]); // +x = the figure's left
    }
    for (const [side, idx] of Object.entries(sides)) {
      const used = [...new Set(idx)].sort((u, v) => u - v), map = new Map(used.map((v, i) => [v, i]));
      const P = used.flatMap(v => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]), Q = used.flatMap(v => [nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]]);
      const nm = side ? name + '_' + side : name;
      nodes[nm] = meshNode(nm, P, Q, idx.map(v => map.get(v)), matFor(p.getMaterial()));
    }
  }
}
// ---- skin --------------------------------------------------------------------------------------------------
const skinMat = doc.createMaterial('skin').setBaseColorFactor([0.66, 0.58, 0.51, 1]).setRoughnessFactor(0.72).setMetallicFactor(0);
for (const [part, g] of Object.entries(skin.parts)) nodes['skin_' + part] = meshNode('skin_' + part, g.pos, g.nor, g.idx, skinMat);
// lungs: BodyParts3D's lung group is only the airway tree – soft lung shapes made by body-skin.py are put round it
// (the airways stay inside, as children of their lung)
const lungMat = doc.createMaterial('lung').setBaseColorFactor([0.8, 0.3, 0.38, 1]).setRoughnessFactor(0.6).setMetallicFactor(0);
for (const [name, g] of Object.entries(skin.organs || {})) {
  const airway = nodes[name];
  nodes[name] = meshNode(name, g.pos, g.nor, g.idx, lungMat);
  if (airway) { airway.setName(name + '_airway'); airway.getMesh().setName(name + '_airway'); nodes[name].addChild(airway); }
}
// tree: a hand under its arm, a foot under its leg (skin and bones); #18: the elbow under its arm, the knee under its leg
const kids = { arm_bones: ['hand_bones'], leg_bones: ['foot_bones'], skin_arm: ['skin_hand', 'skin_elbow'], skin_leg: ['skin_foot', 'skin_knee'] };
for (const [name, n] of Object.entries(nodes)) {
  const m = /^(arm_bones|leg_bones|skin_arm|skin_leg)_([LR])$/.exec(name);
  if (/^(hand_bones|foot_bones|skin_hand|skin_foot|skin_elbow|skin_knee)_[LR]$/.test(name)) continue;
  scene.addChild(n);
  if (m) for (const k of kids[m[1]]) n.addChild(nodes[k + '_' + m[2]]);
}
// ---- simplify the skin (shared borders kept), compress ------------------------------------------------------
await MeshoptSimplifier.ready;
for (const m of doc.getRoot().listMeshes()) if (/^(skin_|lung_[lr]$)/.test(m.getName()))
  for (const p of m.listPrimitives()) fn.simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: /^skin_(hand|foot)/.test(m.getName()) ? 0.14 : 0.28, error: 0.0006, lockBorder: true });
await doc.transform(
  fn.prune({ keepAttributes: true, keepLeaves: true }),
  fn.reorder({ encoder: MeshoptEncoder }),
  fn.quantize({ quantizePosition: 14, quantizeNormal: 10 }),
);
let tris = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
doc.createExtension(ext.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: ext.EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(OUT, doc);
console.log('objects/body/model.glb', (statSync(OUT).size / 1048576).toFixed(2), 'MB,', Math.round(tris), 'triangles');
