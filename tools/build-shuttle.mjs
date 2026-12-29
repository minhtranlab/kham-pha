// node tools/build-shuttle.mjs – builds objects/shuttle/model.glb (ticket #15), the Space Shuttle on the pad:
//   research/rocket/models/discovery-si-150k.glb (Smithsonian 3D scan of Discovery, CC0, metres)
//   + nasa-external-tank.glb + nasa-solid-rocket-booster.glb (NASA 3D Resources, inches).
//  1. Everything is put in one frame: y up (nose up), metres, the tank's axis on x = z = 0, the orbiter on +z
//     (its back faces the camera at home), the boosters left/right (±x). No mirrored nodes: the scan's own
//     paint ("Discovery", flag, NASA logo) reads right.
//  2. The scan (one mesh) is cut by code into named pieces (nose, cockpit, cargo bay doors L/R, wings L/R with
//     their elevons, tail fin with the rudder, main engines, heat shield = the black underside, body), each piece
//     a node of its own, so it can glow, be painted and move like a real part. The landing gear (down in the
//     museum) is cut away and its wells closed with black tiles: the stack stands as on the launch pad.
//  3. Made in code: the cargo bay inside (seen when the doors open), x-ray insides (the tank's liquid oxygen and
//     liquid hydrogen tanks, the boosters' solid fuel), flames (hidden at rest; the "flame" action shows them).
//  4. Textures → WebP ≤ 2048 px, meshopt. Needs GT_DIR (see tools/gt.mjs). Sources: SHUTTLE_SRC (read only).
import { statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIO, core, ext, fn, sharp, MeshoptEncoder } from './gt.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.SHUTTLE_SRC || join(HERE, '../../research/rocket/models');
const OUT = join(HERE, '../objects/shuttle/model.glb');
const IN = 0.0254;            // NASA parts are in inches
const ET_BOTTOM = 3.0;        // tank's aft dome (m above the floor); boosters stand on the floor
const ET_R = 166 * IN;        // tank radius
const SRB_X = ET_R + 73 * IN + 0.6; // booster axis, left/right of the tank
const ORB_Z = 7.4;            // orbiter's centre line, in front of the tank (belly ≈ 1 m off the tank)
const ORB_Y = 16.0;           // orbiter: engine bells end ≈ 1 m below the tank's bottom
// [name, L from, L to, W from, W to, H] – the wells of the cut landing gear (orbiter frame, found on renders)
const GEAR_WELLS = [['gear_door_L', -1.45, 2.95, -4.8, -2.65, 2.08], ['gear_door_R', -1.45, 2.95, 2.65, 4.8, 2.08], ['gear_door_N', -20.1, -17.4, -0.72, 0.86, 1.78]];

const io = await makeIO();
const doc = new core.Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('shuttle');
const unlit = doc.createExtension(ext.KHRMaterialsUnlit);
const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);

async function load(file) {
  const src = await io.read(join(SRC, file));
  const prims = src.getRoot().listMeshes().flatMap(m => m.listPrimitives());
  const map = fn.mergeDocuments(doc, src);
  return prims.map(p => map.get(p));
}
// arrays of one primitive (positions, normals, uvs, triangles), mesh-local
function arrays(p) {
  const get = (s, k) => { const a = p.getAttribute(s); if (!a) return null; const n = a.getCount(), o = new Float32Array(n * k), t = []; for (let i = 0; i < n; i++) { a.getElement(i, t); o.set(t, i * k); } return o; };
  const pos = get('POSITION', 3), n = pos.length / 3;
  const ix = p.getIndices() ? Uint32Array.from(p.getIndices().getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
  return { pos, nor: get('NORMAL', 3), uv: get('TEXCOORD_0', 2), ix, mat: p.getMaterial() };
}
// a new mesh node from arrays + the triangles to keep (list of triangle numbers); vertices compacted
function meshNode(name, g, tris, mat = g.mat) {
  const remap = new Map(), pos = [], nor = [], uv = [], ix = [];
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const v = g.ix[t * 3 + k];
    if (!remap.has(v)) { remap.set(v, pos.length / 3); pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); if (g.nor) nor.push(g.nor[v * 3], g.nor[v * 3 + 1], g.nor[v * 3 + 2]); if (g.uv) uv.push(g.uv[v * 2], g.uv[v * 2 + 1]); }
    ix.push(remap.get(v));
  }
  const p = doc.createPrimitive().setMaterial(mat).setIndices(acc('SCALAR', new Uint32Array(ix))).setAttribute('POSITION', acc('VEC3', new Float32Array(pos)));
  if (g.nor) p.setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)));
  if (g.uv) p.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv)));
  return doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p));
}
// apply x' = M·x + t to positions and M to normals (M a rotation × uniform scale, det > 0)
function place(g, M, t) {
  const s = Math.hypot(M[0], M[3], M[6]);
  for (let i = 0; i < g.pos.length; i += 3) {
    const [x, y, z] = [g.pos[i], g.pos[i + 1], g.pos[i + 2]];
    g.pos[i] = M[0] * x + M[1] * y + M[2] * z + t[0]; g.pos[i + 1] = M[3] * x + M[4] * y + M[5] * z + t[1]; g.pos[i + 2] = M[6] * x + M[7] * y + M[8] * z + t[2];
    if (g.nor) { const [a, b, c] = [g.nor[i], g.nor[i + 1], g.nor[i + 2]]; g.nor[i] = (M[0] * a + M[1] * b + M[2] * c) / s; g.nor[i + 1] = (M[3] * a + M[4] * b + M[5] * c) / s; g.nor[i + 2] = (M[6] * a + M[7] * b + M[8] * c) / s; }
  }
  return g;
}
const all = g => Array.from({ length: g.ix.length / 3 }, (_, i) => i);

