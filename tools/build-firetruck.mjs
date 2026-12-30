// node tools/build-firetruck.mjs – builds objects/firetruck/model.glb (ticket #17), a German turntable-ladder
// fire truck: "German Ladder Fire Truck (MAN TGA)" by cm_dp (Sketchfab, CC BY 4.0),
// research/firetruck-excavator/models/german_ladder_fire_truckman_tga_truck.glb (100 unnamed meshes, 1.4 units long).
//  1. One frame like the other objects: metres (× 7 → 9.8 m long), y up, the truck's front towards +z, its left
//     side (driver, German cab) towards +x, so left/right parts mirror on x.
//  2. The 100 meshes are cut (by connected pieces where needed) and regrouped into named nodes, with a hierarchy
//     that lets parts move like the real thing:
//       turntable → turntable_body, fan, beacon_rear, ram_L/R (→ ram_*_rod), ladder (→ ladder_1, ladder_2 → ladder_3
//       → cannon, jet) – the turntable turns the ladder with it, the ladder raises its sections, the sections slide out.
//       wheel_FL/FR/RL/RR (origin at the hub: they turn on their own axle), door_L/R, mirror_L/R, locker_LF/LR/RF/RR
//       (roller shutters), outrigger_FL/FR/RL/RR (→ outrigger_*_leg), headlight_L/R, beacon_front_L/R, beacon_grille_L/R,
//       cab_shell, cab_inside, cab_glass, body_*.
//  3. Made in code: the water cannon (monitor) at the ladder tip and its water jet (droplets along an arc,
//     hidden at rest; the "flame" action shows it).
//  4. Paint: the door crest (a town's coat of arms) and the licence plate text are painted over (generic look);
//     "FEUERWEHR" (the vehicle type) stays. No maker's badge in this model.
//  5. Textures → WebP ≤ 2048 px, meshopt. Needs GT_DIR (see tools/gt.mjs). Source: FIRETRUCK_SRC (read only).
// Prints the numbers the config needs (hinge, turntable axis, ram angle …) in model coordinates.
import { statSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeIO, core, ext, fn, sharp, MeshoptEncoder } from './gt.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.FIRETRUCK_SRC || join(HERE, '../../research/firetruck-excavator/models/german_ladder_fire_truckman_tga_truck.glb');
const OUT = join(HERE, '../objects/firetruck/model.glb');
const S = 7.0, XC = 0.0715, Y0 = -0.259, ZC = 0.7305;   // source → metres
const F = (x, y, z) => [-(z - ZC) * S, (y - Y0) * S, (x - XC) * S];
const FN = (x, y, z) => [-z, y, x];                      // normals (rotation only)
const RAISE = 42;     // ladder up (degrees) when the ladder is tapped
const CANNON_RAISE = 30;

const io = await makeIO();
const src = await io.read(SRC);
await src.transform(fn.metalRough());
const doc = new core.Document();
const map = fn.mergeDocuments(doc, src);
const buffer = doc.createBuffer();
const scene = doc.createScene('firetruck');
const unlit = doc.createExtension(ext.KHRMaterialsUnlit);
const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);

