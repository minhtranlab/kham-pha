// node tools/build-solar.mjs <folder with the Solar System Scope 2K textures> – writes objects/solar/model.glb.
// Needs GT_DIR (see gt.mjs). Spheres are made here; the model holds one node tree per body:
//   <id>_orbit (turns about the Sun) → <id>_at (distance) → <id>_tilt → <id>_spin (turns about its own axis) → <id> (mesh)
// plus earth_clouds, moon (in its own moon_orbit around the Earth), jupiter_spot, saturn_rings and the thin path_* lines.
// Real order, NOT real scale: sizes and distances are chosen so that a small child can see and tap every body.
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { core, ext, fn, MeshoptEncoder, sharp, makeIO } from './gt.mjs';

const SRC = process.argv[2], OUT = join(dirname(fileURLToPath(import.meta.url)), '../objects/solar');
mkdirSync(OUT, { recursive: true });
const io = await makeIO();
const doc = new core.Document(), buffer = doc.createBuffer(), scene = doc.createScene('solar');
const unlit = doc.createExtension(ext.KHRMaterialsUnlit), strength = doc.createExtension(ext.KHRMaterialsEmissiveStrength);
doc.createExtension(ext.EXTTextureWebP).setRequired(true);
const rad = d => d * Math.PI / 180;

// id: radius, orbit radius, angle at start (0 = towards +x, 90 = towards the camera side +z), axis tilt, texture
const BODIES = {
  mercury: { r: 0.46, a: 3.7, at: 62, tilt: 0, tex: '2k_mercury.jpg', size: 1024, q: 78 },
  venus: { r: 0.66, a: 5.3, at: 158, tilt: 3, tex: '2k_venus_atmosphere.jpg', size: 1024, q: 84 },
  earth: { r: 0.74, a: 7.5, at: 20, tilt: 23.4, tex: '2k_earth_daymap.jpg', size: 2048, q: 84 },
  mars: { r: 0.56, a: 9.6, at: 112, tilt: 25, tex: '2k_mars.jpg', size: 1024, q: 82 },
  jupiter: { r: 1.6, a: 12, at: 60, tilt: 3, tex: '2k_jupiter.jpg', size: 2048, q: 82 },
  saturn: { r: 1.25, a: 16, at: 172, tilt: 26.7, tex: '2k_saturn.jpg', size: 2048, q: 88 },
  uranus: { r: 0.98, a: 19.3, at: 28, tilt: 97.8, tex: '2k_uranus.jpg', size: 1024, q: 92 },
  neptune: { r: 0.95, a: 21.5, at: 116, tilt: 28, tex: '2k_neptune.jpg', size: 1024, q: 92 },
};
const SUN = 2.5, MOON = { r: 0.28, a: 1.3, at: 235 };
const SPOT = { u: 752 / 2048, v: 624 / 1024, lon: 11, lat: 6.2 }; // Great Red Spot on the texture; half-axes in degrees