// ---- 1. orbiter (scan) ---------------------------------------------------------------------------------------
// Frame of the scan found by PCA (length, wingspan, height), then tilted 3.07° so the cargo bay top is level.
const C0 = [-3.0953224, -2.3939714, 2.5765455];
const V = [[0.8016856, 0.5899896, 0.0959819], [-0.5941133, 0.8041499, 0.0192950], [0.0657999, 0.0724927, -0.9951960]];
const TH = Math.atan2(0.75, 14);
// orbiter frame: L (nose −, tail +), W (wingspan), H (down +) – used to cut it; then x = W, y = ORB_Y − L, z = ORB_Z − H
const lwh = (x, y, z) => {
  const d = [x - C0[0], y - C0[1], z - C0[2]], q = V.map(v => v[0] * d[0] + v[1] * d[1] + v[2] * d[2]);
  return [q[0] * Math.cos(TH) + q[2] * Math.sin(TH), q[1], -q[0] * Math.sin(TH) + q[2] * Math.cos(TH)];
};
{
  const [prim] = await load('discovery-si-150k.glb');
  const g = arrays(prim);
  g.mat.setOcclusionTexture(null); // the scan's baked shading is already in its colour picture
  const n = g.pos.length / 3, L = new Float32Array(n), W = new Float32Array(n), H = new Float32Array(n);
  for (let i = 0; i < n; i++) [L[i], W[i], H[i]] = lwh(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]);
  // the same frame as a matrix (rows: x = W, y = −L, z = −H)
  const c = Math.cos(TH), s = Math.sin(TH);
  const rowL = [0, 1, 2].map(k => V[0][k] * c + V[2][k] * s), rowH = [0, 1, 2].map(k => -V[0][k] * s + V[2][k] * c);
  const M = [...V[1], ...rowL.map(v => -v), ...rowH.map(v => -v)];
  const t = [0, 1, 2].map(r => -(M[r * 3] * C0[0] + M[r * 3 + 1] * C0[1] + M[r * 3 + 2] * C0[2]));
  // normals before placing: "down" = +H
  const nH = i => (g.nor ? rowH[0] * g.nor[i * 3] + rowH[1] * g.nor[i * 3 + 1] + rowH[2] * g.nor[i * 3 + 2] : 0);
  const belly = l => 1.96 + 0.0225 * (l + 14);
  const groups = {};
  const put = (k, i) => (groups[k] ??= []).push(i);
  for (let f = 0; f < g.ix.length / 3; f++) {
    const a = g.ix[f * 3], b = g.ix[f * 3 + 1], d = g.ix[f * 3 + 2];
    const l = (L[a] + L[b] + L[d]) / 3, w = (W[a] + W[b] + W[d]) / 3, h = (H[a] + H[b] + H[d]) / 3, aw = Math.abs(w);
    const down = (nH(a) + nH(b) + nH(d)) / 3;
    // landing gear (down in the museum): cut away
    if (l > -20.6 && l < -16.9 && aw < 1.0 && h > Math.min(2.0, belly(l) + 0.1)) continue;
    if (l > -3.2 && l < 4.2 && aw > 2.3 && aw < 5.3 && h > 2.35) continue;
    if (GEAR_WELLS.some(([, l0, l1, w0, w1, hw]) => l > l0 && l < l1 && w > w0 && w < w1 && h > hw + 0.02)) continue; // bits left in the wells
    const side = w < 0 ? 'L' : 'R';
    if (h < -4.15 && l > 3.0) { const hh = -h - 4.2, le = 5.6 + 0.95 * hh, te = 12.6 + 0.38 * hh; put(l > te - 0.4 * (te - le) ? 'tail_rudder' : 'tail', f); continue; } // fin; rudder = its back edge
    if (l > 11.3 && aw < 2.95 && h > -4.75 && h < 0.95) { put('engines', f); continue; }
    if (l < -19.75) { put('nose', f); continue; }
    if (l < -14.6 && l > -19.75 && h < -1.35 && down < 0.3) { put('cockpit', f); continue; }
    if (l > -14.6 && l < 4.3 && h < -3.05 && aw < 2.75 && down < -0.3) { put('bay_' + side, f); continue; }
    if (down > 0.55) { put('heat', f); continue; } // black tiles underneath (fuselage and wings)
    if (aw > 3.15 && l > -9) { put((l > 9.0 + 0.0 * aw && aw > 3.5 ? 'elevon_' : 'wing_') + side, f); continue; }
    put('body', f);
  }
  place(g, M, [t[0], t[1] + ORB_Y, t[2] + ORB_Z]);
  const orb = doc.createNode('orbiter');
  scene.addChild(orb);
  const made = {};
  for (const [k, tris] of Object.entries(groups)) {
    const name = k.startsWith('elevon_') ? 'orb_wing_' + k.slice(7) + '_elevon' : k === 'tail_rudder' ? 'orb_tail_rudder' : 'orb_' + k;
    made[k] = meshNode(name, g, tris);
    console.log(name.padEnd(20), tris.length, 'triangles');
  }
  // a piece's sub-pieces are its children (elevon under its wing, rudder under the fin)
  for (const [k, n] of Object.entries(made)) (k.startsWith('elevon_') ? made['wing_' + k.slice(7)] : k === 'tail_rudder' ? made.tail : orb).addChild(n);
  // wells of the cut landing gear: closed with black tiles, a hair below the belly
  const tile = doc.createMaterial('gear_doors').setBaseColorFactor([0.075, 0.075, 0.08, 1]).setRoughnessFactor(0.85).setMetallicFactor(0).setDoubleSided(true);
  const quad = (name, l0, l1, w0, w1, h) => { // doors closed over the well: part of the heat shield
    const P = [[l0, w0], [l1, w0], [l1, w1], [l0, w1]].map(([l, w]) => [w, ORB_Y - l, ORB_Z - h]);
    const g2 = { pos: new Float32Array(P.flat()), nor: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), uv: null, ix: new Uint32Array([0, 2, 1, 0, 3, 2]), mat: tile };
    return meshNode(name, g2, [0, 1]);
  };
  for (const q of GEAR_WELLS) orb.addChild(quad('orb_heat_' + q[0], ...q.slice(1)));
  // cargo bay inside (light grey trough), seen when the doors open
  orb.addChild(trough());
}
function trough() {
  const m = doc.createMaterial('bay_inside').setBaseColorFactor([0.78, 0.79, 0.8, 1]).setRoughnessFactor(0.7).setMetallicFactor(0.1).setDoubleSided(true);
  const L0 = -13.8, L1 = 4.0, Wd = 2.25, H0 = -3.0, H1 = -0.9, S = 16; // a half-pipe: floor at H1, edges at H0
  const pos = [], nor = [], ix = [];
  for (const l of [L0, L1]) for (let i = 0; i <= S; i++) {
    const a = Math.PI * i / S, w = -Wd * Math.cos(a), h = H0 + (H1 - H0) * Math.sin(a);
    pos.push(w, ORB_Y - l, ORB_Z - h); nor.push(Math.cos(a), 0, Math.sin(a));
  }
  for (let i = 0; i < S; i++) ix.push(i, i + 1, S + 1 + i, i + 1, S + 2 + i, S + 1 + i);
  // two end walls
  const base = pos.length / 3;
  for (const [e, l] of [[0, L0], [1, L1]]) { pos.push(0, ORB_Y - l, ORB_Z - H0); nor.push(0, e ? -1 : 1, 0); }
  for (let i = 0; i < S; i++) { ix.push(base, i, i + 1); ix.push(base + 1, S + 2 + i, S + 1 + i); }
  const g = { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: null, ix: new Uint32Array(ix), mat: m };
  return meshNode('orb_bay_inside', g, all(g));
}

