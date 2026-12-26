// node tools/build-dino.mjs <folder with the two Sketchfab downloads> – writes objects/dino/model.glb (living
// Triceratops) + objects/dino/skeleton.glb. Needs GT_DIR (see gt.mjs).
// Both downloads are ONE skinned mesh each. Every piece of surface is given to a body part here (by where it is and by
// the bone that moves it) and each part becomes its own skinned mesh node ("frill", "frontleg_L", "frontleg_L_toes" …)
// on the same skeleton: the app then needs no hand-made tap spheres, the amber glow has the exact shape of the part.
// Living: 121k → ~60k triangles, helper (IK) bones hung under their limb so a leg moves as one, bones renamed,
//   a "breath" morph target for the belly, eyeballs rebuilt (their texture was lost: two files with the same name
//   but for the capital letter, which a Mac disk cannot hold side by side).
// Skeleton: standing pose from the start of its own "Roar" clip (tail trailing), only that clip is kept.
// Both: head towards +z, metres (living ≈ 8 m long), same place and size, so the eye button can swap them.
import { readFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { core, ext, fn, MeshoptEncoder, sharp, makeIO } from './gt.mjs';
const { MeshoptSimplifier } = await (async () => { const { createRequire } = await import('node:module'); const r = createRequire(join(process.env.GT_DIR || '../research/tools', 'package.json')); return import('file://' + r.resolve('meshoptimizer')); })();

const SRC = process.argv[2];
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../objects/dino');
mkdirSync(OUT, { recursive: true });
const io = await makeIO();
await MeshoptSimplifier.ready;

const SCALE = 0.0872;             // living model units → metres
const SKEL = { scale: 14.3, hip: [-11.44, 9.08], from: [0.01, -1.37], floor: [-0.3, -0.83] }; // skeleton → living units (hips on hips, feet on the floor)

// ---- small helpers -------------------------------------------------------------------------------------
async function open(dir, extra = {}) {
  const json = JSON.parse(readFileSync(join(dir, 'scene.gltf'), 'utf8'));
  const resources = {};
  for (const u of [...json.buffers, ...json.images].map(x => x.uri)) {
    const names = existsSync(join(dir, u)) ? u : null;
    // a case-insensitive disk hands out the wrong file for the lost eye texture: always use the replacement
    resources[u] = extra[u] || new Uint8Array(readFileSync(join(dir, names)));
  }
  return io.readJSON({ json, resources });
}
const M4 = { // column-major 4×4
  mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
  pt(m, x, y, z) { return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; },
};
const comp = (t, q, s) => { // compose
  const [x, y, z, w] = q, [a, b, c] = s;
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + w * z) * a, 2 * (x * z - w * y) * a, 0, 2 * (x * y - w * z) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + w * x) * b, 0,
    2 * (x * z + w * y) * c, 2 * (y * z - w * x) * c, (1 - 2 * (x * x + y * y)) * c, 0, ...t, 1];
};
function invert(m) { // affine
  const [a, b, c, , d, e, f, , g, h, i, , tx, ty, tz] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = 1 / (a * A + b * B + c * C);
  const r = [A * D, (c * h - b * i) * D, (b * f - c * e) * D, 0, B * D, (a * i - c * g) * D, (c * d - a * f) * D, 0, C * D, (b * g - a * h) * D, (a * e - b * d) * D, 0, 0, 0, 0, 1];
  r[12] = -(r[0] * tx + r[4] * ty + r[8] * tz); r[13] = -(r[1] * tx + r[5] * ty + r[9] * tz); r[14] = -(r[2] * tx + r[6] * ty + r[10] * tz);
  return r;
}
// Hang `node` under `parent` without moving it.
function rehang(node, parent) {
  const m = M4.mul(invert(parent.getWorldMatrix()), node.getWorldMatrix());
  parent.addChild(node);
  node.setMatrix(m);
}
// Vertex positions as drawn now (bones applied), and the main bone of each vertex.
function skinned(prim, skin) {
  const P = prim.getAttribute('POSITION'), J = prim.getAttribute('JOINTS_0'), W = prim.getAttribute('WEIGHTS_0');
  const joints = skin.listJoints(), ib = skin.getInverseBindMatrices();
  const mats = joints.map((j, i) => M4.mul(j.getWorldMatrix(), ib.getElement(i, [])));
  const pos = new Float32Array(P.getCount() * 3), main = [];
  const p = [], j = [], w = [];
  for (let i = 0; i < P.getCount(); i++) {
    P.getElement(i, p); J.getElement(i, j); W.getElement(i, w);
    const o = [0, 0, 0]; let best = 0; const sum = w[0] + w[1] + w[2] + w[3] || 1;
    for (let k = 0; k < 4; k++) {
      if (!w[k]) continue;
      const q = M4.pt(mats[j[k]], ...p);
      for (let c = 0; c < 3; c++) o[c] += q[c] * w[k] / sum;
      if (w[k] > w[best]) best = k;
    }
    pos.set(o, i * 3);
    main.push(joints[j[best]].getName());
  }
  return { pos, main };
}
// Cut one primitive into named parts: label(position, main bone, vertex index) → node name. Triangles that lie on a
// border between two parts are cut along it, so the edge of a part (its amber glow) is a clean line, not a saw.
function split(doc, prim, skin, parent, S, label, targets) {
  const idx = prim.getIndices().getArray(), groups = new Map(), sems = prim.listSemantics();
  const A = Object.fromEntries(sems.map(k => [k, prim.getAttribute(k)]));
  const V = Object.fromEntries(sems.map(k => [k, Array.from({ length: A[k].getCount() }, (_, i) => A[k].getElement(i, []))]));
  const pos = Array.from({ length: S.main.length }, (_, i) => [S.pos[i * 3], S.pos[i * 3 + 1], S.pos[i * 3 + 2]]), main = [...S.main], org = main.map((_, i) => i);
  const lab = pos.map((p, i) => label(p, main[i], i)), cuts = new Map();
  const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function mix(i, j, k) { // new vertex on the edge i–j
    const n = pos.length, near = k < 0.5 ? i : j;
    pos.push(lerp(pos[i], pos[j], k)); main.push(main[near]); org.push(org[near]);
    for (const s of sems) {
      if (s === 'JOINTS_0' || s === 'WEIGHTS_0') continue;
      const v = lerp(V[s][i], V[s][j], k); if (s === 'NORMAL') { const l = Math.hypot(...v) || 1; v.forEach((x, q) => { v[q] = x / l; }); } V[s].push(v);
    }
    const w = new Map();
    for (const [q, f] of [[i, 1 - k], [j, k]]) V.JOINTS_0[q].forEach((jn, c) => { if (V.WEIGHTS_0[q][c]) w.set(jn, (w.get(jn) || 0) + V.WEIGHTS_0[q][c] * f); });
    const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((a, b) => a + b[1], 0);
    while (top.length < 4) top.push([0, 0]);
    V.JOINTS_0.push(top.map(t => t[0])); V.WEIGHTS_0.push(top.map(t => t[1] / sum));
    return n;
  }
  function cut(i, j) { // where the label changes on the edge i–j (same point whichever way round, and across UV seams)
    if (i > j) [i, j] = [j, i];
    const key = i + '_' + j; if (cuts.has(key)) return cuts.get(key);
    const flip = pos[i].join() > pos[j].join(), [p, q] = flip ? [j, i] : [i, j];
    let lo = 0, hi = 1;
    for (let n = 0; n < 12; n++) { const m = (lo + hi) / 2; if (label(lerp(pos[p], pos[q], m), main[m < 0.5 ? p : q], m < 0.5 ? org[p] : org[q]) === lab[p]) lo = m; else hi = m; }
    const v = mix(p, q, Math.max(0.02, Math.min(0.98, (lo + hi) / 2))); cuts.set(key, v); return v;
  }
  const put = (n, ...v) => { if (!groups.has(n)) groups.set(n, []); groups.get(n).push(...v); };
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]], l = v.map(i => lab[i]);
    if (l[0] === l[1] && l[1] === l[2]) { put(l[0], ...v); continue; }
    const k = [0, 1, 2].find(k => l[(k + 1) % 3] === l[(k + 2) % 3]);
    if (k != null) {
      const [a, b, c] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]], ab = cut(a, b), ac = cut(a, c);
      put(lab[a], a, ab, ac); put(lab[b], ab, b, c, ab, c, ac);
    } else {
      const [a, b, c] = v, ab = cut(a, b), bc = cut(b, c), ca = cut(c, a), m = mix(mix(a, b, 0.5), c, 1 / 3);
      put(lab[a], a, ab, m, a, m, ca); put(lab[b], b, bc, m, b, m, ab); put(lab[c], c, ca, m, c, m, bc);
    }
  }
  const buffer = doc.getRoot().listBuffers()[0];
  for (const [n, tri] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const map = new Map(), order = [];
    const out = new Uint32Array(tri.map(i => { if (!map.has(i)) { map.set(i, order.length); order.push(i); } return map.get(i); }));
    const np = doc.createPrimitive().setMaterial(prim.getMaterial()).setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(buffer));
    for (const sem of prim.listSemantics()) {
      const el = A[sem].getElementSize(), arr = new (sem === 'JOINTS_0' ? Uint16Array : Float32Array)(order.length * el);
      order.forEach((i, k) => { for (let c = 0; c < el; c++) arr[k * el + c] = V[sem][i][c]; });
      np.setAttribute(sem, doc.createAccessor().setType(A[sem].getType()).setArray(arr).setBuffer(buffer));
    }
    const mesh = doc.createMesh(n).addPrimitive(np);
    if (targets) {
      const arr = new Float32Array(order.length * 3); let any = 0;
      order.forEach((i, k) => { const d = targets.delta(pos[i], V.NORMAL[i]); arr.set(d, k * 3); any = Math.max(any, Math.hypot(...d)); });
      if (any > 0.01) {
        np.addTarget(doc.createPrimitiveTarget(targets.name).setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(buffer)));
        mesh.setWeights([0]).setExtras({ targetNames: [targets.name] });
      }
    }
    parent.addChild(doc.createNode(n).setMesh(mesh).setSkin(skin));
    console.log('  ', n.padEnd(20), tri.length / 3, 'triangles');
  }
}
async function textures(doc, sizes) {
  for (const t of doc.getRoot().listTextures()) {
    const [size, q] = sizes(t) || [1024, 85];
    const img = await sharp(Buffer.from(t.getImage())).resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: q }).toBuffer();
    t.setImage(new Uint8Array(img)).setMimeType('image/webp').setURI('');
    console.log('  texture', t.getName() || '', size, (img.length / 1024 | 0) + ' KB');
  }
  doc.createExtension(ext.EXTTextureWebP).setRequired(true);
}
async function save(doc, file) {
  doc.getRoot().listAccessors().forEach(a => a.listParents().length < 2 && a.dispose());
  await doc.transform(fn.dedup({ propertyTypes: ['Accessor', 'Texture'] }), fn.prune({ keepLeaves: true, keepAttributes: false }), fn.reorder({ encoder: MeshoptEncoder }),
    fn.quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizationVolume: 'scene' }));
  doc.createExtension(ext.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: ext.EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(join(OUT, file), doc);
  console.log(file, (statSync(join(OUT, file)).size / 1048576).toFixed(2), 'MB, skins', doc.getRoot().listSkins().length);
}
const wrap = (doc, name, m) => { // one root node with the final transform
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const root = doc.createNode(name).setMatrix(m);
  for (const c of scene.listChildren()) root.addChild(c);
  scene.listChildren().forEach(c => scene.removeChild(c));
  scene.addChild(root);
  return root;
};
// living units → metres: scaled, turned so the head looks to +z, centred on x
const WORLD = [-SCALE, 0, 0, 0, 0, SCALE, 0, 0, 0, 0, -SCALE, 0, -11.44 * SCALE, 0, 0, 1];