// ---- textures --------------------------------------------------------------------------------------------
const texture = async (name, img, { size, q, alpha }) => {
  const w = await sharp(img).resize(size, null, { withoutEnlargement: true }).webp({ quality: q, alphaQuality: 80, smartSubsample: true }).toBuffer();
  console.log(name.padEnd(14), (w.length / 1024 | 0) + ' KB');
  return doc.createTexture(name).setImage(new Uint8Array(w)).setMimeType('image/webp');
};
const src = f => readFileSync(join(SRC, f));
async function redSpot(img) { // the spot is very pale on the map: a warm red laid softly over it, so a child finds it
  const x = SPOT.u * 2048, y = SPOT.v * 1024;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024"><defs><radialGradient id="g"><stop offset="0" stop-color="#b8401c" stop-opacity=".8"/><stop offset=".6" stop-color="#c4512a" stop-opacity=".62"/><stop offset="1" stop-color="#c4512a" stop-opacity="0"/></radialGradient></defs><ellipse cx="${x}" cy="${y}" rx="60" ry="34" fill="url(#g)"/></svg>`;
  return sharp(img).composite([{ input: Buffer.from(svg), blend: 'multiply' }]).png().toBuffer();
}
async function cloudAlpha(img) { // grey picture → white with that grey as transparency
  const { data, info } = await sharp(img).resize(1024).greyscale().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4, 255);
  for (let i = 0; i < info.width * info.height; i++) out[i * 4 + 3] = Math.min(255, Math.max(0, (data[i * info.channels] - 14) * 1.15));
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// ---- geometry --------------------------------------------------------------------------------------------
const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);
const prim = (g, mat) => doc.createPrimitive().setMaterial(mat).setIndices(g.ix).setAttribute('POSITION', g.pos).setAttribute('NORMAL', g.nor).setAttribute('TEXCOORD_0', g.uv);
// part of a unit sphere: u0…u1 round the equator, v0…v1 from the north pole down (0…1), texture as on a world map
function sphere(U, V, keep = null, lift = 1) {
  const pos = [], nor = [], uv = [], ix = [];
  const [u0, u1, v0, v1] = keep || [0, 1, 0, 1];
  for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
    const u = u0 + (u1 - u0) * i / U, v = v0 + (v1 - v0) * j / V, th = v * Math.PI, ph = u * 2 * Math.PI;
    const n = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
    nor.push(...n); pos.push(...n.map(x => x * lift)); uv.push(u, v);
    if (i < U && j < V) { const a = j * (U + 1) + i, b = a + U + 1; if (v > 0 || j) ix.push(a, b, a + 1); ix.push(b, b + 1, a + 1); }
  }
  return { pos: acc('VEC3', new Float32Array(pos)), nor: acc('VEC3', new Float32Array(nor)), uv: acc('VEC2', new Float32Array(uv)), ix: acc('SCALAR', new Uint16Array(ix)) };
}
// elliptical patch of the sphere, a hair above it, same texture: its own mesh, so it can be tapped and glow alone
function patch({ u, v, lon, lat }, lift) {
  const pos = [], nor = [], uv = [], ix = [], R = 6, S = 36;
  for (let r = 0; r <= R; r++) for (let s = 0; s < S; s++) {
    const a = 2 * Math.PI * s / S, uu = u + Math.cos(a) * lon / 360 * r / R, vv = v + Math.sin(a) * lat / 180 * r / R, th = vv * Math.PI, ph = uu * 2 * Math.PI;
    const n = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
    nor.push(...n); pos.push(...n.map(x => x * lift)); uv.push(uu, vv);
    if (r < R) { const p = r * S + s, q = r * S + (s + 1) % S; ix.push(p, p + S, q, q, p + S, q + S); }
  }
  // v grows downwards, so the winding above looks inwards: turn it round
  for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  return { pos: acc('VEC3', new Float32Array(pos)), nor: acc('VEC3', new Float32Array(nor)), uv: acc('VEC2', new Float32Array(uv)), ix: acc('SCALAR', new Uint16Array(ix)) };
}
function ring(r0, r1, S = 160) { // flat, u = from the inner to the outer edge
  const pos = [], nor = [], uv = [], ix = [];
  for (let s = 0; s <= S; s++) for (const [k, r] of [0, 1, 2, 3].map(k => r0 + (r1 - r0) * k / 3).entries()) {
    const a = 2 * Math.PI * s / S; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); nor.push(0, 1, 0); uv.push(0.005 + 0.33 * k, s / S);
    if (s < S && k < 3) { const p = s * 4 + k; ix.push(p, p + 4, p + 1, p + 1, p + 4, p + 5); }
  }
  return { pos: acc('VEC3', new Float32Array(pos)), nor: acc('VEC3', new Float32Array(nor)), uv: acc('VEC2', new Float32Array(uv)), ix: acc('SCALAR', new Uint16Array(ix)) };
}
const BALL = sphere(96, 56);
const add = (parent, name, g, mat) => { const n = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim(g, mat))); parent.addChild(n); return n; };
const node = (parent, name) => { const n = doc.createNode(name); parent.addChild(n); return n; };
const yaw = d => [0, Math.sin(rad(d) / 2), 0, Math.cos(rad(d) / 2)], roll = d => [0, 0, Math.sin(rad(-d) / 2), Math.cos(rad(-d) / 2)];
const matte = (name, tex) => doc.createMaterial(name).setBaseColorTexture(tex).setRoughnessFactor(1).setMetallicFactor(0);