// ---- 1. source meshes → arrays in source world coordinates, with connected pieces -----------------------------
const meshes = {}; // Object_N → { pos (source world), nor, uv, ix, mat, comp (piece per triangle), pieces [{min,max,c}] }
for (const n of src.getRoot().listNodes()) {
  const m = n.getMesh();
  if (!m) continue;
  const M = n.getWorldMatrix();
  const p = m.listPrimitives()[0];
  const pa = p.getAttribute('POSITION'), na = p.getAttribute('NORMAL'), ua = p.getAttribute('TEXCOORD_0');
  const N = pa.getCount(), pos = new Float32Array(N * 3), nor = na ? new Float32Array(N * 3) : null, uv = ua ? new Float32Array(N * 2) : null, t = [];
  for (let i = 0; i < N; i++) {
    pa.getElement(i, t); const [x, y, z] = t;
    pos.set([M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]], i * 3);
    if (nor) { na.getElement(i, t); const v = [M[0] * t[0] + M[4] * t[1] + M[8] * t[2], M[1] * t[0] + M[5] * t[1] + M[9] * t[2], M[2] * t[0] + M[6] * t[1] + M[10] * t[2]]; const l = Math.hypot(...v) || 1; nor.set(v.map(a => a / l), i * 3); }
    if (uv) { const u2 = [0, 0]; ua.getElement(i, u2); uv.set(u2, i * 2); }
  }
  const ix = p.getIndices() ? Uint32Array.from(p.getIndices().getArray()) : Uint32Array.from({ length: N }, (_, i) => i);
  // connected pieces (vertices welded by position)
  const key = i => `${pos[i * 3].toFixed(5)},${pos[i * 3 + 1].toFixed(5)},${pos[i * 3 + 2].toFixed(5)}`;
  const first = new Map(), rep = new Int32Array(N), par = Int32Array.from({ length: N }, (_, i) => i);
  for (let i = 0; i < N; i++) { const k = key(i); if (!first.has(k)) first.set(k, i); rep[i] = first.get(k); }
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let f = 0; f < ix.length; f += 3) { const a = find(rep[ix[f]]); par[find(rep[ix[f + 1]])] = a; par[find(rep[ix[f + 2]])] = a; }
  const id = new Map(), pieces = [], comp = new Int32Array(ix.length / 3);
  for (let f = 0; f < ix.length / 3; f++) {
    const r = find(rep[ix[f * 3]]);
    if (!id.has(r)) { id.set(r, pieces.length); pieces.push({ min: [9, 9, 9], max: [-9, -9, -9] }); }
    const k = id.get(r); comp[f] = k;
    for (let j = 0; j < 3; j++) { const v = ix[f * 3 + j]; for (let a = 0; a < 3; a++) { pieces[k].min[a] = Math.min(pieces[k].min[a], pos[v * 3 + a]); pieces[k].max[a] = Math.max(pieces[k].max[a], pos[v * 3 + a]); } }
  }
  for (const pc of pieces) pc.c = pc.min.map((v, a) => (v + pc.max[a]) / 2);
  meshes[n.getName()] = { pos, nor, uv, ix, mat: map.get(p.getMaterial()), comp, pieces };
}
const box = name => { const g = meshes[name], mn = [9, 9, 9], mx = [-9, -9, -9]; for (const pc of g.pieces) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], pc.min[a]); mx[a] = Math.max(mx[a], pc.max[a]); } return { min: mn, max: mx, c: mn.map((v, a) => (v + mx[a]) / 2) }; };

// ---- 2. which node each triangle goes to ------------------------------------------------------------------------
// rule(object number, piece) → node name ('' = drop). Numbers are the source's Object_N.
const L = z => (z < ZC ? 'L' : 'R');            // source z < centre = the truck's left side (+x after the turn)
const FR = x => (x > -0.15 ? 'F' : 'R');        // front / rear outrigger, locker
const set = (list, name) => Object.fromEntries(list.map(n => [n, name]));
const fixed = {
  ...set([98, 42, 44, 46, 126], 'ladder_1'), 100: 'ladder_2', 102: 'ladder_3',
  ...set([114, 48], 'turntable_body'), 96: 'fan',
  134: 'beacon_rear', 88: 'turntable_body', 90: 'cab_shell', 178: 'cab_shell',
  60: 'cab_inside', 132: 'cab_glass', 74: 'cab_shell', 76: 'cab_shell', 108: 'cab_shell',
  ...set([158, 160, 162, 164], 'door_R'), ...set([168, 170, 172, 174], 'door_L'), 166: 'mirror_R', 176: 'mirror_L',
  128: 'body_turntable_base', 84: 'outlet', 86: 'outlet',
};
const wheelSets = { RL: [198, 200, 202, 4, 6, 8, 78], RR: [10, 12, 14, 16, 18, 20, 80], FR: [182, 184, 186, 188, 82], FL: [190, 192, 194, 196, 136] };
for (const [k, list] of Object.entries(wheelSets)) Object.assign(fixed, set(list, 'wheel_' + k));
function rule(n, pc) {
  if (fixed[n]) return fixed[n];
  const [x, , z] = pc.c;
  if (n === 130 || n === 180) return 'beacon_front_' + L(z);                         // blue lights on the cab roof
  if (n === 28 || n === 30) return 'beacon_grille_' + L(z);                          // blue flashers in the grille
  if (n === 38) return 'headlight_' + L(z);
  if (n === 50) return 'ladder_1';                                                  // ram pins and lamps: on the ladder
  if (n === 122) return 'turntable_body';                                          // hinge axle, ram axle, fan grille
  if (n === 112) return 'ram_' + L(z);
  if (n === 94) return 'ram_' + L(z) + '_rod';
  if ([138, 140, 142, 144, 146, 148, 150, 152, 154, 156].includes(n)) return 'locker_' + L(z) + FR(x);
  if (n === 104 || n === 106) return 'outrigger_' + FR(x) + L(z);                  // housings + beams
  if (n === 116 || n === 118 || n === 62 || n === 68) return 'outrigger_' + FR(x) + L(z) + '_leg'; // inner legs + feet
  return x > 0.395 ? 'cab_shell' : 'body_' + n;                                    // everything else: cab or body
}