// ---- 2. external tank + boosters ------------------------------------------------------------------------------
// NASA parts: length along x (nose +x), tank's orbiter side +z, boosters' attach sides ±y; axis of the tank at z = −23 in.
const NASA = [0, -IN, 0, IN, 0, 0, 0, 0, IN];   // x' = −y, y' = x, z' = z (det +1)
{
  const prims = await load('nasa-external-tank.glb');
  const g = { pos: [], nor: [], uv: [], ix: [] };
  const tank = doc.createNode('tank');
  scene.addChild(tank);
  prims.forEach((p, i) => {
    const a = place(arrays(p), NASA, [0, ET_BOTTOM + 940 * IN, 23 * IN]);
    tank.addChild(meshNode(i === 0 ? 'tank_shell' : 'tank_struts_' + i, a, all(a)));
  });
}
for (const side of ['L', 'R']) {
  const prims = await load('nasa-solid-rocket-booster.glb');
  const srb = doc.createNode('booster_' + side);
  scene.addChild(srb);
  for (const p of prims) {
    const a = place(arrays(p), NASA, [side === 'L' ? -SRB_X : SRB_X, 891 * IN, 0]);
    // the nose cone and the nozzle are pieces of their own (second tap)
    const nose = [], nozzle = [], body = [];
    for (let f = 0; f < a.ix.length / 3; f++) {
      const y = (a.pos[a.ix[f * 3] * 3 + 1] + a.pos[a.ix[f * 3 + 1] * 3 + 1] + a.pos[a.ix[f * 3 + 2] * 3 + 1]) / 3;
      (y > (891 + 790) * IN ? nose : y < (891 - 845) * IN ? nozzle : body).push(f);
    }
    srb.addChild(meshNode('booster_' + side + '_body', a, body));
    srb.addChild(meshNode('booster_' + side + '_nose', a, nose));
    srb.addChild(meshNode('booster_' + side + '_nozzle', a, nozzle));
  }
}

