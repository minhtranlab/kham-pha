// js/face.js – "build a person" (#18): hair, eyes, nose, mouth and ears made in code and put on the mannequin's
// head of the human body. Knows only the body: the head's place comes from config ("face": {"head", "center",
// "radii"}), every shape is fitted onto the real head surface with rays. Friendly, calm faces only (all smiling or
// neutral), in the mannequin's own soft style. Each feature is ONE mesh named face_<feature> (config parts match
// those names, so they are tapped, named, flashed, hidden in the x-ray layers and asked in the game like any part);
// a new choice swaps the mesh's geometry (and the hair colour) in place.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const OPTIONS = {
  hair: ['short', 'long', 'curly', 'ponytail', 'bald'],
  eyes: ['round', 'almond', 'happy', 'lashes'],
  nose: ['button', 'straight', 'wide'],
  mouth: ['smile', 'big', 'calm', 'grin'],
  ears: ['normal', 'small', 'big'],
};
export const HAIR_COLORS = ['#2b2420', '#4e3222', '#80532f', '#c9a05c', '#9a4a2a'];
export const DEFAULT = { hair: 'short', eyes: 'round', nose: 'button', mouth: 'smile', ears: 'normal', color: HAIR_COLORS[1] };
export const FEATURES = Object.keys(OPTIONS);

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const col = hex => new THREE.Color(hex);
const LIP = '#b0605a', DARK = '#2a201c';

const only = (g, keep) => { for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k); return g; };
function merge(list, keep) {
  const gs = list.filter(Boolean).map(g => only(g, keep));
  return gs.length ? mergeGeometries(gs) : null;
}
const ball = (sx, sy, sz, seg = 20) => new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)).scale(sx, sy, sz);

// a tube whose radius follows r(t) (0…1 along the curve), rounded ends
function taper(curve, r, segs = 40, rad = 10) {
  const fr = curve.computeFrenetFrames(segs, false), pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = curve.getPointAt(t), R = r(t);
    for (let j = 0; j <= rad; j++) {
      const a = j / rad * Math.PI * 2, n = fr.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a));
      pos.push(p.x + n.x * R, p.y + n.y * R, p.z + n.z * R); nor.push(n.x, n.y, n.z); uv.push(t, j / rad);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < rad; j++) {
    const a = i * (rad + 1) + j, b = a + rad + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const ends = [0, 1].map(t => { const e = new THREE.SphereGeometry(r(t), rad, 8); const p = curve.getPointAt(t); return e.translate(p.x, p.y, p.z); });
  return mergeGeometries([g, ...ends.map(e => only(e, ['position', 'normal', 'uv']))]);
}

// fine strands for the hair colour texture (multiplies the hair colour, so paint still works)
let strandTex = null;
function strands() {
  if (strandTex) return strandTex;
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 64);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 520; i++) {
    const v = 175 + Math.floor(rnd() * 80);
    x.strokeStyle = `rgb(${v},${v},${v})`; x.lineWidth = 0.6 + rnd() * 1.4;
    const px = rnd() * 256;
    x.beginPath(); x.moveTo(px, 0); x.lineTo(px + (rnd() - 0.5) * 6, 64); x.stroke();
  }
  strandTex = new THREE.CanvasTexture(c);
  strandTex.wrapS = strandTex.wrapT = THREE.RepeatWrapping;
  strandTex.colorSpace = THREE.SRGBColorSpace;
  return strandTex;
}