// ---- 3. textures: crest and plates painted over -------------------------------------------------------------
async function clean(tex) {
  const img = sharp(Buffer.from(tex.getImage()));
  const red = await sharp(Buffer.from(tex.getImage())).extract({ left: 212, top: 1590, width: 68, height: 72 }).png().toBuffer(); // plain red next to the crest
  const plate = (w, h) => ({ input: { create: { width: w, height: h, channels: 3, background: { r: 231, g: 231, b: 224 } } } });
  const out = await img.composite([
    { input: red, left: 139, top: 1590 },
    { ...plate(208, 48), left: 1786, top: 1914 },
    { ...plate(204, 48), left: 1769, top: 1986 },
  ]).png().toBuffer();
  tex.setImage(new Uint8Array(out)).setMimeType('image/png');
}
await clean(meshes.Object_40.mat.getBaseColorTexture());

// ---- 4. nodes --------------------------------------------------------------------------------------------------
const groups = {}; // node name → [{ g, tris }]
for (const [name, g] of Object.entries(meshes)) {
  const n = +name.slice(7);
  for (let f = 0; f < g.ix.length / 3; f++) {
    const to = rule(n, g.pieces[g.comp[f]]);
    if (!to) continue;
    const e = ((groups[to] ??= []).find(e => e.g === g)) || (groups[to].push({ g, tris: [] }), groups[to].at(-1));
    e.tris.push(f);
  }
}
// a node's mesh: one primitive per source mesh, in final coordinates relative to `origin`
function meshOf(name, list, origin = [0, 0, 0]) {
  const mesh = doc.createMesh(name);
  for (const { g, tris } of list) {
    const remap = new Map(), pos = [], nor = [], uv = [], ix = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const v = g.ix[t * 3 + k];
      if (!remap.has(v)) {
        remap.set(v, pos.length / 3);
        const p = F(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]);
        pos.push(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]);
        if (g.nor) nor.push(...FN(g.nor[v * 3], g.nor[v * 3 + 1], g.nor[v * 3 + 2]));
        if (g.uv) uv.push(g.uv[v * 2], g.uv[v * 2 + 1]);
      }
      ix.push(remap.get(v));
    }
    const p = doc.createPrimitive().setMaterial(g.mat).setIndices(acc('SCALAR', new Uint32Array(ix))).setAttribute('POSITION', acc('VEC3', new Float32Array(pos)));
    if (g.nor) p.setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)));
    if (g.uv) p.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv)));
    mesh.addPrimitive(p);
  }
  return mesh;
}
const nodes = {};
const node = (name, parent = scene, t = [0, 0, 0]) => { const n = doc.createNode(name).setTranslation(t); (parent === scene ? scene : nodes[parent]).addChild(n); nodes[name] = n; return n; };
// box of a node's triangles (final coordinates)
function fbox(name) {
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const { g, tris } of groups[name]) for (const t of tris) for (let k = 0; k < 3; k++) { const v = g.ix[t * 3 + k], p = F(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); } }
  return { min: mn, max: mx, c: mn.map((v, a) => (v + mx[a]) / 2) };
}
const withMesh = (name, parent, origin) => { const n = node(name, parent, origin); n.setMesh(meshOf(name, groups[name], origin)); return n; };