// ---- 3. made in code: x-ray insides and flames ------------------------------------------------------------
// lathe: profile [[r, y], …] turned about the y axis at (x, z)
function lathe(name, prof, mat, x = 0, z = 0, S = 48, colorAt = null) {
  const pos = [], nor = [], ix = [], col = [];
  for (let j = 0; j < prof.length; j++) for (let i = 0; i <= S; i++) {
    const a = 2 * Math.PI * i / S, [r, y] = prof[j];
    const [r0, y0] = prof[Math.max(0, j - 1)], [r1, y1] = prof[Math.min(prof.length - 1, j + 1)];
    let nr = y1 - y0, ny = -(r1 - r0); const l = Math.hypot(nr, ny) || 1; nr /= l; ny /= l;
    pos.push(x + r * Math.cos(a), y, z + r * Math.sin(a)); nor.push(nr * Math.cos(a), ny, nr * Math.sin(a));
    if (colorAt) col.push(...colorAt(j / (prof.length - 1)));
    if (j < prof.length - 1 && i < S) { const p = j * (S + 1) + i, q = p + S + 1; ix.push(p, p + 1, q, p + 1, q + 1, q); }
  }
  const g = { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: null, ix: new Uint32Array(ix), mat };
  const n = meshNode(name, g, all(g));
  if (colorAt) n.getMesh().listPrimitives()[0].setAttribute('COLOR_0', acc('VEC4', new Float32Array(col)));
  return n;
}
const dome = (r, y0, h, up, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const a = (Math.PI / 2) * (up ? i / n : 1 - i / n); return [r * Math.cos(a), y0 + (up ? 1 : -1) * h * Math.sin(a)]; });
{
  const lox = doc.createMaterial('liquid_oxygen').setBaseColorFactor([0.42, 0.66, 0.9, 1]).setRoughnessFactor(0.35).setMetallicFactor(0.1);
  const lh2 = doc.createMaterial('liquid_hydrogen').setBaseColorFactor([0.62, 0.86, 0.84, 1]).setRoughnessFactor(0.35).setMetallicFactor(0.1);
  const R = ET_R * 0.9, B = ET_BOTTOM;
  // tank 47.7 m: liquid hydrogen in the lower ≈ 29 m, intertank, liquid oxygen in the ogive at the top
  const h2 = [[0, B + 0.6], ...dome(R, B + 2.6, 2.0, false).reverse().slice(1), [R, B + 27.6], ...dome(R, B + 27.6, 1.6, true).slice(1)];
  h2.sort((a, b) => a[1] - b[1]);
  const top = B + 46.6, o0 = B + 31.6;
  const ox = [[0, o0 - 1.4], ...dome(R, o0, 1.4, false).reverse().slice(1), [R, o0 + 3.5]];
  for (let i = 1; i <= 12; i++) { const k = i / 12; ox.push([R * Math.cos(k * Math.PI / 2) ** 0.9 * (1 - 0.0 * k), o0 + 3.5 + (top - o0 - 3.5) * Math.sin(k * Math.PI / 2) ** 1.1]); }
  ox.sort((a, b) => a[1] - b[1]);
  const t = scene.listChildren().find(n => n.getName() === 'tank');
  t.addChild(lathe('tank_hydrogen', h2.map(([r, y]) => [r, y]), lh2));
  t.addChild(lathe('tank_oxygen', ox, lox));
  const fuel = doc.createMaterial('solid_fuel').setBaseColorFactor([0.55, 0.5, 0.45, 1]).setRoughnessFactor(0.9).setMetallicFactor(0);
  for (const side of ['L', 'R']) {
    const x = side === 'L' ? -SRB_X : SRB_X, r = 73 * IN * 0.86, ri = r * 0.38, y0 = 3.2, y1 = 38.5;
    const n = scene.listChildren().find(n => n.getName() === 'booster_' + side);
    n.addChild(lathe('booster_' + side + '_fuel', [[ri, y0], [r, y0 + 0.01], [r, y1], [ri, y1 + 0.01], [ri, y0 + 0.02]], fuel, x, 0));
  }
}
{
  // flames: soft orange cones below each engine bell, hidden at rest (scale ≈ 0), shown by the "flame" action
  const fire = doc.createMaterial('flame').setBaseColorFactor([1, 1, 1, 1]).setEmissiveFactor([1, 0.55, 0.15]).setAlphaMode('BLEND').setDoubleSided(true).setExtension('KHR_materials_unlit', unlit.createUnlit());
  const core2 = doc.createMaterial('flame_core').setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('BLEND').setDoubleSided(true).setExtension('KHR_materials_unlit', unlit.createUnlit());
  const flame = (name, x, y, z, r, len, parent) => {
    const holder = doc.createNode(name).setTranslation([x, y, z]).setScale([0.001, 0.001, 0.001]);
    const prof = (k, rr) => Array.from({ length: 17 }, (_, i) => { const t = i / 16; return [rr * (0.95 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 2.5) / 2)) * (1 - t) ** 1.25, -len * k * t]; }); // widens just below the bell, then a long cone to a tip
    // profiles run from the tip (k = 0) to the bell (k = 1): colour (linear) from a fading red tip to a bright orange-yellow root
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    holder.addChild(lathe(name + '_outer', prof(1, r).reverse(), fire, 0, 0, 48, k => mix([0.9, 0.06, 0, 0], [1, 0.32, 0.03, 0.92], k ** 0.6)));
    holder.addChild(lathe(name + '_core', prof(0.55, r * 0.55).reverse(), core2, 0, 0, 48, k => mix([1, 0.25, 0.02, 0], [1, 0.8, 0.4, 1], k ** 0.5)));
    parent.addChild(holder);
  };
  const orb = scene.listChildren().find(n => n.getName() === 'orbiter');
  for (const [w, h] of [[0, -3.45], [-1.58, -0.75], [1.58, -0.75]]) flame('flame_main_' + (w < 0 ? 'L' : w > 0 ? 'R' : 'T'), w, ORB_Y - 14.0, ORB_Z - h, 1.1, 13, orb);
  for (const side of ['L', 'R']) flame('flame_booster_' + side, side === 'L' ? -SRB_X : SRB_X, 0.05, -44 * IN, 1.75, 20, scene.listChildren().find(n => n.getName() === 'booster_' + side));
}

// ---- 4. clean up, textures, compress --------------------------------------------------------------------
for (const n of doc.getRoot().listNodes()) if (!n.getParentNode() && !scene.listChildren().includes(n)) n.dispose();
for (const s of doc.getRoot().listScenes()) if (s !== scene) s.dispose();
doc.getRoot().setDefaultScene(scene);
await doc.transform(
  fn.unpartition(),
  fn.prune({ keepAttributes: true, keepLeaves: true }),
  fn.dedup(),
  fn.textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^baseColor/, resize: [2048, 2048], quality: 84 }),
  fn.textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^normal/, resize: [1024, 1024], quality: 80 }),
  fn.reorder({ encoder: MeshoptEncoder }),
  fn.quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14 }),
);
for (const b of doc.getRoot().listBuffers().slice(1)) b.dispose();
for (const e of doc.getRoot().listExtensionsUsed()) if (/draco|quantization/i.test(e.extensionName) && !/meshopt/.test(e.extensionName) && e.extensionName !== 'KHR_mesh_quantization') e.dispose();
doc.createExtension(ext.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: ext.EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(OUT, doc);
console.log('objects/shuttle/model.glb', (statSync(OUT).size / 1048576).toFixed(2), 'MB');