// ---- bodies ----------------------------------------------------------------------------------------------
{
  const t = await texture('sun', src('2k_sun.jpg'), { size: 2048, q: 80 });
  const m = doc.createMaterial('sun').setBaseColorFactor([0, 0, 0, 1]).setRoughnessFactor(1).setMetallicFactor(0).setEmissiveTexture(t).setEmissiveFactor([1, 1, 1])
    .setExtension('KHR_materials_emissive_strength', strength.createEmissiveStrength().setEmissiveStrength(1.7));
  add(node(scene, 'sun_spin'), 'sun', BALL, m).setScale([SUN, SUN, SUN]);
}
const line = doc.createMaterial('path').setBaseColorFactor([0.55, 0.65, 0.85, 0.32]).setAlphaMode('BLEND').setDoubleSided(true).setExtension('KHR_materials_unlit', unlit.createUnlit());
for (const [id, b] of Object.entries(BODIES)) {
  let img = src(b.tex);
  if (id === 'jupiter') img = await redSpot(img);
  const mat = matte(id, await texture(id, img, b));
  const orbit = node(scene, id + '_orbit').setRotation(yaw(-b.at));
  const at = node(orbit, id + '_at').setTranslation([b.a, 0, 0]);
  // the tilt always leans the same way in space at the start, whatever the start angle
  const tilt = node(at, id + '_tilt').setRotation((([ax, ay, az, aw], [bx, by, bz, bw]) => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])(yaw(b.at), roll(b.tilt)));
  const spin = node(tilt, id + '_spin');
  add(spin, id, BALL, mat).setScale([b.r, b.r, b.r]);
  const w = 0.018 + b.a * 0.0012;
  add(scene, 'path_' + id, ring(b.a - w, b.a + w, 200), line);
  if (id === 'jupiter') add(spin, 'jupiter_spot', patch(SPOT, 1.003), mat).setScale([b.r, b.r, b.r]);
  if (id === 'saturn') {
    const t = await texture('saturn_rings', await sharp(src('2k_saturn_ring_alpha.png')).linear([1.75, 1.7, 1.55, 1], [6, 4, 0, 0]).png().toBuffer(), { size: 2048, q: 90 });
    const m = doc.createMaterial('saturn_rings').setBaseColorTexture(t).setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('BLEND').setDoubleSided(true).setExtension('KHR_materials_unlit', unlit.createUnlit());
    add(tilt, 'saturn_rings', ring(b.r * 1.24, b.r * 2.27), m);
  }
  if (id === 'earth') {
    const t = await texture('earth_clouds', await cloudAlpha(src('2k_earth_clouds.jpg')), { size: 1024, q: 60 });
    const m = matte('earth_clouds', t).setAlphaMode('BLEND');
    const k = b.r * 1.018;
    add(node(tilt, 'earth_clouds_spin'), 'earth_clouds', BALL, m).setScale([k, k, k]);
    const mo = node(at, 'moon_orbit').setRotation(yaw(-MOON.at));
    add(node(node(mo, 'moon_at').setTranslation([MOON.a, 0, 0]), 'moon_spin'), 'moon', BALL, matte('moon', await texture('moon', src('2k_moon.jpg'), { size: 1024, q: 74 }))).setScale([MOON.r, MOON.r, MOON.r]);
  }
}
await doc.transform(fn.prune({ keepAttributes: true, keepLeaves: true, keepSolidTextures: true }), fn.reorder({ encoder: MeshoptEncoder }), fn.quantize({ pattern: /^NORMAL$/, quantizeNormal: 10 }));
doc.createExtension(ext.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: ext.EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(join(OUT, 'model.glb'), doc);
console.log('objects/solar/model.glb', (statSync(join(OUT, 'model.glb')).size / 1048576).toFixed(2), 'MB');