// turntable and ladder (all origins 0, so a node's own geometry is in model coordinates)
node('turntable');
withMesh('turntable_body', 'turntable');
withMesh('fan', 'turntable');
withMesh('beacon_rear', 'turntable');
for (const s of ['L', 'R']) { withMesh('ram_' + s, 'turntable'); withMesh('ram_' + s + '_rod', 'ram_' + s); }
node('ladder', 'turntable');
withMesh('ladder_1', 'ladder');
withMesh('ladder_2', 'ladder');
withMesh('ladder_3', 'ladder_2');
// wheels: origin at the hub
for (const k of Object.keys(wheelSets)) { const b = fbox('wheel_' + k); withMesh('wheel_' + k, scene, b.c); }
// lockers, outriggers, doors, mirrors, lights, cab, body
for (const name of Object.keys(groups).filter(n => /^locker_|^door_|^mirror_|^headlight_|^beacon_(front|grille)_|^cab_|^outlet$/.test(n)).sort()) withMesh(name, scene);
for (const name of Object.keys(groups).filter(n => /^outrigger_..$/.test(n)).sort()) { withMesh(name, scene); withMesh(name + '_leg', name); }
const bodyNames = Object.keys(groups).filter(n => /^body_/.test(n));
node('body');
for (const name of bodyNames.sort()) withMesh(name, 'body');
const used = new Set(Object.keys(nodes));
for (const k of Object.keys(groups)) if (!used.has(k)) throw new Error('node not placed: ' + k);