// ---- living Triceratops ----------------------------------------------------------------------------------
{
  // reptile eye: rows of the texture = rings around the pupil (the sphere's pole looks outwards)
  const eye = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050403"/><stop offset=".10" stop-color="#050403"/><stop offset=".12" stop-color="#5a3208"/>
    <stop offset=".17" stop-color="#c17a1c"/><stop offset=".23" stop-color="#a8641a"/><stop offset=".27" stop-color="#4a2a0c"/><stop offset=".30" stop-color="#1d130a"/><stop offset=".40" stop-color="#3a2a1c"/><stop offset="1" stop-color="#2a1d14"/></linearGradient></defs>
    <rect width="256" height="256" fill="url(#g)"/>${Array.from({ length: 70 }, (_, i) => `<rect x="${(i * 37.7) % 256}" y="32" width="${1 + i % 3}" height="${26 + (i * 7) % 12}" fill="${i % 2 ? '#e9ab45' : '#3c1f06'}" opacity=".28"/>`).join('')}</svg>`)).png().toBuffer();
  const doc = await open(join(SRC, 'triceratops_horridus'), { 'textures/material_baseColor.jpeg': new Uint8Array(eye) });
  const root = doc.getRoot(), skin = root.listSkins()[0], node = re => root.listNodes().find(n => re.test(n.getName()));
  // bones: readable names (R = the animal's right), helpers under their limb
  const NAMES = { 'Bone_16': 'b_body', 'Bone.001_15': 'b_chest', 'Bone.002_4': 'b_neck', 'Bone.003_3': 'b_head', 'Bone.014_0': 'b_snout', 'Bone.015_1': 'b_jaw',
    'Bone.016_9': 'b_shoulder_R', 'Bone.017_8': 'b_fore1_R', 'Bone.018_7': 'b_fore2_R', 'Bone.019_6': 'b_fore3_R', 'Bone.020_5': 'b_fore4_R', 'CODO.L_35': 'b_elbow_R', 'IK DELANTE.L_34': 'b_heel_fore_R',
    'Bone.026_14': 'b_shoulder_L', 'Bone.027_13': 'b_fore1_L', 'Bone.028_12': 'b_fore2_L', 'Bone.029_11': 'b_fore3_L', 'Bone.030_10': 'b_fore4_L', 'CODO.L.001_44': 'b_elbow_L', 'IK DELANTE.L.001_43': 'b_heel_fore_L',
    'Bone.021_31': 'b_hip_R', 'Bone.022_30': 'b_hind1_R', 'Bone.023_29': 'b_hind2_R', 'Bone.024_28': 'b_hind3_R', 'Bone.025_27': 'b_hind4_R', 'RODILLA.L_32': 'b_knee_R', 'ik atras.L_33': 'b_heel_hind_R',
    'Bone.031_40': 'b_hip_L', 'Bone.032_39': 'b_hind1_L', 'Bone.033_38': 'b_hind2_L', 'Bone.034_37': 'b_hind3_L', 'Bone.035_36': 'b_hind4_L', 'RODILLA.L.001_41': 'b_knee_L', 'ik atras.L.001_42': 'b_heel_hind_L',
    'Bone.004_25': 'b_tail1', 'Bone.005_24': 'b_tail2', 'Bone.006_23': 'b_tail3', 'Bone.007_22': 'b_tail4', 'Bone.008_21': 'b_tail5', 'Bone.009_20': 'b_tail6', 'Bone.010_19': 'b_tail7', 'Bone.011_18': 'b_tail8', 'Bone.012_17': 'b_tail9' };
  for (const n of root.listNodes()) if (NAMES[n.getName()]) n.setName(NAMES[n.getName()]);
  const b = n => root.listNodes().find(x => x.getName() === n);
  for (const s of ['L', 'R']) {
    rehang(b('b_elbow_' + s), b('b_shoulder_' + s)); rehang(b('b_heel_fore_' + s), b('b_fore4_' + s));
    rehang(b('b_knee_' + s), b('b_hip_' + s)); rehang(b('b_heel_hind_' + s), b('b_hind4_' + s));
  }
  // one mesh again (Sketchfab had cut it at 65k vertices), fewer triangles
  const nodes = ['Object_7', 'Object_8'].map(n => b(n)), prims = nodes.map(n => n.getMesh().listPrimitives()[0]);
  for (const p of prims) for (const s of ['TANGENT', 'TEXCOORD_1', 'TEXCOORD_2', 'TEXCOORD_3']) p.setAttribute(s, null);
  const parent = nodes[0].getParentNode();
  let prim = fn.joinPrimitives(prims);
  nodes.forEach(n => n.dispose());
  const mat = prim.getMaterial();
  mat.getMetallicRoughnessTextureInfo()?.setTexCoord(0); mat.getNormalTextureInfo()?.setTexCoord(0);
  mat.setDoubleSided(false);
  const mesh = doc.createMesh('tmp').addPrimitive(prim), tmp = doc.createNode('tmp').setMesh(mesh); parent.addChild(tmp);
  fn.weldPrimitive(prim);
  fn.simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: 0.6, error: 0.001 });
  console.log('living triangles', prim.getIndices().getCount() / 3, 'vertices', prim.getAttribute('POSITION').getCount());
  const S = skinned(prim, skin);
  // every point of the skin → part. x = distance from the middle, y = height, s = towards the head (−z of the model)
  const part = ([X, y, z], bone) => {
    const x = Math.abs(X + 11.44), s = -z, side = X > -11.44 ? 'R' : 'L';
    const has = re => re.test(bone);
    if (s > 17 && has(/head|snout|jaw|neck/)) {
      if (x > 1.2 && s > 28 && y > 30 - 0.556 * (s - 28.4) && y > 27.5 - 0.1 * (s - 32)) return 'horns_brow';
      if (s > 37.4 && y > 23.8 - 0.37 * (s - 37.6)) return 'horns_nose';
      if (s > 35.4 && y < 19 + 0.49 * (s - 35.5)) return 'beak';
      if (Math.hypot(s - 31.08, y - 24.75) < 1.9 && x > 1.5) return `eye_${side}_lid`;
      if (y > 21.3 && s < 22.8 + 0.39 * (y - 21.5) && has(/head/)) return 'frill';
      if (y > 21.5 - 0.72 * (s - 24) && s > 21) return 'head';
      return 'neck';
    }
    if (s > 16.5 && has(/neck|head|chest/)) return 'neck';
    if (z > 16 + 0.25 * (y - 15)) return 'tail';
    if (s > 8 && s < 17.6 && x > 5.4 && (y < 9.5 || (y < 13 ? s > 8.3 && s < 16.6 : ((s - 12.45) / 4.15) ** 2 + ((y - 13) / 6.9) ** 2 < 1))) return `frontleg_${side}` + (y < 2.4 && s > 14.2 ? '_toes' : '');
    if (z > 2.6 + (y < 9 ? 1.5 : 0) && (y < 22 || ((z - 9.2) / 7.2) ** 2 + ((y - 22) / 9.5) ** 2 < 1) && x > 3 && has(/hip|hind|knee|heel_hind/) && (y > 15 ? x > 5 : true)) return `backleg_${side}` + (y < 2.4 && z < 8.4 ? '_toes' : '');
    if (y > 27) return 'back';
    if (y < 16.5) return 'belly';
    return 'skin';
  };
  const sm = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const delta = ([, y, z], n) => { // breathing: the trunk swells, most at the belly, nothing at the neck, tail and feet
    const w = sm(1.25 - Math.hypot((z + 2) / 15, (y - 17) / 14)) * sm((y - 7) / 4) * 1.5;
    return [n[0] * w, n[1] * w, n[2] * w * 0.3];
  };
  split(doc, prim, skin, parent, S, part, { name: 'breath', delta });
  tmp.dispose(); mesh.dispose();
  // eyeballs: two small spheres, pole outwards and a little forward, fixed to the head bone
  const eyeMat = root.listMaterials().find(m => m.getName() === 'material').setName('eyeball').setRoughnessFactor(0.12).setMetallicFactor(0).setDoubleSided(false);
  const hj = skin.listJoints().indexOf(b('b_head'));
  for (const [side, cx, sx] of [['L', -13.71, -1], ['R', -9.08, 1]]) {
    const pos = [], nor = [], uv = [], jo = [], we = [], ix = [], U = 32, V = 24, r = 1.02;
    const pole = [sx * 0.86, 0.05, -0.5].map((v, _, a) => v / Math.hypot(...a));
    const e1 = [0, 1, 0].map((v, k) => v - pole[1] * pole[k]).map((v, _, a) => v / Math.hypot(...a));
    const e2 = [pole[1] * e1[2] - pole[2] * e1[1], pole[2] * e1[0] - pole[0] * e1[2], pole[0] * e1[1] - pole[1] * e1[0]];
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      const th = Math.PI * j / V, ph = 2 * Math.PI * i / U;
      const n = [0, 1, 2].map(k => pole[k] * Math.cos(th) + (e1[k] * Math.cos(ph) + e2[k] * Math.sin(ph)) * Math.sin(th));
      nor.push(...n); pos.push(cx + n[0] * r, 24.74 + n[1] * r, -31.07 + n[2] * r); uv.push(i / U, j / V); jo.push(hj, 0, 0, 0); we.push(1, 0, 0, 0);
      if (j < V && i < U) { const a = j * (U + 1) + i, c = a + U + 1; ix.push(a, c, a + 1, a + 1, c, c + 1); }
    }
    const buffer = root.listBuffers()[0], acc = (t, a) => doc.createAccessor().setType(t).setArray(a).setBuffer(buffer);
    const p = doc.createPrimitive().setMaterial(eyeMat).setIndices(acc('SCALAR', new Uint32Array(ix)))
      .setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor))).setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv)))
      .setAttribute('JOINTS_0', acc('VEC4', new Uint16Array(jo))).setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array(we)));
    parent.addChild(doc.createNode(`eye_${side}`).setMesh(doc.createMesh(`eye_${side}`).addPrimitive(p)).setSkin(skin));
  }
  const old = root.listNodes().find(n => n.getName() === 'Object_14'); old.getMesh().dispose(); old.dispose();
  wrap(doc, 'living', WORLD);
  const base = mat.getBaseColorTexture(), nrm = mat.getNormalTexture();
  await textures(doc, t => t === base ? [2048, 90] : t === nrm ? [2048, 86] : t === eyeMat.getBaseColorTexture() ? [256, 90] : [1024, 75]);
  await save(doc, 'model.glb');
}

// ---- skeleton --------------------------------------------------------------------------------------------
{
  const doc = await open(join(SRC, 'animated_triceratops_skeleton'));
  const root = doc.getRoot(), skin = root.listSkins()[0];
  const roar = root.listAnimations().find(a => /\|Roar$/.test(a.getName())).setName('Roar');
  for (const a of root.listAnimations()) if (a !== roar) { a.listChannels().forEach(c => c.dispose()); a.listSamplers().forEach(c => c.dispose()); a.dispose(); }
  // pose: the clip's start; the tail as it hangs a moment later (trailing, not curled)
  const at = (smp, t) => {
    const T = smp.getInput().getArray(), V = smp.getOutput(), n = T.length;
    let i = 0; while (i < n - 2 && T[i + 1] < t) i++;
    const k = n < 2 ? 0 : Math.max(0, Math.min(1, (t - T[i]) / (T[i + 1] - T[i]))), a = V.getElement(i, []), c = V.getElement(Math.min(n - 1, i + 1), []);
    if (a.length === 4 && a[0] * c[0] + a[1] * c[1] + a[2] * c[2] + a[3] * c[3] < 0) c.forEach((v, q) => { c[q] = -v; });
    const r = a.map((v, q) => v + (c[q] - v) * k), l = a.length === 4 ? Math.hypot(...r) : 1;
    return r.map(v => v / l);
  };
  for (const c of roar.listChannels()) {
    const n = c.getTargetNode(), v = at(c.getSampler(), /^Tail/.test(n.getName()) ? 2 : 0);
    ({ translation: () => n.setTranslation(v), rotation: () => n.setRotation(v), scale: () => n.setScale(v) })[c.getTargetPath()]?.();
  }
  const node = root.listNodes().find(n => n.getMesh()), prim = node.getMesh().listPrimitives()[0], parent = node.getParentNode();
  for (const s of ['TANGENT', 'TEXCOORD_1']) prim.setAttribute(s, null);
  const S = skinned(prim, skin);
  // separate bones of the mesh = pieces that share no vertex position
  const idx = prim.getIndices().getArray(), P = prim.getAttribute('POSITION').getArray(), key = new Map(), up = [];
  const id = i => { const k = [0, 1, 2].map(c => Math.round(P[i * 3 + c] * 1e5)).join(); if (!key.has(k)) { key.set(k, up.length); up.push(up.length); } return key.get(k); };
  const find = a => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  const vid = Array.from({ length: P.length / 3 }, (_, i) => id(i));
  for (let i = 0; i < idx.length; i += 3) { up[find(vid[idx[i]])] = find(vid[idx[i + 1]]); up[find(vid[idx[i + 1]])] = find(vid[idx[i + 2]]); }
  const count = new Map();
  for (const i of idx) { const k = find(vid[i]); if (!count.has(k)) count.set(k, {}); const c = count.get(k); c[S.main[i]] = (c[S.main[i]] || 0) + 1; }
  const bone = new Map([...count].map(([k, c]) => [k, Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]]));
  const spine = ['neck_08', 'Bone.005_07', 'Bone.003_06', 'Bone.002_05', 'Bone.006_04', 'Bone.001_03', 'Bone_02'].map(n => root.listNodes().find(x => x.getName() === n).getWorldTranslation());
  const axisAt = z => { for (let i = 0; i < spine.length - 1; i++) { const a = spine[i], b = spine[i + 1]; if (z <= a[2] && z >= b[2]) { const k = (a[2] - z) / (a[2] - b[2]); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; } } return z > spine[0][2] ? spine[0] : spine.at(-1); };
  const part = ([x, y, z], _, i) => {
    const b = bone.get(find(vid[i]));
    if (/^headtop/.test(b)) {
      if (Math.abs(x) > 0.08 && y > 1.05 && z > 1.8 + (1.36 - y) * 0.32) return 'horns_brow';
      if (z > 2.14 && y > 0.6) return 'horns_nose';
      if (z > 2.1 && y <= 0.6) return 'beak_top';
      if (Math.hypot(z - 1.73, y - 1.05) < 0.135 && Math.abs(x) > 0.12) return 'skull_socket';
      if (y > 0.86 && z < 1.33 + 0.3 * (y - 0.9)) return 'frill';
      return 'skull';
    }
    if (/^headbot/.test(b)) return z > 1.86 ? 'beak_bottom' : 'skull_jaw';
    if (/^hand\.([lr])/.test(b) || /^leg\.([lr])\.0(1[6-9]|2\d|3[01])_/.test(b)) return z > -0.6 ? `frontleg_${/\.l\./.test(b) ? 'L' : 'R'}` : `backleg_${/\.l\./.test(b) ? 'L' : 'R'}`;
    if (/^(Bone\.009|leg\.[lr]\.(1|033|034)_)/.test(b)) return 'hip';
    if (/^leg\.([lr])/.test(b)) return `backleg_${/\.l\./.test(b) ? 'L' : 'R'}`;
    if (/^Tail/.test(b)) return 'tail';
    if (/^(Bone_02|neck)/.test(b)) return 'backbone';
    const a = axisAt(z);
    return Math.abs(x - a[0]) < 0.12 && y > a[1] - 0.14 ? 'backbone' : 'ribs';
  };
  split(doc, prim, skin, parent, S, part);
  node.dispose();
  await doc.transform(fn.resample({ tolerance: 1e-3 }));
  const k = SKEL.scale; // skeleton metres → living units (turned to face −z like it), then the common WORLD
  wrap(doc, 'skeleton', M4.mul(WORLD, [-k, 0, 0, 0, 0, k, 0, 0, 0, 0, -k, 0, SKEL.hip[0] + SKEL.from[0] * k, SKEL.floor[0] - SKEL.floor[1] * k, SKEL.hip[1] + SKEL.from[1] * k, 1]));
  const m = root.listMaterials()[0].setDoubleSided(true);
  await textures(doc, t => t === m.getBaseColorTexture() ? [2048, 86] : t === m.getNormalTexture() ? [2048, 80] : [1024, 75]);
  await save(doc, 'skeleton.glb');
}