// root: the model root (body coordinates: metres, y up, facing +z); head: the head mesh; cfg: config "face"
export function createFace(root, head, cfg, skinColor) {
  const C = V(...cfg.center), R = V(...cfg.radii);
  const ray = new THREE.Raycaster();
  root.updateMatrixWorld(true);
  // the head surface along a ray (body coordinates), null if missed
  function hitHead(from, dir) {
    ray.set(root.localToWorld(from.clone()), dir.clone().normalize());
    const h = ray.intersectObject(head, false)[0];
    return h ? root.worldToLocal(h.point.clone()) : null;
  }
  // smooth outward normal of the head (its ellipsoid) at p
  const normal = p => V((p.x - C.x) / (R.x * R.x), (p.y - C.y) / (R.y * R.y), (p.z - C.z) / (R.z * R.z)).normalize();
  // the face seen from the front: depth of the head surface on a 4 mm raster (rays once), read back smoothly
  const FX = 0.072, FY0 = 1.43, FY1 = 1.63, FS = 0.004, NX = Math.round(2 * FX / FS), NY = Math.round((FY1 - FY0) / FS);
  let raster = null, rnorm = null;
  const tri = new THREE.Triangle(), bc = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(head.matrixWorld);
  // the head's own (smooth) normal where a ray hit it, so the patches are shaded exactly like the skin round them
  function headNormal(h) {
    const g = head.geometry, P = g.attributes.position, N = g.attributes.normal, f = h.face, lp = head.worldToLocal(h.point.clone());
    tri.setFromAttributeAndIndices(P, f.a, f.b, f.c).getBarycoord(lp, bc);
    const n = V(0, 0, 0);
    [f.a, f.b, f.c].forEach((v, i) => n.addScaledVector(V(N.getX(v), N.getY(v), N.getZ(v)), bc.getComponent(i)));
    return n.applyMatrix3(nm).normalize();
  }
  function depth(x, y) {
    if (!raster) {
      raster = new Float32Array((NX + 1) * (NY + 1)); rnorm = new Float32Array((NX + 1) * (NY + 1) * 3);
      for (let i = 0; i <= NY; i++) for (let j = 0; j <= NX; j++) {
        const px = -FX + j * FS, py = FY0 + i * FS, k = i * (NX + 1) + j;
        ray.set(root.localToWorld(V(px, py, C.z + 0.4)), V(0, 0, -1));
        const h = ray.intersectObject(head, false)[0];
        const p = h ? root.worldToLocal(h.point.clone()) : V(px, py, C.z + R.z * Math.sqrt(Math.max(0, 1 - (px / R.x) ** 2 - ((py - C.y) / R.y) ** 2)));
        raster[k] = p.z;
        rnorm.set((h && head.geometry.attributes.normal ? headNormal(h) : normal(p)).toArray(), k * 3);
      }
    }
    const fj = THREE.MathUtils.clamp((x + FX) / FS, 0, NX - 1e-6), fi = THREE.MathUtils.clamp((y - FY0) / FS, 0, NY - 1e-6);
    const j = Math.floor(fj), i = Math.floor(fi), tj = fj - j, ti = fi - i, g = (a, b) => raster[a * (NX + 1) + b];
    return (g(i, j) * (1 - tj) + g(i, j + 1) * tj) * (1 - ti) + (g(i + 1, j) * (1 - tj) + g(i + 1, j + 1) * tj) * ti;
  }
  function skinNormal(x, y) { // the head's normal at (x, y), read back smoothly
    depth(x, y);
    const fj = THREE.MathUtils.clamp((x + FX) / FS, 0, NX - 1e-6), fi = THREE.MathUtils.clamp((y - FY0) / FS, 0, NY - 1e-6);
    const j = Math.floor(fj), i = Math.floor(fi), tj = fj - j, ti = fi - i, n = V(0, 0, 0);
    for (const [a, b, w] of [[i, j, (1 - tj) * (1 - ti)], [i, j + 1, tj * (1 - ti)], [i + 1, j, (1 - tj) * ti], [i + 1, j + 1, tj * ti]]) {
      const k = (a * (NX + 1) + b) * 3; n.x += rnorm[k] * w; n.y += rnorm[k + 1] * w; n.z += rnorm[k + 2] * w;
    }
    return n.normalize();
  }
  function front(x, y) {
    const e = 0.002, p = V(x, y, depth(x, y));
    return { p, n: V(-(depth(x + e, y) - depth(x - e, y)) / (2 * e), -(depth(x, y + e) - depth(x, y - e)) / (2 * e), 1).normalize() };
  }
  // a patch of skin over the face (x0…x1, y0…y1, nx × ny squares) raised by fn(x, y) → {h, c, k}: height above the skin,
  // colour, k = how much of that colour (0 = plain skin). Squares of plain skin and coloured squares are kept apart
  // (two material groups), so the skin part takes the head's paint and the colours keep their own.
  const LIFT = 0.00028;
  function patch(x0, x1, y0, y1, nx, ny, fn) {
    const pos = [], flat = [], sn = [], colr = [], kk = [], skinI = [], colI = [];
    for (let i = 0; i <= ny; i++) for (let j = 0; j <= nx; j++) {
      const x = x0 + (x1 - x0) * j / nx, y = y0 + (y1 - y0) * i / ny, r = fn(x, y), f = front(x, y);
      const q = f.p.clone().addScaledVector(f.n, LIFT), p = f.p.addScaledVector(f.n, LIFT + (r.h || 0));
      pos.push(p.x, p.y, p.z); flat.push(q.x, q.y, q.z); sn.push(...skinNormal(x, y).toArray());
      const c = r.k > 0 ? col(r.c).lerp(skinLin, 1 - r.k) : skinLin; // a colour that fades into the skin
      colr.push(c.r, c.g, c.b); kk.push(r.k > 0 ? r.k : 0);
    }
    for (let i = 0; i < ny; i++) for (let j = 0; j < nx; j++) {
      const a = i * (nx + 1) + j, b = a + nx + 1, q = [a, a + 1, b, b + 1];
      (q.some(v => kk[v] > 0) ? colI : skinI).push(a, a + 1, b, b, a + 1, b + 1);
    }
    // normals: the skin's own normal, turned by how much the raised shape differs from the flat patch
    const all = [...skinI, ...colI], nrm = (P) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(all); g.computeVertexNormals(); return g.attributes.normal.array; };
    const nr = nrm(pos), nf = nrm(flat), nor = [];
    for (let v = 0; v < sn.length; v += 3) {
      const n = V(sn[v] + nr[v] - nf[v], sn[v + 1] + nr[v + 1] - nf[v + 1], sn[v + 2] + nr[v + 2] - nf[v + 2]).normalize();
      nor.push(n.x, n.y, n.z);
    }
    return { pos, nor, colr, skinI, colI };
  }
  // patches → one geometry: group 0 = skin squares (material 0), group 1 = coloured squares (material 1)
  function patches(list) {
    const pos = [], nor = [], colr = [], S = [], K = [];
    for (const p of list) {
      const off = pos.length / 3;
      pos.push(...p.pos); nor.push(...p.nor); colr.push(...p.colr);
      S.push(...p.skinI.map(v => v + off)); K.push(...p.colI.map(v => v + off));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    g.setIndex([...S, ...K]);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.addGroup(0, S.length, 0); g.addGroup(S.length, K.length, 1);
    return g;
  }
  const sm = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
  // matrix: local +z along n (out of the skin), local +y up, placed `out` above the surface
  function at(p, n, out = 0) {
    const z = n.clone().normalize(), x = V(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
    return new THREE.Matrix4().makeBasis(x, y, z).setPosition(p.clone().addScaledVector(z, out));
  }

  // --- head radius in every direction from its centre (rays once, then reused by every hair style) ----------
  const NA = 64, NE = 40, E0 = -60;
  let radMap = null;
  const dirOf = (az, el) => V(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  function radius(az, el) {
    if (!radMap) {
      radMap = new Float32Array((NE + 1) * NA);
      for (let i = 0; i <= NE; i++) for (let j = 0; j < NA; j++) {
        const a = j / NA * Math.PI * 2, e = THREE.MathUtils.degToRad(E0 + (90 - E0) * i / NE), d = dirOf(a, e);
        const p = hitHead(C.clone().addScaledVector(d, 0.35), d.clone().negate());
        const ell = 1 / Math.sqrt((d.x / R.x) ** 2 + (d.y / R.y) ** 2 + (d.z / R.z) ** 2);
        radMap[i * NA + j] = p ? Math.max(p.distanceTo(C), ell * 0.9) : ell;
      }
    }
    const fj = ((az / (Math.PI * 2)) % 1 + 1) % 1 * NA, fi = THREE.MathUtils.clamp((THREE.MathUtils.radToDeg(el) - E0) / (90 - E0) * NE, 0, NE);
    const j0 = Math.floor(fj) % NA, j1 = (j0 + 1) % NA, i0 = Math.min(Math.floor(fi), NE - 1), tj = fj - Math.floor(fj), ti = fi - i0;
    const g = (i, j) => radMap[i * NA + j];
    return (g(i0, j0) * (1 - tj) + g(i0, j1) * tj) * (1 - ti) + (g(i0 + 1, j0) * (1 - tj) + g(i0 + 1, j1) * tj) * ti;
  }

  // --- hair ----------------------------------------------------------------------------------------------
  // hairline: lowest elevation (degrees) of the hair at azimuth az (0 = front): front, sides, back
  const line3 = (f, s, b) => { const a = (s + (f + b) / 2) / 2, c = (f + b) / 2 - a, bb = (f - b) / 2; return az => a + bb * Math.cos(az) + c * Math.cos(2 * az); };
  // a cap over the scalp: thickness th(t, az, el) (t = 0 top … 1 hairline); `curtain`: long hair falling behind
  function cap({ hairline, th, rows = 30, cols = 96, curtain = null }) {
    const extra = curtain ? 14 : 0, pos = [], uv = [], idx = [];
    for (let j = 0; j < cols; j++) {
      const az = j / cols * Math.PI * 2, low = THREE.MathUtils.degToRad(hairline(az));
      const w = curtain ? curtain.w(az) : 0;
      let edge = null;
      for (let i = 0; i <= rows; i++) {
        const t = i / rows, el = Math.PI / 2 - (Math.PI / 2 - low) * t;
        const fade = THREE.MathUtils.lerp(1 - THREE.MathUtils.smoothstep(t, 0.72, 1) * 0.88, 1, w);
        const p = C.clone().addScaledVector(dirOf(az, el), radius(az, el) + th(t, az, el) * fade);
        pos.push(p.x, p.y, p.z); uv.push(j / cols * 6, t);
        edge = p;
      }
      for (let k = 1; k <= extra; k++) { // the curtain: straight down from the edge, a little flared
        const f = k / extra, hx = edge.x - C.x, hz = edge.z - C.z, hr = Math.hypot(hx, hz), grow = (hr + curtain.flare * f * w) / (hr || 1);
        pos.push(C.x + hx * grow, edge.y - curtain.len(az) * w * f, C.z + hz * grow); uv.push(j / cols * 6, 1 + f * 2);
      }
    }
    const n = rows + 1 + extra;
    for (let j = 0; j < cols; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = ((j + 1) % cols) * n + i;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  const HAIR = {
    short: () => cap({ hairline: line3(38, 8, -33), th: (t, az, el) => 0.0065 + 0.0045 * Math.sin(el) ** 2 }),
    curly: () => cap({ hairline: line3(35, 3, -30), rows: 44, cols: 140,
      th: (t, az, el) => 0.013 + 0.006 * (0.5 + 0.5 * Math.sin(az * 19) * Math.sin(el * 17 + az * 3)) }),
    long: () => cap({ hairline: line3(38, 6, -3), th: (t, az, el) => 0.0075 + 0.004 * Math.sin(el) ** 2,
      curtain: { w: az => { const d = Math.abs(((az / Math.PI + 1) % 2 + 2) % 2 - 1); return THREE.MathUtils.smoothstep(d, 0.53, 0.66); }, // 0 in front … 1 behind the ears
                 len: az => 0.135 - 0.045 * Math.abs(Math.sin(az)), flare: 0.014 } }),
    ponytail: () => {
      const g = cap({ hairline: line3(40, 8, -30), th: () => 0.0048 });
      const el = THREE.MathUtils.degToRad(16), d = dirOf(Math.PI, el), p0 = C.clone().addScaledVector(d, radius(Math.PI, el) + 0.006);
      const tie = new THREE.TorusGeometry(0.0095, 0.0036, 10, 24).applyMatrix4(at(p0, d, 0.001));
      const tail = taper(new THREE.CatmullRomCurve3([p0, p0.clone().add(V(0, 0.002, -0.028)), p0.clone().add(V(0, -0.035, -0.046)),
        p0.clone().add(V(0, -0.085, -0.04)), p0.clone().add(V(0, -0.125, -0.027))]), t => 0.0035 + 0.0125 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.2)) * (1 - t * 0.55), 48, 14);
      return merge([g, tie, tail], ['position', 'normal', 'uv']);
    },
    bald: () => new THREE.SphereGeometry(0.002, 6, 4).translate(C.x, C.y, C.z), // tucked away inside the head
  };

  // --- eyes: lids, a painted eyeball (white, iris, pupil, a spot of light), lash line, brow in the hair colour -----
  const EY = C.y + 0.005, EX = 0.0315;
  const EYE = { // opening half-width / half-height (m), how pointed the corners are, iris colour
    round: { w: 0.0112, h: 0.0084, p: 2, iris: '#6b4a2e' },
    almond: { w: 0.0128, h: 0.0062, p: 1.45, iris: '#3e2a1d' },
    lashes: { w: 0.0115, h: 0.0086, p: 2, iris: '#4c6f86', lashes: true },
    happy: { w: 0.0115, h: 0.0075, p: 2, closed: true },
  };
  function eyePatch(s, kind, hair) {
    const E = EYE[kind], cx = s * EX;
    return patch(cx - 0.021, cx + 0.021, EY - 0.016, EY + 0.03, 92, 100, (x, y) => {
      const u = (x - cx) / E.w, v = (y - EY) / E.h, au = Math.abs(u);
      // the brow: an arch, thicker inside, in the hair colour
      const bu = s * (x - cx) / 0.0125, by = EY + 0.0195 + 0.0034 * (1 - bu * bu) - bu * 0.0012, bt = 0.0017 * (1 - 0.45 * (bu + 1) / 2);
      const brow = Math.abs(bu) < 1.15 ? (1 - sm(0.55, 1, Math.abs(y - by) / bt)) * (1 - sm(0.85, 1.15, Math.abs(bu))) : 0;
      // inside the opening? (q < 1) – a lens shape whose corners get sharper with p
      const q = au ** E.p + v * v * (v > 0 ? 1 : 1.25), out = Math.max(0, Math.sqrt(q) - 1) * E.h; // ≈ m outside the edge
      let h = 0, c = null, k = 0;
      if (E.closed) { // closed happy eyes: a soft lid and a curved lash line ∩
        const arc = EY - 0.0018 + 0.0052 * (1 - u * u);
        h = au < 1.1 ? 0.0015 * (1 - sm(0, 1, q)) : 0;
        const ln = au < 1.05 ? 1 - sm(0.00045, 0.0009, Math.abs(y - arc)) : 0;
        if (ln > 0) { c = DARK; k = ln; }
      } else if (q < 1) { // the eyeball, seen between the lids
        const d = Math.hypot(x - cx, y - EY + 0.0004), r2 = ((x - cx) ** 2 + (y - EY) ** 2) / 0.0135 ** 2;
        h = 0.0021 * Math.sqrt(Math.max(0, 1 - r2));
        k = 1;
        if (d < 0.003) c = '#141010';
        else if (d < 0.0062) c = '#' + col(E.iris).lerp(col('#1d1612'), sm(0.0045, 0.0062, d) * 0.55).getHexString();
        else c = '#' + col('#f3f0ea').lerp(col('#d8cdc4'), sm(0.55, 1, q)).getHexString(); // white, shaded towards the lids
        if (Math.hypot(x - cx + 0.0021, y - EY - 0.0021) < 0.0011) c = '#ffffff';
      } else { // the lids: a soft rim above the eyeball, lash line on the upper edge
        h = 0.0019 * (1 - sm(0, 0.0045, out)) * (v > 0 ? 1 : 0.75) * (1 - sm(0.85, 1.45, au));
        const lw = E.lashes ? 0.0013 : 0.001, lash = v > 0 && out < lw ? (1 - sm(lw * 0.45, lw, out)) * sm(0, 0.35, v) : 0;
        if (lash > 0) { c = DARK; k = lash; }
        if (E.lashes && s * (x - cx) > 0.004 && v > 0) { // three little lashes at the outer corner
          for (const a of [0, 1, 2]) {
            const lx = cx + s * (0.0055 + a * 0.0032), ly = EY + E.h * (0.82 - a * 0.28) + 0.0012;
            const t = ((x - lx) * s * 0.7 + (y - ly) * 0.7) / 0.0035, dd = Math.abs((x - lx) * s * 0.7 - (y - ly) * 0.7);
            if (t > 0 && t < 1 && dd < 0.00045 * (1 - t * 0.6)) { c = DARK; k = 1; }
          }
        }
      }
      if (brow > 0 && brow >= k) { c = hair; k = brow; h = Math.max(h, 0.0006 * brow); }
      return { h, c, k };
    });
  }
  const EYES = (kind, hair) => [eyePatch(-1, kind, hair), eyePatch(1, kind, hair)];

  // --- nose: one smooth shape rising from the face (bridge, rounded tip, soft wings) -----------------------------------
  const NOSE = {
    button: { H: 0.0045, T: 0.0068, Wg: 0.0026, wx: 0.0105, w: 1 },
    straight: { H: 0.0105, T: 0.0042, Wg: 0.0024, wx: 0.0098, w: 0.85 },
    wide: { H: 0.0062, T: 0.006, Wg: 0.0046, wx: 0.0128, w: 1.25 },
  };
  function nosePatch(kind) {
    const N = NOSE[kind], top = 1.548, tip = 1.506;
    return patch(-0.024, 0.024, 1.492, 1.552, 56, 70, (x, y) => {
      const t = THREE.MathUtils.clamp((top - y) / (top - tip), 0, 1.25), w = (0.0042 + 0.0052 * Math.min(t, 1)) * N.w;
      let h = N.H * Math.pow(Math.min(t, 1), 1.35) * Math.exp(-1.25 * (x / w) ** 2) * (1 - sm(0, 1, (t - 1) / 0.22));
      h += N.T * Math.exp(-((x / (0.0085 * N.w)) ** 2 + ((y - tip - 0.0005) / 0.0075) ** 2));
      h += N.Wg * Math.exp(-(((Math.abs(x) - N.wx) / 0.0055) ** 2 + ((y - tip + 0.001) / 0.005) ** 2));
      return { h: h * (1 - sm(0.016, 0.024, Math.abs(x))) * sm(1.492, 1.5, y), k: 0 };
    });
  }

  // --- mouth: soft lips round a gentle line (all smiling or calm) ------------------------------------------------------
  const MY = 1.477;
  const MOUTH = { smile: { W: 0.0195, k: 17 }, calm: { W: 0.0158, k: 4 }, grin: { W: 0.0245, k: 19, y: -0.0015 }, big: { W: 0.0215, k: 13, open: 0.0112 } };
  function mouthPatch(kind) {
    const M = MOUTH[kind];
    return patch(-0.036, 0.036, MY - 0.019, MY + 0.014, 72, 66, (x, y) => {
      const u = x / M.W, au = Math.abs(u);
      if (au > 1.25) return { h: 0, k: 0 };
      const yc = MY + (M.y || 0) + M.k * x * x, side = Math.sqrt(Math.max(0, 1 - Math.min(1, au) ** 2));
      const tu = 0.0040 * side * (1 - 0.18 * Math.exp(-((x / 0.0035) ** 2))) + 0.0004, tl = 0.0052 * side + 0.0004;
      const gap = M.open ? M.open * (1 - u * u) : 0, top = yc, bot = yc - gap; // big smile: the mouth opens below the line
      let h = 0, c = LIP, k = 0;
      if (y >= top) { const f = (y - top) / tu; if (f < 1) { h = 0.0016 * Math.sin(Math.PI * Math.min(1, f * 0.9 + 0.1)); k = 1 - sm(0.75, 1, f); } }
      else if (y <= bot) { const f = (bot - y) / tl; if (f < 1) { h = 0.0022 * Math.sin(Math.PI * Math.min(1, f * 0.85 + 0.15)); k = 1 - sm(0.7, 1, f); } }
      else { h = 0.0003; k = 1; c = y > top - 0.0034 * (1 - 0.5 * u * u) ? '#f2eee6' : '#6e2f2f'; } // teeth, then the dark inside
      k *= 1 - sm(0.92, 1.12, au);
      if (!M.open && Math.abs(y - yc) < 0.00075 && au < 1.02) { c = '#7a3633'; k = Math.max(k, 1 - sm(0.0003, 0.00075, Math.abs(y - yc))); }
      return { h: h * (1 - sm(0.95, 1.2, au)), c, k };
    });
  }

  // --- ears (skin) ----------------------------------------------------------------------------------------------
  function ear(s, k) {
    const y = C.y - 0.004, z = C.z - 0.006;
    const p = hitHead(V(s * 0.4, y, z), V(-s, 0, 0)) || V(s * R.x, y, z);
    const n = V(s, 0, -0.18).normalize(); // turned slightly backwards
    const m = at(p, n, 0.0035).multiply(new THREE.Matrix4().makeScale(k, k, k));
    // the rim curls round like a "C", open towards the face (lower front), with a small bump (tragus) in the opening
    const fw = s > 0 ? -1 : 1, gap = (fw > 0 ? -0.5 : Math.PI + 0.5);
    const rim = new THREE.TorusGeometry(0.0118, 0.0042, 10, 30, Math.PI * 1.62).rotateZ(gap + Math.PI * 0.19).scale(1, 1.55, 1.1);
    const tragus = ball(0.0036, 0.0045, 0.0034).translate(fw * 0.0082, -0.0045, 0.0008);
    const bowl = ball(0.0112, 0.0175, 0.0032).translate(0, 0.0005, -0.0012);
    const back = ball(0.0135, 0.021, 0.0055).translate(0, 0, -0.0045);
    const lobe = ball(0.0068, 0.0072, 0.0042).translate(0, -0.0205, -0.001);
    return [rim, tragus, bowl, back, lobe].map(g => only(g, ['position', 'normal']).applyMatrix4(m));
  }
  const EARS = { normal: () => [...ear(-1, 1), ...ear(1, 1)], small: () => [...ear(-1, 0.82), ...ear(1, 0.82)], big: () => [...ear(-1, 1.2), ...ear(1, 1.2)] };

  // --- the five meshes --------------------------------------------------------------------------------------------
  const skinLin = col(skinColor);
  const skinMat = () => new THREE.MeshStandardMaterial({ name: 'face_skin', color: skinLin, roughness: 0.72, metalness: 0 }); // takes the head's paint
  const colMat = n => new THREE.MeshStandardMaterial({ name: n, vertexColors: true, roughness: 0.66, metalness: 0 });
  const mats = {
    hair: new THREE.MeshStandardMaterial({ name: 'face_hair', color: DEFAULT.color, roughness: 0.62, metalness: 0, map: strands(), side: THREE.DoubleSide }),
    eyes: [skinMat(), colMat('face_eyes')],
    nose: skinMat(),
    mouth: [skinMat(), colMat('face_mouth')],
    ears: skinMat(),
  };
  const state = { ...DEFAULT };
  const geo = {
    hair: () => HAIR[state.hair](),
    eyes: () => patches(EYES(state.eyes, state.hair === 'bald' ? DEFAULT.color : state.color)),
    nose: () => { const g = patches([nosePatch(state.nose)]); g.clearGroups(); g.deleteAttribute('color'); return g; },
    mouth: () => patches([mouthPatch(state.mouth)]),
    ears: () => merge(EARS[state.ears](), ['position', 'normal']),
  };
  // a holder that undoes the head node's own transform: the meshes are in body coordinates, yet move with the head
  const holder = new THREE.Group();
  holder.matrixAutoUpdate = false;
  holder.matrix.copy(head.matrixWorld).invert().multiply(root.matrixWorld);
  head.add(holder);
  const meshes = {};
  for (const f of FEATURES) {
    const m = new THREE.Mesh(geo[f](), mats[f]);
    m.name = 'face_' + f;
    holder.add(m);
    meshes[f] = m;
  }
  holder.updateMatrixWorld(true);

  // apply choices {hair, eyes, nose, mouth, ears, color}; returns the features whose shape changed
  function set(choice = {}) {
    const next = { ...state };
    for (const f of FEATURES) if (OPTIONS[f].includes(choice[f])) next[f] = choice[f];
    if (HAIR_COLORS.includes(choice.color)) next.color = choice.color;
    const changed = FEATURES.filter(f => next[f] !== state[f]);
    if (next.color !== state.color && !changed.includes('eyes')) changed.push('eyes'); // brows follow the hair colour
    Object.assign(state, next);
    for (const f of changed) {
      const m = meshes[f], old = m.geometry;
      m.geometry = geo[f]();
      if (m.userData.hl) m.userData.hl.geometry = m.geometry; // the amber overlay shares the shape
      old.dispose();
    }
    for (const m of [meshes.hair]) for (const mat of [m.userData.solid || m.material]) mat.color?.set(state.color);
    return changed;
  }
  return { meshes, set, state, holder };
}