// ---- 5. made in code: water cannon + jet -----------------------------------------------------------------------
function lathe(name, prof, mat, S2 = 24) { // profile [[r, along], …] about +z (the cannon points forward)
  const pos = [], nor = [], ix = [];
  for (let j = 0; j < prof.length; j++) for (let i = 0; i <= S2; i++) {
    const a = 2 * Math.PI * i / S2, [r, h] = prof[j];
    const [r0, h0] = prof[Math.max(0, j - 1)], [r1, h1] = prof[Math.min(prof.length - 1, j + 1)];
    let nr = h1 - h0, nh = -(r1 - r0); const l = Math.hypot(nr, nh) || 1; nr /= l; nh /= l;
    pos.push(r * Math.cos(a), r * Math.sin(a), h); nor.push(nr * Math.cos(a), nr * Math.sin(a), nh);
    if (j < prof.length - 1 && i < S2) { const p = j * (S2 + 1) + i, q = p + S2 + 1; ix.push(p, q, p + 1, p + 1, q, q + 1); }
  }
  const p = doc.createPrimitive().setMaterial(mat).setIndices(acc('SCALAR', new Uint32Array(ix))).setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)));
  return doc.createMesh(name).addPrimitive(p);
}
const L3 = fbox('ladder_3'), L1 = fbox('ladder_1');
const tipZ = L3.max[2], topY = L3.max[1];
const CAN = [0, topY + 0.05, tipZ - 0.25];                // cannon base on the ladder tip
const NOZ = [0, CAN[1] + 0.16, CAN[2] + 0.62];             // nozzle mouth
{
  const red = doc.createMaterial('cannon_red').setBaseColorFactor([0.75, 0.06, 0.04, 1]).setRoughnessFactor(0.45).setMetallicFactor(0.2);
  const steel = doc.createMaterial('cannon_steel').setBaseColorFactor([0.78, 0.79, 0.8, 1]).setRoughnessFactor(0.3).setMetallicFactor(0.9);
  const can = node('cannon', 'ladder_3', CAN);
  const post = doc.createNode('cannon_post').setMesh(lathe('cannon_post', [[0, 0], [0.09, 0], [0.09, 0.2], [0.07, 0.22], [0, 0.22]], red)).setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]); // up
  const barrel = doc.createNode('cannon_barrel').setMesh(lathe('cannon_barrel', [[0, -0.08], [0.08, -0.08], [0.08, 0.12], [0.065, 0.16], [0.06, 0.45], [0.045, 0.62], [0, 0.62]], steel)).setTranslation([0, 0.16, 0]);
  can.addChild(post); can.addChild(barrel);
}
// jet: designed in the raised pose (ladder up CANNON_RAISE degrees about the hinge), stored in the rest pose
const HINGE = [0, ...F(-0.495, 0.146, ZC).slice(1)];
const ca = Math.cos(THETA(CANNON_RAISE)), sa = Math.sin(THETA(CANNON_RAISE));
function THETA(d) { return d * Math.PI / 180; }
const toRaised = p => { const y = p[1] - HINGE[1], z = p[2] - HINGE[2]; return [p[0], HINGE[1] + y * ca + z * sa, HINGE[2] - y * sa + z * ca]; };
const toRest = p => { const y = p[1] - HINGE[1], z = p[2] - HINGE[2]; return [p[0], HINGE[1] + y * ca - z * sa, HINGE[2] + y * sa + z * ca]; };
{
  const n0 = toRaised(NOZ);                                 // nozzle in the raised pose
  const v0 = 11, el = THETA(-4), g = 9.8, T = 1.25;         // m/s, slightly downwards, seconds of flight shown
  const pathR = t => [0, n0[1] + v0 * Math.sin(el) * t - g * t * t / 2, n0[2] + v0 * Math.cos(el) * t];
  // local frame of the jet node: +y along the first part of the jet (rest pose), origin at the nozzle
  const d0 = toRest(pathR(0.05)).map((v, i) => v - NOZ[i]); const l0 = Math.hypot(...d0); const Y = d0.map(v => v / l0);
  const X = [1, 0, 0], Z = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
  const local = p => { const d = p.map((v, i) => v - NOZ[i]); return [d[0] * X[0] + d[1] * X[1] + d[2] * X[2], d[0] * Y[0] + d[1] * Y[1] + d[2] * Y[2], d[0] * Z[0] + d[1] * Z[1] + d[2] * Z[2]]; };
  // quaternion of the frame (columns X, Y, Z)
  const m = [X, Y, Z]; const tr = m[0][0] + m[1][1] + m[2][2]; // rows of R are … build from columns: R = [X Y Z]
  const R = [[X[0], Y[0], Z[0]], [X[1], Y[1], Z[1]], [X[2], Y[2], Z[2]]];
  const qw = Math.sqrt(Math.max(0, 1 + R[0][0] + R[1][1] + R[2][2])) / 2;
  const q = [(R[2][1] - R[1][2]) / (4 * qw), (R[0][2] - R[2][0]) / (4 * qw), (R[1][0] - R[0][1]) / (4 * qw), qw];
  void tr; void m;
  // core stream: a tube along the path, widening; droplets around it, more and wider towards the end
  const rnd = (() => { let s = 17; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const pos = [], col = [], ix = [];
  const add = (p, c) => { pos.push(...p); col.push(...c); return pos.length / 3 - 1; };
  const STEPS = 40, RING = 10;
  const pts = Array.from({ length: STEPS + 1 }, (_, i) => local(toRest(pathR(T * i / STEPS))));
  for (let i = 0; i <= STEPS; i++) {
    const k = i / STEPS, r = 0.06 + 0.3 * k ** 1.4, a0 = 0.85 * (1 - k) ** 0.6 + 0.08;
    const p = pts[i], q2 = pts[Math.min(STEPS, i + 1)], pp = pts[Math.max(0, i - 1)];
    const t = q2.map((v, j) => v - pp[j]); const tl = Math.hypot(...t); t.forEach((v, j) => (t[j] = v / tl));
    const u = [1, 0, 0], w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    for (let j = 0; j < RING; j++) { const a = 2 * Math.PI * j / RING; add(p.map((v, c) => v + r * (Math.cos(a) * u[c] + Math.sin(a) * w[c])), [0.22, 0.5, 0.95, a0]); }
    if (i < STEPS) for (let j = 0; j < RING; j++) { const a = i * RING + j, b = i * RING + (j + 1) % RING; ix.push(a, b, a + RING, b, b + RING, a + RING); }
  }
  // droplets: small octahedra
  for (let d = 0; d < 420; d++) {
    const k = Math.min(1, 0.08 + 0.92 * Math.sqrt(rnd())), i = k * STEPS, i0 = Math.floor(i), f = i - i0;
    const p = pts[i0].map((v, c) => v + (pts[Math.min(STEPS, i0 + 1)][c] - v) * f);
    const spread = 0.06 + 0.55 * k ** 1.3, s = 0.025 + 0.05 * rnd() * (0.4 + k);
    const c = p.map(v => v + (rnd() - 0.5) * 2 * spread);
    const alpha = 0.85 - 0.45 * k;
    const b = add([c[0] + s, c[1], c[2]], [0.3, 0.58, 0.98, alpha]); add([c[0] - s, c[1], c[2]], [0.3, 0.58, 0.98, alpha]);
    add([c[0], c[1] + s * 1.6, c[2]], [0.75, 0.88, 1, alpha]); add([c[0], c[1] - s * 1.6, c[2]], [0.18, 0.42, 0.9, alpha]);
    add([c[0], c[1], c[2] + s], [0.3, 0.58, 0.98, alpha]); add([c[0], c[1], c[2] - s], [0.3, 0.58, 0.98, alpha]);
    for (const [x, y, z] of [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]) ix.push(b + x, b + y, b + z);
  }
  const water = doc.createMaterial('water').setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('BLEND').setDoubleSided(true).setExtension('KHR_materials_unlit', unlit.createUnlit());
  const prim = doc.createPrimitive().setMaterial(water).setIndices(acc('SCALAR', new Uint32Array(ix))).setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('COLOR_0', acc('VEC4', new Float32Array(col)));
  const jet = node('jet', 'ladder_3', NOZ.map((v, i) => v - [0, 0, 0][i]));
  jet.setRotation(q).setScale([0.001, 0.001, 0.001]); // the flame action scales this holder, the mesh is its child
  jet.addChild(doc.createNode('jet_water').setMesh(doc.createMesh('jet_water').addPrimitive(prim)));
}

// ---- 6. numbers for config.json --------------------------------------------------------------------------------
const r3 = v => v.map(a => +a.toFixed(3));
const ramBot = F(-0.448, 0.098, ZC), ramTop = F(-0.2715, 0.138, ZC);
const th = THETA(RAISE), rt = [ramTop[1] - HINGE[1], ramTop[2] - HINGE[2]];
const top2 = [HINGE[1] + rt[0] * Math.cos(th) + rt[1] * Math.sin(th), HINGE[2] - rt[0] * Math.sin(th) + rt[1] * Math.cos(th)];
const v1 = [ramTop[1] - ramBot[1], ramTop[2] - ramBot[2]], v2 = [top2[0] - ramBot[1], top2[1] - ramBot[2]];
const beta = (Math.atan2(v2[0], v2[1]) - Math.atan2(v1[0], v1[1])) * 180 / Math.PI, l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
const turnAxis = F(-0.2075, 0.1, 0.7305), fanHub = F(-0.3445, 0.0845, 0.855);
console.log(JSON.stringify({
  hinge: r3(HINGE), turntable: r3(turnAxis), fan: r3(fanHub), ramBottom: r3(ramBot), ramAngle: +beta.toFixed(1),
  rodOffset: r3([0, v1[0] / l1 * (l2 - l1), v1[1] / l1 * (l2 - l1)]), ladderLen: +(L3.max[2] - L1.min[2]).toFixed(2),
  nozzle: r3(NOZ), size: r3(fbox('body_40').max),
}));

// ---- 7. clean up, textures, compress --------------------------------------------------------------------------
const keep = new Set();
scene.traverse(n => keep.add(n));
for (const n of doc.getRoot().listNodes()) if (!keep.has(n)) n.dispose();
for (const s of doc.getRoot().listScenes()) if (s !== scene) s.dispose();
doc.getRoot().setDefaultScene(scene);
// material names (tyres / rims for the "Lốp xe" / "Vành xe" sub-pieces)
const names = { material_0: 'tire_side', material_2: 'tire_tread', material_12: 'tire_tread_front', material_1: 'rim_hub', material_6: 'rim', material_11: 'rim_front', material_13: 'rim_cap' };
for (const m of doc.getRoot().listMaterials()) if (names[m.getName()]) m.setName(names[m.getName()]);
await doc.transform(
  fn.prune({ keepAttributes: true, keepLeaves: true }),
  fn.dedup(),
  fn.textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^baseColor/, resize: [2048, 2048], quality: 84 }),
  fn.reorder({ encoder: MeshoptEncoder }),
  fn.quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14, quantizeColor: 8 }),
);
for (const b of doc.getRoot().listBuffers().slice(1)) b.dispose();
doc.createExtension(ext.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: ext.EXTMeshoptCompression.EncoderMethod.FILTER });
mkdirSync(dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log('objects/firetruck/model.glb', (statSync(OUT).size / 1048576).toFixed(2), 'MB');
