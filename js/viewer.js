// js/viewer.js – shared 3D core: load a model, pick parts (first + second tap), x-ray, camera.
// Camera: on the first tap of a part it glides calmly (GLIDE_MS) to a good view of that part – the part's
// "view" preset from config.json, else automatic framing – then the child has full control. No move when the
// part is already well framed; a second tap (sub-piece) only comes closer when the sub-piece is too small.
// Nothing here knows about a particular object: names, rules and actions all come from
// objects/<id>/config.json (see README.md for the schema).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { AMBER, glowLevel, createPlayer, rigFor, restOf } from './actions.js';
import { createFace } from './face.js';

const TAP_PX = 8;            // a tap = pointer moved less than this …
const TAP_MS = 500;          // … and was released within this time
const GLIDE_MS = 1200;       // calm camera glide, ease-in-out
const FILL = 0.5;            // a framed part spans about half of the shorter screen side
const FRAMED_MIN = 0.18;     // already well framed: centre in the middle 50 % of the screen and at least this big
const KID_MIN = 0.1;         // a sub-piece smaller than this on screen gets a closer look on the second tap
const GHOST_OPACITY = 0.1;   // x-ray shell: one light, even see-through material
const GLASS_OPACITY = 0.35;  // transmission is too heavy for iPad: plain see-through glass instead
const HL_OPACITY = 1.15;     // amber overlay (× glow level): shows on any material, glass and metal included
const FADE_MS = 800;         // eye button on an object with an inside model: the outside fades away / back
const HINT_S = 1.4;          // game hint: two soft blinks
const DEFAULT_VIEW = { dir: [1, 0.42, 1.15], distance: 0.8, targetY: 0.42 };

const regexes = list => (list || []).map(s => new RegExp(s));

// --- config → rules -------------------------------------------------------
function compile(cfg) {
  const prep = p => ({
    ...p,
    re: regexes(p.match),
    matRe: regexes(p.material), // optional: match on the mesh's material name instead
    unitRe: p.unit ? new RegExp(p.unit) : null,
    kids: (p.children || []).map(prep),
  });
  return {
    parts: (cfg.parts || []).map(prep),
    hide: regexes(cfg.hide),
    ignore: regexes(cfg.ignore),
    ghost: new Set(cfg.xray?.ghost || []),
    ghostNodes: regexes(cfg.xray?.nodes), // more nodes that turn see-through (e.g. a shell hiding small parts)
    view: { ...DEFAULT_VIEW, ...cfg.view },
  };
}

const named = (o, root, fn) => {
  for (let n = o; n && n !== root; n = n.parent) {
    if (!n.name) continue;
    const r = fn(n.name);
    if (r !== undefined) return r;
  }
};

// From a mesh up to the model root, the nearest named node that matches decides.
// At each node: hide → parts (config order, first wins) → ignore (stops the walk, not tappable).
function classify(mesh, C, root) {
  return named(mesh, root, name => {
    if (C.hide.some(r => r.test(name))) return { hide: true };
    const part = C.parts.find(p => p.re.some(r => r.test(name)));
    if (part) {
      let unit = part.id;
      if (part.unitRe) {
        const m = named(mesh, root, nm => part.unitRe.exec(nm) || undefined);
        if (m) unit = part.id + ':' + (m[1] ?? m[0]);
      }
      const mats = [].concat(mesh.material).map(m => m.name);
      const kid = part.kids.find(k => k.matRe.some(r => mats.some(n => r.test(n))))
        || named(mesh, root, nm => part.kids.find(k => k.re.some(r => r.test(nm))));
      return { part, unit, kid };
    }
    if (C.ignore.some(r => r.test(name))) return null;
  }) ?? null;
}

// regions: [{sphere:[x,y,z,r]} | {box:[x1,y1,z1,x2,y2,z2]}] in the model's own coordinates.
function inRegions(regions, p) {
  return (regions || []).some(r => r.sphere
    ? p.distanceTo(new THREE.Vector3(r.sphere[0], r.sphere[1], r.sphere[2])) <= r.sphere[3]
    : r.box && p.x >= r.box[0] && p.y >= r.box[1] && p.z >= r.box[2] && p.x <= r.box[3] && p.y <= r.box[4] && p.z <= r.box[5]);
}

function regionMarkers(regions) {
  return (regions || []).map(r => {
    const mat = new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, depthWrite: false });
    let m;
    if (r.sphere) {
      m = new THREE.Mesh(new THREE.SphereGeometry(r.sphere[3], 24, 16), mat);
      m.position.set(r.sphere[0], r.sphere[1], r.sphere[2]);
    } else {
      const [a, b, c, d, e, f] = r.box;
      m = new THREE.Mesh(new THREE.BoxGeometry(d - a, e - b, f - c), mat);
      m.position.set((a + d) / 2, (b + e) / 2, (c + f) / 2);
    }
    m.visible = false;
    m.userData.marker = true;
    m.raycast = () => {};
    return m;
  });
}

function prepMaterial(mat) {
  const m = mat.clone(); // own copy: glow and x-ray must not leak to meshes sharing a material
  if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.opacity = GLASS_OPACITY; }
  m.userData.glass = m.transparent && m.opacity < 0.7; // paint mode: glass only gets a light tint
  m.userData.base = { op: m.opacity, tr: m.transparent, dw: m.depthWrite, em: m.emissive?.clone(), ei: m.emissiveIntensity };
  return m;
}

// Amber highlight that works on every material (emissive alone does nothing on glass, or on a
// material whose emissive map is dark): a flat amber copy of the mesh drawn on top of it.
function overlay(o) {
  if (o.userData.hl) return o.userData.hl;
  const side = [].concat(o.material)[0]?.side ?? THREE.FrontSide;
  const mat = new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, depthWrite: false, side,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  if (o.userData.shaped) mat.map = [].concat(o.material)[0].map; // glow in the shape of the texture (clouds)
  let hl;
  if (o.isSkinnedMesh) { hl = new THREE.SkinnedMesh(o.geometry, mat); hl.bind(o.skeleton, o.bindMatrix); hl.bindMode = o.bindMode; }
  else hl = new THREE.Mesh(o.geometry, mat);
  if (o.morphTargetInfluences) hl.morphTargetInfluences = o.morphTargetInfluences; // breathes along with its mesh
  hl.frustumCulled = o.frustumCulled;
  hl.renderOrder = 10;
  hl.raycast = () => {};
  hl.visible = false;
  hl.userData.overlay = true;
  o.add(hl);
  o.userData.hl = hl;
  return hl;
}

const WHITE = new THREE.Color(1, 1, 1);
// k: amber selection glow (0 = none); light: {level, color} when the part is lit by an action.
function emit(o, k, light) {
  const g = light?.glow ? light.level : 0; // a soft coloured glow from an action (pulse), drawn like the amber one
  if (!o.userData.marker && (k > 0 || g > 0 || o.userData.hl)) {
    const hl = overlay(o);
    hl.visible = (k > 0 || g > 0) && o.visible;
    hl.material.color.set(g > 0 && !(k > 0) ? light.color : AMBER);
    hl.material.opacity = Math.min(0.9, (k > 0 ? k * (o.userData.shaped ? 2 : 1) : g * 0.6) * HL_OPACITY);
    if (g > 0) return;
  }
  for (const m of [].concat(o.material)) {
    if (o.userData.marker) { o.visible = k > 0; m.opacity = k * 0.6; continue; }
    if (!m.emissive) continue;
    const b = m.userData.base;
    if (light && light.level > 0) {
      m.emissive.copy(light.color || (b.em.getHex() ? b.em : WHITE));
      m.emissiveIntensity = (b.full ?? b.ei ?? 1) * light.level;
    } else if (k > 0) { m.emissive.setHex(AMBER); m.emissiveIntensity = k; }
    else { m.emissive.copy(b.em); m.emissiveIntensity = b.ei; }
  }
}

// --- paint mode (#10) -------------------------------------------------------------------------------------
// A painted material keeps its texture detail, roughness, metalness and lights: the colour it would show is
// turned to brightness (relative to the material's average brightness) and multiplied by the paint colour.
// Glass gets a light tint only. Materials are patched the first time they are painted (one shared shader).
const PAINT_GLASS = 0.35;
const avgCache = new WeakMap();
const lum = c => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
function averageLum(mat) { // average linear brightness of colour × texture (the texture is sampled once, small)
  let a = lum(mat.color || WHITE);
  const img = mat.map?.image;
  if (img) {
    if (!avgCache.has(img)) {
      let v = 0.5;
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 32;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0, 32, 32);
        const d = cx.getImageData(0, 0, 32, 32).data, lin = x => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        let sum = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 16) { sum += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]); n++; }
        if (n) v = sum / n;
      } catch (e) { /* unreadable picture: a middle value */ }
      avgCache.set(img, v);
    }
    a *= avgCache.get(img);
  }
  return Math.max(0.02, a);
}
function paintHook(shader) {
  const u = this.userData.paintU;
  Object.assign(shader.uniforms, { uPaint: u.color, uPaintOn: u.on, uPaintAvg: u.avg });
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', 'uniform vec3 uPaint;\nuniform float uPaintOn;\nuniform float uPaintAvg;\nvoid main() {')
    .replace('#include <map_fragment>', `#include <map_fragment>
  if (uPaintOn > 0.0) {
    float pl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    diffuseColor.rgb = mix(diffuseColor.rgb, uPaint * clamp(pl / uPaintAvg, 0.3, 1.5), uPaintOn);
  }`);
}
const paintKey = () => 'paint1';
function paintMaterial(mat, color) { // color: '#rrggbb', or null = original
  if (!mat.userData.paintU) {
    if (!color) return;
    mat.userData.paintU = { color: { value: new THREE.Color() }, on: { value: 0 }, avg: { value: averageLum(mat) } };
    mat.onBeforeCompile = paintHook;
    mat.customProgramCacheKey = paintKey;
    mat.needsUpdate = true;
  }
  const u = mat.userData.paintU;
  if (color) u.color.value.set(color);
  u.on.value = color ? (mat.userData.glass ? PAINT_GLASS : 1) : 0;
}

function ghostMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0, transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
  m.userData.base = { op: GHOST_OPACITY, tr: true, dw: false, em: new THREE.Color(0), ei: 1 };
  return m;
}

// The nodes that move for a unit: from each mesh up, the highest node still belonging to the part
// (a door moves as its whole door node, with what hangs on it; a mirror moves as its own meshes).
function moveNodes(meshes, part, root) {
  const set = new Set();
  for (const m of meshes) {
    if (m.userData.info?.kid?.still) continue; // a sub-piece that stays put (gauge panel behind a steering wheel)
    let top = m;
    for (let n = m.parent; n && n !== root; n = n.parent) {
      if (!n.name) continue;
      if (part.re.some(r => r.test(n.name))) top = n; else break;
    }
    set.add(top);
  }
  const has = n => { for (let p = n.parent; p; p = p.parent) if (set.has(p)) return true; return false; };
  return [...set].filter(n => !has(n));
}

// Model tweaks from config, before anything is measured (so they become the rest pose):
// "pose":   [{"clips":"<regex on clip names>", "at":seconds}] – the model's own animation, set at that time;
// "resize": [{"node":"<regex on node names>", "scale":2, "shift":[x,y,z]}] – a node scaled about its bottom
//           centre (it stays standing on the floor), then moved by `shift` (model units).
function restPose(root, cfg, clips) {
  for (const p of cfg.pose || []) {
    const re = new RegExp(p.clips);
    for (const clip of clips) {
      if (!re.test(clip.name)) continue;
      for (const tr of clip.tracks) {
        const i = tr.name.lastIndexOf('.'), name = tr.name.slice(0, i), prop = tr.name.slice(i + 1);
        const node = root.getObjectByName(name) || root.getObjectByName(name.replace(/_/g, '.'));
        if (node && ['position', 'quaternion', 'scale'].includes(prop)) node[prop].fromArray(tr.createInterpolant().evaluate(p.at));
      }
    }
  }
  for (const r of cfg.resize || []) {
    const re = new RegExp(r.node);
    const nodes = [];
    root.traverse(n => { if (n !== root && n.name && re.test(n.name) && !nodes.some(t => isBelow(n, t))) nodes.push(n); });
    for (const n of nodes) {
      root.updateMatrixWorld(true);
      const foot = b => { const c = b.getCenter(new THREE.Vector3()); c.y = b.min.y; return c; };
      const before = foot(new THREE.Box3().setFromObject(n));
      n.scale.multiplyScalar(r.scale ?? 1);
      root.updateMatrixWorld(true);
      const delta = before.sub(foot(new THREE.Box3().setFromObject(n))).add(new THREE.Vector3(...(r.shift || [0, 0, 0])));
      n.position.copy(n.parent.worldToLocal(n.getWorldPosition(new THREE.Vector3()).add(delta)));
    }
  }
  root.updateMatrixWorld(true);
}

// Nodes whose name matches `re`; "$1" in it stands for the piece of the unit ("leg:L" → "L").
function nodesOf(root, re, key) {
  const r = new RegExp(re.replace(/\$1/g, key.split(':')[1] ?? '')), out = [];
  root.traverse(n => { if (n !== root && n.name && !n.userData.overlay && r.test(n.name)) out.push(n); });
  return out;
}

const isBelow = (n, top) => { for (let p = n.parent; p; p = p.parent) if (p === top) return true; return false; };

function softShadow(w, d) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const cx = cv.getContext('2d');
  const g = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  cx.fillStyle = g;
  cx.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.002;
  m.raycast = () => {};
  return m;
}

// "space" (config): plain dark background + faint fixed stars for one object; everything else keeps the app's grey.
function makeStars(n) {
  const pos = [], col = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const z = rnd() * 2 - 1, a = rnd() * 2 * Math.PI, r = Math.sqrt(1 - z * z), b = 0.18 + 0.6 * rnd() ** 4;
    pos.push(r * Math.cos(a) * 300, z * 300, r * Math.sin(a) * 300);
    col.push(b, b, b * (1 + 0.12 * rnd()));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false, toneMapped: false }));
  p.frustumCulled = false;
  p.raycast = () => {};
  p.renderOrder = -10;
  return p;
}

// "halos" (config): soft light around a round node (a sun's glare, a thin air layer).
function makeHalo({ color, size = 2, inner = 0.4, opacity = 0.8 }, radius) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const cx = cv.getContext('2d'), c = new THREE.Color(color), rgb = `${c.r * 255 | 0},${c.g * 255 | 0},${c.b * 255 | 0}`;
  const g = cx.createRadialGradient(128, 128, 128 * inner, 128, 128, 128);
  for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, `rgba(${rgb},${(1 - i / 8) ** 2.4})`);
  cx.fillStyle = g;
  cx.fillRect(0, 0, 256, 256);
  const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), blending: THREE.AdditiveBlending, transparent: true, opacity, depthWrite: false, toneMapped: false }));
  m.scale.setScalar(radius * 2 * size);
  m.userData.halo = { opacity, r: radius * size };
  m.raycast = () => {};
  return m;
}

// --- viewer ---------------------------------------------------------------
export function createViewer(wrap, { onPick = () => {}, onProgress = () => {}, onSound = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);
  wrap.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const makeEnvironment = () => {
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment?.dispose();
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
  };
  makeEnvironment();
  // iPad/Safari (and headless Chrome) can lose the WebGL context; the baked environment must be rebuilt.
  renderer.domElement.addEventListener('webglcontextrestored', makeEnvironment);
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(4, 8, 5);
  scene.add(sun);

  const cam = new THREE.PerspectiveCamera(35, 1, 0.01, 500);
  const ctr = new OrbitControls(cam, renderer.domElement);
  ctr.enableDamping = true;
  ctr.enablePan = false;
  ctr.minPolarAngle = 0.02;
  ctr.maxPolarAngle = Math.PI - 0.02; // the child may look from below (underbody)

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = new Map(); // id → Promise<object state>
  const ray = new THREE.Raycaster();
  let cur = null, sel = null, camAnim = null, xray = false;
  let main = null, fade = null; // main: the open object (cur = the side of it that shows); fade: running swap
  // movement clock (ms); runs at `speed` × real time – tests slow it down to take pictures mid-movement
  const clock = { t: 0, last: null, speed: 1 };

  function resize() {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(wrap);

  // outer: the outside object this one is the inside of (xray.variant) – same frame, size and floor shadow
  function build(root, cfg, base, clips = [], outer = null) {
    const C = compile(cfg);
    const o = { cfg, C, root, clips, group: new THREE.Group(), meshes: [], units: new Map(), markers: new Map() };
    o.group.add(root);
    restPose(root, cfg, clips);
    let box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    if (outer) root.position.copy(outer.root.position);
    else root.position.set(-c.x, -box.min.y, -c.z); // centre on the floor
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    o.size = box.getSize(new THREE.Vector3());
    o.maxDim = Math.max(o.size.x, o.size.y, o.size.z);
    o.radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    if (outer) for (const k of ['size', 'maxDim', 'radius', 'shadow']) o[k] = outer[k];
    else o.shadow = softShadow(o.size.x * 1.5, o.size.z * 1.5);
    o.holder = outer ? outer.holder : new THREE.Group(); // what stands in the scene: outside + inside + shadow
    o.holder.add(o.group);
    if (!outer) o.holder.add(o.shadow);

    // "face" (body, #18): hair, eyes, nose, mouth, ears made in code on the head (js/face.js) – plain parts from here on
    if (cfg.face) {
      const head = root.getObjectByName(cfg.face.head);
      if (head?.isMesh) o.face = createFace(root, head, cfg.face, '#' + [].concat(head.material)[0].color.getHexString());
    }
    root.traverse(m => {
      if (!m.isMesh) return;
      const info = classify(m, C, root);
      if (info?.hide) { m.visible = false; return; }
      m.material = Array.isArray(m.material) ? m.material.map(prepMaterial) : prepMaterial(m.material);
      m.userData.info = info;
      m.userData.shaped = !!(info?.kid ?? info?.part)?.shaped;
      if (m.isSkinnedMesh) m.frustumCulled = false; // bones carry it out of its rest-pose bounds
      if (info?.part.dim != null) for (const mat of [].concat(m.material)) { // lights look off at rest
        const b = mat.userData.base;
        b.full = b.ei;
        b.ei *= info.part.dim;
        mat.emissiveIntensity = b.ei;
      }
      m.userData.ghost = (info && C.ghost.has(info.part.id)) || !!named(m, root, nm => C.ghostNodes.some(r => r.test(nm)) || undefined);
      o.meshes.push(m);
      if (info) {
        if (!o.units.has(info.unit)) o.units.set(info.unit, []);
        o.units.get(info.unit).push(m);
      }
    });
    // units: what moves and how (rest poses and pivots are taken now, while everything is at rest)
    o.center = new THREE.Vector3(0, o.size.y / 2, 0);
    const find = re => o.meshes.filter(m => named(m, root, nm => re.test(nm) || undefined));
    o.data = new Map();
    for (const [key, meshes] of o.units) {
      const part = meshes[0].userData.info.part;
      const box = new THREE.Box3();
      meshes.forEach(m => box.expandByObject(m));
      const u = { part, meshes, box, center: box.getCenter(new THREE.Vector3()), nodes: part.action?.nodes ? nodesOf(root, part.action.nodes, key) : moveNodes(meshes, part, root), kidBox: new Map() };
      if (part.glow) { // glows with other meshes too (a skin: the whole body)
        u.glow = find(new RegExp(part.glow));
        u.glow.forEach(m => box.expandByObject(m));
      }
      for (const m of meshes) { // rest-pose box of each sub-piece (camera framing on the second tap)
        const kid = m.userData.info.kid;
        if (kid) { if (!u.kidBox.has(kid)) u.kidBox.set(kid, new THREE.Box3()); u.kidBox.get(kid).expandByObject(m); }
      }
      u.nodes.forEach(restOf);
      u.rig = rigFor(part.action, u, { root, center: o.center, find, clips: o.clips, meshes: o.meshes });
      o.data.set(key, u);
    }
    // "sub" movements of an action: extra units made of other nodes, keyed "<unit>~<i>", played with it
    for (const [key, u] of [...o.data]) {
      (u.part.action?.sub || []).forEach((sub, i) => {
        const nodes = nodesOf(root, sub.nodes, key).filter((n, _, all) => !all.some(t => isBelow(n, t)));
        const meshes = [];
        nodes.forEach(n => n.traverse(m => { if (m.isMesh && !m.userData.overlay) meshes.push(m); }));
        if (!nodes.length) return;
        const box = new THREE.Box3();
        meshes.forEach(m => box.expandByObject(m));
        if (box.isEmpty()) box.copy(u.box); // bones carry no mesh of their own
        const su = { part: { ...u.part, action: sub }, meshes, box, center: box.getCenter(new THREE.Vector3()), nodes };
        nodes.forEach(restOf);
        su.rig = rigFor(sub, su, { root, center: o.center, find, clips: o.clips, meshes: o.meshes });
        o.data.set(key + '~' + i, su);
      });
    }
    o.player = createPlayer(o.data);
    o.allNodes = [...new Set([...o.data.values()].flatMap(u => [...u.nodes, ...(u.rig?.nodes || []), ...(u.rig?.tracks || []).map(t => t.node)]))];
    o.lit = new Set();
    // "orbits": nodes that turn all the time about their own y axis, one round in `period` seconds. While a
    // part that travels is selected they all stand still (nothing passes in front of it), except "keep" (a body
    // turning about itself) and "free" (a moon: stops only when it is the selected one);
    // "boost": times faster while the selected sub-piece is on it; "face": while its part is selected it turns
    // until that node looks at the camera, and waits there.
    // "incline": [degrees, node degrees] – the orbit's plane tilted about a horizontal line (at `node` degrees
    // round from +x), its "guide" nodes (the drawn path) tilted with it; "steady": nodes under the turning one
    // that keep their direction in space (a planet's tilted axis keeps pointing the same way all year).
    o.orbits = (cfg.orbits || []).flatMap(c => nodesOf(root, c.node, '').map(n => {
      if (c.incline) {
        const [deg, at = 0] = c.incline, w = THREE.MathUtils.degToRad(at);
        const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(Math.cos(w), 0, -Math.sin(w)), THREE.MathUtils.degToRad(deg));
        n.quaternion.premultiply(tilt);
        if (c.guide) nodesOf(root, c.guide, '').forEach(g => g.quaternion.premultiply(tilt));
      }
      const steady = c.steady ? nodesOf(root, c.steady, '').map(s => ({ s, q: s.quaternion.clone() })) : [];
      return { ...c, n, steady, q: n.quaternion.clone(), a: 0, rate: 1, faceNode: c.face ? nodesOf(root, c.face, '')[0] : null };
    }));
    root.updateMatrixWorld(true);
    o.guides = cfg.guides ? o.meshes.filter(m => new RegExp(cfg.guides).test(m.name)) : [];
    o.haloes = [];
    for (const h of cfg.halos || []) for (const n of nodesOf(root, h.node, '')) {
      n.geometry.computeBoundingSphere();
      const s = makeHalo(h, n.geometry.boundingSphere.radius * n.getWorldScale(new THREE.Vector3()).x);
      n.parent.add(s);
      o.haloes.push(s);
    }
    // A ray through a skinned mesh works every bone out again for every triangle (slow on an iPad): while the object
    // is at rest a plain copy of the rest pose is hit instead.
    for (const m of o.meshes) {
      if (!m.isSkinnedMesh) continue;
      const g = new THREE.BufferGeometry(), n = m.geometry.attributes.position.count, a = new Float32Array(n * 3), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) m.getVertexPosition(i, v).toArray(a, i * 3);
      g.setAttribute('position', new THREE.BufferAttribute(a, 3));
      g.setIndex(m.geometry.index);
      const still = new THREE.Mesh(g, m.material);
      m.raycast = (r, hits) => {
        if (o.player.count()) { THREE.SkinnedMesh.prototype.raycast.call(m, r, hits); return; }
        still.matrixWorld = m.matrixWorld;
        const k = hits.length;
        still.raycast(r, hits);
        for (let i = k; i < hits.length; i++) hits[i].object = m;
      };
    }
    // taps on a skinned mesh are first tried against its bounds: leave room for its movements
    for (const m of o.meshes) if (m.isSkinnedMesh) { m.computeBoundingSphere(); m.boundingSphere.radius *= 2; m.boundingBox.expandByVector(m.boundingBox.getSize(new THREE.Vector3())); }
    // textures replaced from files next to the model: {"<material name>": "file.png"}
    for (const [name, file] of Object.entries(cfg.textures || {})) {
      new THREE.TextureLoader().load(base + file, tex => {
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        for (const m of o.meshes) for (const mat of [].concat(m.material)) if (mat.name === name) { mat.map = tex; mat.needsUpdate = true; }
      });
    }
    for (const p of C.parts) {
      for (const item of [p, ...p.kids]) {
        if (!item.regions) continue;
        const list = regionMarkers(item.regions);
        list.forEach(mk => root.add(mk));
        o.markers.set(item, list);
      }
    }
    return o;
  }

  // Paint mode (#10): brush = '#rrggbb' or 'reset' while the palette is open, null = explore. What is painted is
  // kept per object side in localStorage: {"<unit>": "#hex", "<unit>/<sub-piece id>": "#hex" | null (= original)}.
  let brush = null;
  const PAINT_STORE = 'khampha.paint.';
  const paintMeshes = (o, key) => { const [unit, kid] = key.split('/'); return (o.units.get(unit) || []).filter(m => !kid || m.userData.info.kid?.id === kid); };
  const applyPaint = (o, key, color) => {
    for (const m of paintMeshes(o, key)) for (const mat of [].concat(m.userData.solid || m.material)) paintMaterial(mat, color);
    // the face (#18): its skin (nose, ears, round the eyes and lips) takes the head's paint
    if (o.face && key === o.cfg.face.paintWith) for (const m of Object.values(o.face.meshes)) for (const mat of [].concat(m.userData.solid || m.material)) if (mat.name === 'face_skin') paintMaterial(mat, color);
  };
  const savePaint = o => { try { localStorage.setItem(PAINT_STORE + o.pid, JSON.stringify(o.paint)); } catch (e) { /* private mode: not remembered */ } };
  function loadPaint(o, pid) {
    o.pid = pid;
    try { o.paint = JSON.parse(localStorage.getItem(PAINT_STORE + pid)) || {}; } catch (e) { o.paint = {}; }
    for (const k of Object.keys(o.paint).sort((a, b) => a.includes('/') - b.includes('/'))) applyPaint(o, k, o.paint[k]); // units, then sub-pieces
  }
  function paintItem(o, unit, kid, color) { // color null = back to the original
    if (kid) {
      const key = unit + '/' + kid.id;
      if (color) o.paint[key] = color; else if (o.paint[unit]) o.paint[key] = null; else delete o.paint[key];
      applyPaint(o, key, color);
    } else { // the whole unit, its sub-pieces with it
      for (const k of Object.keys(o.paint)) if (k.startsWith(unit + '/')) delete o.paint[k];
      if (color) o.paint[unit] = color; else delete o.paint[unit];
      applyPaint(o, unit, color);
    }
    savePaint(o);
  }
  function clearPaint(o) {
    for (const unit of o.units.keys()) applyPaint(o, unit, null);
    o.paint = {};
    savePaint(o);
  }

  // An object is one model, or two: with "xray": {"variant": {"model", "parts", …}} the eye button swaps the
  // outside for that inside model (o.alt), which shares its place, size and floor shadow.
  function load(id, base, cfg) {
    if (!loaded.has(id)) {
      const files = [cfg.model, cfg.xray?.variant?.model].filter(Boolean), done = files.map(() => 0);
      const get = (file, i) => new Promise((resolve, reject) => loader.load(base + file, resolve,
        e => { if (e.total) { done[i] = e.loaded / e.total; onProgress(done.reduce((a, b) => a + b) / done.length); } }, reject));
      loaded.set(id, Promise.all(files.map(get)).then(([g, inside]) => {
        const o = build(g.scene, cfg, base, g.animations);
        loadPaint(o, id);
        if (inside) {
          o.alt = build(inside.scene, { view: cfg.view, ...cfg.xray.variant }, base, inside.animations, o);
          loadPaint(o.alt, id + '~inside');
          prepFade(o);
          showSide(o, false);
        }
        return o;
      }));
      loaded.get(id).catch(() => loaded.delete(id));
    }
    return loaded.get(id);
  }

  // The outside must fade evenly, without showing its own far side through itself: while it fades, a colourless
  // copy fills the depth first. The inside is drawn before it and stays solid.
  function prepFade(o) {
    o.veil = [];
    for (const m of o.meshes) {
      for (const mat of [].concat(m.material)) { mat.transparent = true; mat.forceSinglePass = true; mat.needsUpdate = true; }
      m.renderOrder = 5;
      const mat = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, side: [].concat(m.material)[0].side, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
      let d;
      if (m.isSkinnedMesh) { d = new THREE.SkinnedMesh(m.geometry, mat); d.bind(m.skeleton, m.bindMatrix); d.bindMode = m.bindMode; d.frustumCulled = false; }
      else d = new THREE.Mesh(m.geometry, mat);
      if (m.morphTargetInfluences) d.morphTargetInfluences = m.morphTargetInfluences;
      d.renderOrder = 4;
      d.raycast = () => {};
      d.visible = false;
      d.userData.overlay = true;
      m.add(d);
      o.veil.push(d);
    }
  }
  function setFade(o, k) { // k: how much of the outside shows (1 … 0)
    o.shown = k;
    o.group.visible = k > 0;
    o.alt.group.visible = k < 1;
    o.veil.forEach(d => { d.visible = k > 0 && k < 1; });
    for (const m of o.meshes) for (const mat of [].concat(m.material)) mat.opacity = mat.userData.base.op * k;
  }
  // inside = true: the inside model becomes the one that is tapped, moved and named
  function showSide(o, inside, soft = false) {
    fade = null;
    const to = inside ? 0 : 1;
    if (soft && o.shown !== to) fade = { o, from: o.shown, to, t0: performance.now() };
    else setFade(o, to);
  }

  // Background, stars, light and zoom range belong to the open object.
  let stars = null;
  const lamp = new THREE.PointLight(0xffffff, 0, 0, 0);
  const homeNear = cam.near;
  function setStage(o) {
    const { space, lights = {}, zoom = {} } = o.cfg;
    scene.background = space ? new THREE.Color(space.color) : null;
    if (stars) scene.remove(stars);
    stars = space?.stars ? makeStars(space.stars) : null;
    if (stars) scene.add(stars);
    scene.environmentIntensity = lights.environment ?? 1;
    sun.intensity = lights.sun ?? 1.4;
    lamp.removeFromParent();
    if (lights.lamp) { nodesOf(o.root, lights.lamp.node, '')[0].parent.add(lamp); lamp.intensity = lights.lamp.intensity; }
    cam.near = zoom.near ?? homeNear;
    cam.updateProjectionMatrix();
    ctr.minDistance = o.maxDim * (zoom.min ?? 0.2);
    ctr.maxDistance = o.maxDim * (zoom.max ?? 3);
  }

  // Boxes of a unit / sub-piece: taken at rest, or now for an object whose parts travel (orbits).
  const live = (meshes, stored) => (cur.orbits.length && meshes.length ? meshes.reduce((b, m) => b.expandByObject(m, true), new THREE.Box3()) : stored);

  let follow = null; // orbits: the camera travels along with the body tapped last
  function turnOrbits(dt) {
    const isOn = n => sel && sel.objs.some(m => m === n || isBelow(m, n));
    const stop = cur.orbits.some(o => !o.keep && isOn(o.n)); // a travelling body is selected: all stand still
    for (const o of cur.orbits) {
      const on = isOn(o.n);
      if (o.faceNode && on) {
        if (cur.player.busy(sel.unit)) continue;
        const f = o.faceNode;
        if (!f.geometry.boundingSphere) f.geometry.computeBoundingSphere();
        const c = o.n.getWorldPosition(new THREE.Vector3()), y = new THREE.Vector3(0, 1, 0).transformDirection(o.n.matrixWorld);
        const a = f.localToWorld(f.geometry.boundingSphere.center.clone()).sub(c).projectOnPlane(y), b = cam.position.clone().sub(c).projectOnPlane(y);
        o.a += Math.atan2(a.clone().cross(b).dot(y), a.dot(b)) * (1 - Math.exp(-dt * 1.6));
      } else {
        const want = !o.keep && (o.free ? on : stop) ? 0 : o.boost && on && sel.kid ? o.boost : 1;
        o.rate = want === 0 ? 0 : o.rate + THREE.MathUtils.clamp(want - o.rate, -dt * 1.5, dt * Math.max(0.8, want / 2)); // stops at once, starts softly
        o.a += dt * o.rate * 2 * Math.PI / o.period;
      }
      o.n.quaternion.copy(o.q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.a));
      for (const { s, q } of o.steady) s.quaternion.copy(q).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -o.a));
    }
    cur.root.updateMatrixWorld(true);
    if (follow) {
      const p = follow.node.getWorldPosition(new THREE.Vector3()), d = p.clone().sub(follow.p);
      for (const v of [cam.position, ctr.target, camAnim?.ft, camAnim?.t]) v?.add(d);
      follow.p = p;
    }
  }

  // --- "fly" (config, #13): the Sun flies through the Milky Way ------------------------------------------------
  // On: the orbit plane turns so the way the Sun flies is `angle` degrees off it (≈60° in the real sky), the Sun
  // then flies steadily along `toward` (`pace` units/s) and every `trails` node leaves a thin soft trail in its
  // own colour – a helix – that fades after `turns` rounds (`period` = its orbit's seconds; at most `maxLife` s,
  // `points` points). Orbits run `speed` × faster. The camera keeps the Sun in view: everything is drawn in the
  // Sun's frame, so the trails and a faint field of `dust` stars drift backwards past it. Taps work as always.
  const FLY_S = GLIDE_MS / 1000, FLY_RAMP_S = 1.6, FLY_OUT_S = 0.7;
  const ease = x => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const TRAIL_VS = `uniform vec2 res; uniform float width;
attribute vec3 prev; attribute vec3 next; attribute float side; attribute float fade;
varying float vF; varying float vS;
void main() {
  mat4 m = projectionMatrix * modelViewMatrix;
  vec4 c = m * vec4(position, 1.0), p = m * vec4(prev, 1.0), n = m * vec4(next, 1.0);
  vec2 d = (n.xy / n.w - p.xy / p.w) * res;
  float l = length(d);
  d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
  c.xy += vec2(-d.y, d.x) * side * width / res * c.w;
  vF = fade; vS = side;
  gl_Position = c;
}`;
  const TRAIL_FS = `uniform vec3 color; uniform float opacity; varying float vF; varying float vS;
void main() {
  float e = 1.0 - smoothstep(0.3, 1.0, abs(vS));
  gl_FragColor = linearToOutputTexel(vec4(color * vF * e * opacity, 1.0));
}`;
  let fl = null; // the open object's fly state, built on the first switch-on
  function flyBuild(o) {
    const f = o.cfg.fly, Y = new THREE.Vector3(0, 1, 0);
    o.holder.quaternion.identity(); o.holder.position.set(0, 0, 0); o.holder.updateMatrixWorld(true);
    const pivot = nodesOf(o.root, f.pivot || '^sun$', '')[0].getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(...(f.toward || [1, 0, 0])).normalize();
    const R = new THREE.Quaternion().setFromAxisAngle(Y.clone().cross(dir).normalize(), THREE.MathUtils.degToRad(90 - (f.angle ?? 60)));
    const group = new THREE.Group(), res = new THREE.Vector2();
    const trails = (f.trails || []).map(t => {
      const node = nodesOf(o.root, t.node, '')[0];
      const life = Math.min(t.life ?? (f.turns ?? 1.6) * t.period / (f.speed ?? 1), f.maxLife ?? 100);
      const N = f.points ?? 200, geo = new THREE.BufferGeometry();
      for (const [k, n] of [['position', 3], ['prev', 3], ['next', 3], ['side', 1], ['fade', 1]]) {
        const a = new THREE.BufferAttribute(new Float32Array(N * 2 * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(k, a);
      }
      const side = geo.attributes.side.array;
      for (let i = 0; i < N; i++) { side[2 * i] = -1; side[2 * i + 1] = 1; }
      const idx = [];
      for (let i = 0; i < N - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      const mat = new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(t.color) }, opacity: { value: 1 }, width: { value: 1 }, res: { value: res } },
        vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      group.add(mesh);
      return { node, life, step: life / (N - 2), N, g: new Float32Array(N * 3), at: new Float64Array(N), n: 0, mesh, width: t.width ?? f.width ?? 1.2 };
    });
    // faint stars nearby: a box round the Sun, wrapped, so they keep drifting past
    const nd = f.dust ?? 500, B = o.radius * (f.dustBox ?? 6), seeds = new Float32Array(nd * 3), col = new Float32Array(nd * 3);
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < nd; i++) {
      for (let j = 0; j < 3; j++) seeds[i * 3 + j] = (rnd() - 0.5) * B;
      const b = 0.25 + 0.55 * rnd() ** 3;
      col.set([b, b, b * (1 + 0.15 * rnd())], i * 3);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nd * 3), 3).setUsage(THREE.DynamicDrawUsage));
    dg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    dust.frustumCulled = false;
    dust.raycast = () => {};
    scene.add(group, dust);
    return { o, f, on: false, k: 0, ramp: 0, out: 0, t: 0, D: new THREE.Vector3(), V: dir.multiplyScalar(f.pace ?? 0.3), pivot, R, group, trails, dust, seeds, B, res };
  }
  function flyReset() {
    if (!fl) return;
    fl.o.holder.quaternion.identity(); fl.o.holder.position.set(0, 0, 0); fl.o.holder.updateMatrixWorld(true);
    scene.remove(fl.group, fl.dust);
    for (const t of fl.trails) { t.mesh.geometry.dispose(); t.mesh.material.dispose(); }
    fl.dust.geometry.dispose(); fl.dust.material.dispose();
    fl = null;
  }
  // before the orbits turn: the plane's tilt and the Sun's pace; returns how much faster the orbits run
  function flyPre(dt) {
    if (!fl) return 1;
    fl.k = THREE.MathUtils.clamp(fl.k + (fl.on ? dt : -dt) / FLY_S, 0, 1);
    const e = ease(fl.k), h = fl.o.holder;
    h.quaternion.identity().slerp(fl.R, e);
    h.position.copy(fl.pivot).sub(fl.pivot.clone().applyQuaternion(h.quaternion));
    h.updateMatrixWorld(true);
    fl.ramp = fl.on && fl.k >= 1 ? Math.min(1, fl.ramp + dt / FLY_RAMP_S) : 0;
    if (fl.ramp < 1) fl.full = null; else fl.full ??= fl.t; // tests: since when the Sun flies at full pace
    fl.D.addScaledVector(fl.V, dt * THREE.MathUtils.smoothstep(fl.ramp, 0, 1));
    return 1 + ((fl.f.speed ?? 1) - 1) * e;
  }
  function trailPush(tr, p, now) {
    if (tr.n >= tr.N) { tr.g.copyWithin(0, 3); tr.at.copyWithin(0, 1); tr.n--; }
    tr.g.set([p.x, p.y, p.z], tr.n * 3); tr.at[tr.n] = now; tr.n++;
  }
  // after the orbits turned: trails (in the Sun's frame) and the drifting stars
  function flyPost(dt) {
    if (!fl) return;
    fl.t += dt;
    const now = fl.t, e = ease(fl.k), v = new THREE.Vector3();
    fl.out = fl.on ? 1 : Math.max(0, fl.out - dt / FLY_OUT_S);
    renderer.getDrawingBufferSize(fl.res);
    for (const tr of fl.trails) {
      if (fl.on && fl.ramp > 0) {
        let drop = 0;
        while (drop < tr.n - 1 && now - tr.at[drop] > tr.life) drop++;
        if (drop) { tr.g.copyWithin(0, drop * 3, tr.n * 3); tr.at.copyWithin(0, drop, tr.n); tr.n -= drop; }
        const p = tr.node.getWorldPosition(v).add(fl.D); // where it is in the galaxy
        if (tr.n < 2 || now - tr.at[tr.n - 2] >= tr.step) trailPush(tr, p, now); // the head stays behind as a point
        else { tr.g.set([p.x, p.y, p.z], (tr.n - 1) * 3); tr.at[tr.n - 1] = now; } // the head follows the body
        if (tr.n < 2) trailPush(tr, p, now);
      } else if (!fl.on && fl.out === 0) tr.n = 0;
      const a = tr.mesh.geometry.attributes, n = tr.n, g = tr.g;
      for (let i = 0; i < n; i++) {
        const ip = Math.max(0, i - 1) * 3, inx = Math.min(n - 1, i + 1) * 3, f = Math.max(0, 1 - (now - tr.at[i]) / tr.life) ** 1.4;
        for (let s = 0; s < 2; s++) {
          const j = (2 * i + s) * 3;
          a.position.array[j] = g[i * 3]; a.position.array[j + 1] = g[i * 3 + 1]; a.position.array[j + 2] = g[i * 3 + 2];
          a.prev.array[j] = g[ip]; a.prev.array[j + 1] = g[ip + 1]; a.prev.array[j + 2] = g[ip + 2];
          a.next.array[j] = g[inx]; a.next.array[j + 1] = g[inx + 1]; a.next.array[j + 2] = g[inx + 2];
          a.fade.array[2 * i + s] = f;
        }
      }
      for (const k of ['position', 'prev', 'next', 'fade']) { a[k].clearUpdateRanges(); a[k].addUpdateRange(0, n * 2 * a[k].itemSize); a[k].needsUpdate = true; }
      tr.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
      const u = tr.mesh.material.uniforms;
      u.opacity.value = fl.out;
      u.width.value = tr.width * renderer.getPixelRatio();
    }
    fl.group.position.copy(fl.D).negate();
    fl.dust.material.opacity = e * (fl.f.dustOpacity ?? 0.9);
    fl.dust.visible = e > 0;
    if (e > 0) {
      const pos = fl.dust.geometry.attributes.position, B = fl.B, c = fl.pivot, s = fl.seeds;
      for (let i = 0; i < s.length; i += 3) for (let j = 0; j < 3; j++) {
        const q = s[i + j] - fl.D.getComponent(j);
        pos.array[i + j] = c.getComponent(j) + (((q + B / 2) % B) + B) % B - B / 2;
      }
      pos.needsUpdate = true;
    }
  }
  function flyView() {
    const h = homeView(cur), v = fl.f.view || {};
    const t = fl.pivot.clone().addScaledVector(fl.V.clone().normalize(), -(v.lead ?? 0) * cur.radius);
    const dir = new THREE.Vector3(...(v.dir || [-0.4, 0.35, 1])).normalize();
    return { t, p: t.clone().addScaledVector(dir, h.p.distanceTo(h.t) * (v.distance ?? 1)) };
  }

  function homeView(o, dir) {
    const v = dir ? { ...o.C.view, dir } : o.C.view;
    const t = new THREE.Vector3(0, o.size.y * v.targetY, 0);
    const vf = THREE.MathUtils.degToRad(cam.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * cam.aspect);
    const dist = o.radius / Math.sin(Math.min(vf, hf) / 2) * v.distance;
    return { t, p: t.clone().addScaledVector(new THREE.Vector3(...v.dir).normalize(), dist) };
  }

  // Glide: the target moves straight, the camera turns around it (spherical), so it never cuts through the object.
  function fly(view) {
    const from = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctr.target));
    const to = new THREE.Spherical().setFromVector3(view.p.clone().sub(view.t));
    let dt = to.theta - from.theta;
    dt -= Math.round(dt / (2 * Math.PI)) * 2 * Math.PI; // the short way round
    camAnim = { t0: performance.now(), ft: ctr.target.clone(), t: view.t.clone(), from, dt, to };
  }

  const fovs = () => {
    const vf = THREE.MathUtils.degToRad(cam.fov);
    return Math.min(vf, 2 * Math.atan(Math.tan(vf / 2) * cam.aspect));
  };
  // Where a box is on screen now: centre (NDC, −1…1) and size (fraction of the screen, larger side).
  function onScreen(box) {
    const c = box.getCenter(new THREE.Vector3()).project(cam);
    const r = new THREE.Box2(), v = new THREE.Vector3();
    let behind = false;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      if (v.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3())) <= 0) behind = true;
      v.project(cam);
      r.expandByPoint(new THREE.Vector2(v.x, v.y));
    }
    const size = behind ? 1 : Math.max(r.max.x - r.min.x, r.max.y - r.min.y) / 2;
    return { x: c.x, y: c.y, size };
  }
  const framed = (box, min = FRAMED_MIN) => { const s = onScreen(box); return Math.abs(s.x) <= 0.5 && Math.abs(s.y) <= 0.5 && s.size >= min; };

  // Is the way from the camera (dist along d from c) to a body of radius r free of the other units?
  function clear(c, d, dist, r) {
    const p = c.clone().addScaledVector(d, dist), v = new THREE.Vector3();
    for (const m of cur.meshes) {
      if (!m.userData.info) continue;
      const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      const q = g.boundingSphere.clone().applyMatrix4(m.matrixWorld), k = v.copy(q.center).sub(p).dot(d) / -dist; // 0 at the camera, 1 at c
      if (q.center.distanceTo(c) < r * 0.7 || k <= -q.radius / dist || k >= 1) continue;
      if (v.copy(p).addScaledVector(d, -dist * k).distanceTo(q.center) < q.radius + r * 0.62 * Math.max(0, k)) return false;
    }
    return true;
  }

  // A good view of `box`: preset {dir, distance} from config, else the current direction – coming round to the
  // part's own side when it is on the far side of the object. distance × the distance that frames the part.
  // {toward: node, angle, up}: seen from the side of that node (a sun: the lit side), `angle` degrees off it.
  function viewOf(box, preset, keepDir = false, minR = 0.07) {
    minR *= cur.cfg.zoom?.context ?? 1;
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, cur.maxDim * minR); // small parts: keep some context
    let dist = r / Math.tan(FILL * fovs() / 2) * (preset?.distance ?? 1);
    dist = THREE.MathUtils.clamp(dist, ctr.minDistance * 1.02, ctr.maxDistance * 0.98);
    let dir;
    if (preset?.dir) dir = new THREE.Vector3(...preset.dir).normalize();
    else if (preset?.toward) {
      const to = nodesOf(cur.root, preset.toward, '')[0].getWorldPosition(new THREE.Vector3()).sub(c).setY(0).normalize();
      const now = cam.position.clone().sub(c).setY(0).normalize(), Y = new THREE.Vector3(0, 1, 0);
      // the side nearer to where the camera is now; another angle when something stands in between
      const s = to.clone().applyAxisAngle(Y, 0.5).dot(now) > to.clone().applyAxisAngle(Y, -0.5).dot(now) ? 1 : -1, g = preset.angle ?? 45;
      const all = [g, -g, g + 25, -g - 25, g - 25, 25 - g].map(k => to.clone().applyAxisAngle(Y, s * THREE.MathUtils.degToRad(k)).setY(preset.up ?? 0.25).normalize());
      dir = all.find(d => clear(c, d, dist, r)) || all[0];
    } else {
      dir = cam.position.clone().sub(ctr.target).normalize();
      const out = c.clone().sub(cur.center).setY(0), flat = dir.clone().setY(0);
      if (!keepDir && out.length() > cur.maxDim * 0.12 && flat.length() > 1e-3 && out.normalize().dot(flat.normalize()) < -0.15) {
        const h = Math.hypot(dir.x, dir.z); // far side: come round to the part's side, same height
        dir.set(out.x * h, dir.y, out.z * h).normalize();
      }
    }
    return { t: c, p: c.clone().addScaledVector(dir, dist) };
  }

  // Camera after a tap. item = part or sub-piece; box = its rest-pose box; kid = second tap on a sub-piece.
  function frameItem(item, box, kid) {
    if (!box || box.isEmpty()) return;
    if (kid) {
      if (onScreen(box).size >= KID_MIN) return; // only come closer when the sub-piece is too small on screen
      const v = viewOf(box, item.view, true, 0.03); // a sub-piece may come closer than a part
      if (v.p.distanceTo(v.t) < cam.position.distanceTo(ctr.target)) fly(v);
      return;
    }
    if (!item.view && framed(box)) return; // already well framed: the camera stays
    const v = viewOf(box, item.view);
    if (item.view && framed(box, item.view.min) && cam.position.clone().sub(ctr.target).normalize()
      .dot(v.p.clone().sub(v.t).normalize()) > 0.9) return; // already looking from the preset side
    fly(v);
  }
  const boxOfObjs = objs => objs.reduce((b, m) => b.expandByObject(m), new THREE.Box3());

  // Selection: every tapped part or sub-piece flashes amber briefly (glowLevel), together with its movement,
  // then looks normal again while it stays selected. "flash": false (config) – no amber on that object.
  // Movements run on their own (player) and end by themselves.
  function select(s) {
    sel = s;
    if (s) { s.t0 = performance.now(); s.glow = cur.cfg.flash !== false; }
  }

  // "xray": {"layers": [{"ghost": [part ids], "hide": [part ids]}, …]} – the eye button steps through these layers
  // (the first is the plain view): every part is solid, see-through (taps pass through it) or hidden.
  let layer = 0;
  function setLayer(o, k) {
    const L = o.cfg.xray.layers[k] || {}, ghost = new Set(L.ghost || []), hide = new Set(L.hide || []);
    for (const m of o.meshes) {
      const id = m.userData.info?.part.id;
      if (!id) continue;
      m.userData.solid ??= m.material;
      m.userData.see ??= Array.isArray(m.material) ? m.material.map(ghostMaterial) : ghostMaterial();
      m.userData.ghost = ghost.has(id);
      m.visible = !hide.has(id);
      for (const g of [].concat(m.userData.see)) { g.opacity = g.userData.base.op = L.opacity ?? GHOST_OPACITY; } // "opacity": a fainter shell
      const next = m.userData.ghost ? m.userData.see : m.userData.solid;
      if (m.material !== next) { emit(m, 0, null); m.material = next; o.lit.add(m); }
    }
  }

  function setGhost(o, on) {
    if (o.cfg.xray?.layers) return setLayer(o, layer);
    for (const m of o.meshes) {
      if (!m.userData.ghost || o.alt) continue;
      m.userData.solid ??= m.material;
      m.userData.see ??= Array.isArray(m.material) ? m.material.map(ghostMaterial) : ghostMaterial();
      const next = on ? m.userData.see : m.userData.solid;
      if (m.material !== next) { emit(m, 0, null); m.material = next; o.lit.add(m); }
    }
  }

  // What a ray hit means: region parts first, then the mesh's own part.
  function hitInfo(h) {
    const local = cur.root.worldToLocal(h.point.clone());
    const p = cur.C.parts.find(p => inRegions(p.regions, local));
    if (p) return { part: p, unit: p.id, local };
    const i = h.object.userData.info;
    return i ? { ...i, local, ghost: h.object.userData.ghost } : null;
  }

  function hitAt(x, y) {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), cam);
    const list = ray.intersectObjects(cur.meshes, false).filter(h => h.object.visible).map(hitInfo).filter(Boolean);
    // with x-ray on, look through the ghosted shell to the parts inside
    return (xray && list.find(i => !i.ghost)) || list[0] || null;
  }

  // "tapPad" (config): a finger is bigger than a small far body – a tap that hits nothing takes the unit whose
  // edge is nearest on screen, if it is within that many pixels (a still object: what lies around the finger).
  function hitNear(x, y) {
    const hit = hitAt(x, y), pad = cur.cfg.tapPad;
    if (hit || !pad) return hit;
    if (!cur.orbits.length) { // thin parts (ribs): look around the finger
      for (const d of [pad / 2, pad]) for (let i = 0; i < 6; i++) {
        const h = hitAt(x + d * Math.cos(i * Math.PI / 3), y + d * Math.sin(i * Math.PI / 3));
        if (h) return h;
      }
      return null;
    }
    const r = renderer.domElement.getBoundingClientRect(), f = r.height / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    let best = null, least = pad;
    for (const [unit, meshes] of cur.units) {
      const s = new THREE.Sphere().copy(meshes[0].geometry.boundingSphere || (meshes[0].geometry.computeBoundingSphere(), meshes[0].geometry.boundingSphere)).applyMatrix4(meshes[0].matrixWorld);
      const depth = s.center.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()));
      if (depth <= 0) continue;
      const p = s.center.clone().project(cam);
      const d = Math.hypot(r.left + (p.x + 1) / 2 * r.width - x, r.top + (1 - p.y) / 2 * r.height - y) - s.radius / depth * f;
      if (d < least) { least = d; best = { part: meshes[0].userData.info.part, unit, kid: null, local: cur.root.worldToLocal(s.center.clone()) }; }
    }
    return best;
  }

  let lastTap = null, flashHold = null; // for tests
  let tapHook = null, hintSt = null, burstSt = null, lastHint = null; // game (#12): tap hook, soft hint blink, celebration burst
  const unitsOf = id => [...cur.units.keys()].filter(k => k === id || k.startsWith(id + ':'));
  const partOf = id => cur.C.parts.find(p => p.id === id);
  // Celebration: warm motes burst out around what the camera looks at, drift up and fade (no confetti).
  const BURST_N = 110, BURST_S = 2.6;
  let motes = null;
  function moteSprite() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.85)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  function startBurst() {
    if (!motes) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BURST_N * 3), 3));
      const col = new Float32Array(BURST_N * 3), tones = [0xFFC94D, 0xFFB400, 0xFFD98A, 0xF59B42, 0xE8892B];
      for (let i = 0; i < BURST_N; i++) new THREE.Color(tones[i % tones.length]).toArray(col, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      motes = new THREE.Points(geo, new THREE.PointsMaterial({ map: moteSprite(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true, toneMapped: false }));
      motes.frustumCulled = false;
      motes.renderOrder = 20;
    }
    const d = cam.position.distanceTo(ctr.target), R = d * 0.32, c = ctr.target.clone();
    const seeds = [];
    for (let i = 0; i < BURST_N; i++) {
      const dir = new THREE.Vector3().randomDirection();
      seeds.push({ p: c.clone().addScaledVector(dir, R * (0.15 + 0.25 * Math.random())), v: dir.multiplyScalar(R * (0.5 + 0.7 * Math.random())), w: Math.random() * 6.28, delay: Math.random() * 0.35 });
    }
    motes.material.size = d * 0.04;
    scene.add(motes);
    burstSt = { t0: clock.t, seeds, R }; // movement clock: tests can slow it down for pictures
  }
  function stepBurst(now) {
    if (!burstSt) return;
    const t = (clock.t - burstSt.t0) / 1000, pos = motes.geometry.attributes.position;
    if (t > BURST_S + 0.4) { scene.remove(motes); burstSt = null; return; }
    burstSt.seeds.forEach((s, i) => {
      const u = Math.max(0, t - s.delay), slow = 1 - Math.exp(-2.2 * u); // out fast, then floats up and sways
      pos.setXYZ(i, s.p.x + s.v.x * slow / 2.2 + Math.sin(s.w + u * 2.4) * burstSt.R * 0.04,
        s.p.y + s.v.y * slow / 2.2 + u * u * burstSt.R * 0.12, s.p.z + s.v.z * slow / 2.2);
    });
    pos.needsUpdate = true;
    motes.material.opacity = Math.min(1, t / 0.15) * (1 - THREE.MathUtils.smoothstep(t, BURST_S * 0.45, BURST_S));
  }
  function pick(x, y) {
    if (!cur) return;
    const hit = hitNear(x, y);
    lastTap = { x, y, unit: hit?.unit ?? null };
    if (tapHook) { // a game decides first: 'skip' = the tap does nothing here, 'first' = a fresh first tap
      const r = tapHook(hit ? { unit: hit.unit, part: hit.part } : null);
      if (r === 'skip' || !hit) return;
      if (r === 'first') select(null);
    }
    if (!hit) { select(null); onPick(null); return; } // empty space: deselect only, the view stays
    if (brush) { // paint mode: the tap paints (or resets) the part and says its name – no movement, camera or amber
      const kid = sel && sel.unit === hit.unit ? hit.part.kids.find(k => inRegions(k.regions, hit.local)) || hit.kid : null;
      const item = kid || hit.part;
      select({ unit: hit.unit, item, objs: [], kid: !!kid });
      sel.glow = false;
      onPick(item);
      if (cur.cfg.paint !== false && hit.part.paint !== false && item.paint !== false) paintItem(cur, hit.unit, kid, brush === 'reset' ? null : brush);
      return;
    }
    const objs = cur.data.get(hit.unit)?.glow || cur.units.get(hit.unit) || cur.markers.get(hit.part) || [];
    if (sel && sel.unit === hit.unit) {
      // second tap on the selected unit: its sub-piece, if the tap is on one (glow + name, no movement)
      const kid = hit.part.kids.find(k => inRegions(k.regions, hit.local)) || hit.kid;
      if (kid) {
        const kobjs = cur.markers.get(kid) || objs.filter(m => m.userData.info.kid === kid);
        select({ unit: hit.unit, item: kid, objs: kobjs, kid: true });
        onPick(kid);
        if (kid.sound) onSound(kid.sound); // a sub-piece with its own sound (the horn on a steering wheel)
        if (cur.cfg.glide !== false) frameItem(kid, live(kobjs, cur.data.get(hit.unit)?.kidBox.get(kid) || boxOfObjs(kobjs)), true);
        return;
      }
      // the unit itself again: name again; the movement restarts only once the last one has ended
      select({ unit: hit.unit, item: hit.part, objs });
      onPick(hit.part);
      act(hit);
      return;
    }
    select({ unit: hit.unit, item: hit.part, objs });
    onPick(hit.part);
    if (cur.cfg.glide !== false) { // "glide": false (config) – a tap never moves the camera; the child zooms by hand
      if (cur.orbits.length) follow = { node: objs[0], p: objs[0].getWorldPosition(new THREE.Vector3()) };
      frameItem(hit.part, live(objs, cur.data.get(hit.unit)?.box || boxOfObjs(objs)));
    }
    act(hit);
  }

  // The part's movement and its "sound" (config) start together – only when the last movement has ended,
  // so a fast second tap never stacks either of them.
  function act(hit) {
    if (cur.player.busy(hit.unit)) return;
    cur.player.play(hit.unit, clock.t);
    if (hit.part.sound) onSound(hit.part.sound);
  }

  let down = null;
  const el = renderer.domElement;
  ctr.addEventListener('start', () => { camAnim = null; }); // the child takes the camera: the glide stops
  el.addEventListener('pointerdown', e => { down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  el.addEventListener('pointerup', e => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < TAP_PX && performance.now() - down.t < TAP_MS) pick(e.clientX, e.clientY);
    down = null;
  });

  function frame(now) {
    if (cur) {
      const dt = clock.last != null ? (now - clock.last) * clock.speed : 0;
      clock.t += dt;
      clock.last = now;
      const step = Math.min(dt / 1000, 0.25), faster = flyPre(step);
      if (cur.orbits.length) turnOrbits(step * faster);
      flyPost(step);
    }
    if (camAnim) {
      const x = Math.min(1, (now - camAnim.t0) / GLIDE_MS);
      const k = x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2; // ease in-out
      const a = camAnim.from, b = camAnim.to;
      ctr.target.lerpVectors(camAnim.ft, camAnim.t, k);
      const s = new THREE.Spherical(a.radius + (b.radius - a.radius) * k, a.phi + (b.phi - a.phi) * k, a.theta + camAnim.dt * k);
      cam.position.setFromSpherical(s).add(ctr.target);
      if (x >= 1) camAnim = null;
    }
    if (cur) {
      if (fade) {
        const x = Math.min(1, (now - fade.t0) / FADE_MS);
        setFade(fade.o, fade.from + (fade.to - fade.from) * (0.5 - 0.5 * Math.cos(Math.PI * x)));
        if (x >= 1) fade = null;
      }
      if (main.alt) (cur === main ? main.alt : main).player.tick(clock.t); // the hidden side ends its movement
      const lights = cur.player.tick(clock.t);
      if (hintSt) { // game hint: the right part blinks softly twice (amber; white where the object has no amber)
        const t = (now - hintSt.t0) / 1000;
        if (t >= HINT_S) hintSt = null;
        else {
          const level = 0.75 * (0.5 - 0.5 * Math.cos(2 * Math.PI * t / (HINT_S / 2)));
          for (const m of hintSt.objs) if (!(lights.get(m)?.level > level)) lights.set(m, { level, color: hintSt.color, glow: true });
        }
      }
      cur.lights = lights;
      const k = sel?.glow ? glowLevel(flashHold ?? (now - sel.t0) / 1000) : 0;
      const glowing = new Set(k > 0 ? sel.objs : []); // after the flash: back to normal, still selected
      const on = new Set([...glowing, ...lights.keys()]);
      for (const m of cur.lit) if (!on.has(m)) emit(m, 0, null);
      for (const m of on) emit(m, glowing.has(m) ? k : 0, lights.get(m));
      cur.lit = on;
    }
    ctr.update();
    if (cur) { // the floor shadow fades out when the camera goes down to the floor and below it
      const h = (cam.position.y - cur.size.y * 0.02) / (cur.size.y * 0.25);
      cur.shadow.material.opacity = THREE.MathUtils.clamp(h, 0, 1);
      cur.shadow.visible = h > 0 && cur.cfg.shadow !== false;
    }
    stepBurst(now);
    if (stars) stars.position.copy(cam.position);
    for (const s of cur?.haloes || []) { // inside the glare there is no haze over everything
      const { opacity, r } = s.userData.halo;
      s.material.opacity = opacity * THREE.MathUtils.smoothstep(cam.position.distanceTo(s.getWorldPosition(new THREE.Vector3())) / r, 0.9, 2);
    }
    if (cur?.guides.length) { // "guides" (config): thin help lines, clear from far away, faint close up
      const h = homeView(cur), far = h.p.distanceTo(h.t);
      const k = THREE.MathUtils.clamp(THREE.MathUtils.mapLinear(cam.position.distanceTo(ctr.target), far * 0.35, far * 0.85, 0.16, 1), 0.16, 1);
      const away = fl ? 1 - ease(fl.k) : 1; // fly mode: the round paths fade away (the trails show the way)
      for (const m of cur.guides) { m.material.opacity = m.material.userData.base.op * k * away; m.visible = away > 0; }
    }
    renderer.render(scene, cam);
  }

  return {
    // Show object `id` (config already fetched; base = folder URL ending in "/").
    async open(id, base, cfg) {
      const o = await load(id, base, cfg);
      flyReset();
      if (main !== o) {
        if (main) scene.remove(main.holder);
        main = o;
        scene.add(o.holder);
      }
      cur = xray && o.alt ? o.alt : o;
      if (o.alt) showSide(o, xray);
      select(null);
      setGhost(o, xray);
      resize();
      const h = homeView(o);
      camAnim = null;
      cam.position.copy(h.p);
      ctr.target.copy(h.t);
      follow = null;
      setStage(o);
      ctr.update();
      renderer.setAnimationLoop(frame);
      return o;
    },
    close() {
      select(null);
      flyReset();
      if (cur) {
        cur.player.stopAll();
        if (main.alt) { (cur === main ? main.alt : main).player.stopAll(); showSide(main, cur !== main); }
        for (const m of cur.lit) emit(m, 0, null);
        cur.lit = new Set();
      }
      renderer.setAnimationLoop(null);
    },
    setXray(on) {
      // layered x-ray: `on` may be the layer number (0 = plain view)
      const k = typeof on === 'number' ? on : on ? 1 : 0;
      xray = k > 0;
      const was = layer, L = cur?.cfg.xray?.layers;
      if (L && k !== layer) { select(null); onPick(null); }
      layer = k;
      if (!cur) return;
      // a layer with "view" (body organs): the camera glides to frame what that layer shows; leaving it: back home
      if (L && k !== was) setTimeout(() => {
        if (!cur || layer !== k) return;
        if (L[k]?.view) {
          const only = L[k].view.frame, box = boxOfObjs(cur.meshes.filter(m => m.visible && !m.userData.ghost && m.userData.info && (!only || only.includes(m.userData.info.part.id))));
          if (!box.isEmpty()) { follow = null; fly(viewOf(box, L[k].view)); }
        } else if (L[was]?.view) { follow = null; fly(homeView(cur)); }
      }, 0);
      if (main.alt) { // swap outside ↔ inside: nothing stays selected, the camera stays
        const next = on ? main.alt : main;
        if (next === cur) return;
        select(null);
        onPick(null);
        for (const m of cur.lit) emit(m, 0, null);
        cur.lit = new Set();
        cur = next;
        showSide(main, on, true);
      } else setGhost(cur, xray);
    },
    layer() { return cur?.cfg.xray?.layers ? layer : null; }, // tests: the x-ray layer shown
    // "build a person" (#18): apply face choices {hair, eyes, nose, mouth, ears, color}; returns the choices now shown
    setFace(choice) {
      const f = main?.face;
      if (!f) return null;
      for (const ft of f.set(choice)) { // a new shape: its rest box (camera framing) is taken again
        const m = f.meshes[ft], key = m.userData.info?.unit, u = key && main.data.get(key);
        if (u) { u.box.makeEmpty().expandByObject(m); u.center.copy(u.box.getCenter(new THREE.Vector3())); }
        if (sel?.objs?.includes(m)) select(null);
      }
      return { ...f.state };
    },
    face() { return main?.face ? { ...main.face.state } : null; },
    // the camera glides to a close look at the head (face mode)
    faceView() {
      const h = main?.face?.holder.parent;
      if (!h || cur !== main) return;
      follow = null;
      fly(viewOf(new THREE.Box3().setFromObject(h), main.cfg.face.view || { dir: [0.3, 0.06, 1], distance: 1.2 }));
    },
    // paint mode: '#rrggbb' or 'reset' = the brush, null = back to exploring
    setBrush(c) { const was = !!brush; brush = c || null; if (was !== !!brush) select(null); }, // a new colour keeps the selection
    paintClear() { if (main) for (const o of [main, main.alt].filter(Boolean)) clearPaint(o); }, // the whole object, both sides
    painted() { return cur ? { ...cur.paint } : {}; },
    // paint shown on unit `key` (or "unit/kid"): colour of its first material, null = original
    paintOf(key) {
      const m = cur && paintMeshes(cur, key).find(x => key.includes('/') || !x.userData.info.kid || !((key + '/' + x.userData.info.kid.id) in cur.paint)); // a unit: a mesh not painted on its own
      const u = m && [].concat(m.userData.solid || m.material)[0].userData.paintU;
      return u && u.on.value > 0 ? '#' + u.color.value.getHexString() : null;
    },
    fitAll() {
      if (!cur) return;
      select(null);
      onPick(null);
      follow = null;
      fly(fl?.on ? flyView() : homeView(cur));
    },
    // fly mode (#13): on = the Sun flies and the planets draw helices; off = back to the normal view
    setFly(on) {
      if (!cur?.cfg.fly || !!fl?.on === !!on) return;
      if (!fl) fl = flyBuild(main);
      fl.on = !!on;
      if (on) { for (const t of fl.trails) t.n = 0; fl.ramp = 0; fl.out = 1; }
      follow = null;
      fly(on ? flyView() : homeView(cur));
    },
    // tests: fly state, and each trail's points as seen from the Sun (newest last)
    flying() { return fl ? { on: fl.on, k: +fl.k.toFixed(3), ramp: +fl.ramp.toFixed(3), out: +fl.out.toFixed(3), counts: fl.trails.map(t => t.n), dust: fl.dust.visible } : null; },
    trail(i) {
      const t = fl?.trails[i];
      if (!t) return null;
      const out = [];
      for (let j = 0; j < t.n; j++) out.push([t.g[j * 3] - fl.D.x - fl.pivot.x, t.g[j * 3 + 1] - fl.D.y - fl.pivot.y, t.g[j * 3 + 2] - fl.D.z - fl.pivot.z]);
      return { name: t.node.name, life: t.life, points: out, ages: [...t.at.slice(0, t.n)].map(a => fl.t - a), pace: fl.V.length(), t: fl.t, full: fl.full == null ? null : fl.t - fl.full, dir: fl.V.clone().normalize().toArray(), normal: new THREE.Vector3(0, 1, 0).applyQuaternion(fl.R).toArray() };
    },
    // Test helpers: movements still running; largest distance of a movable node from its rest pose;
    // what every mesh was classified as (name → part[/child] or null).
    moving() { return cur ? cur.player.count() : 0; },
    // orbits: angle turned so far (degrees) and speed (0 = standing still) of each turning node
    orbits() { return cur ? Object.fromEntries(cur.orbits.map(o => [o.n.name, { a: o.a * 180 / Math.PI, rate: o.rate }])) : {}; },
    fading() { return !!fade; },
    shown() { return main?.alt ? { outside: main.group.visible, inside: main.alt.group.visible, k: main.shown } : null; },
    gliding() { return !!camAnim; },
    // where the selected item is on screen: {x, y} centre (−1…1), size (fraction of the screen)
    framing() {
      if (!cur || !sel) return null;
      const u = cur.data.get(sel.unit);
      const box = live(sel.objs, sel.item === u?.part ? u.box : u?.kidBox.get(sel.item) || boxOfObjs(sel.objs));
      const s = onScreen(box);
      return { x: +s.x.toFixed(3), y: +s.y.toFixed(3), size: +s.size.toFixed(3), closest: cam.position.distanceTo(ctr.target) <= ctr.minDistance * 1.05 };
    },
    internals() { return { scene, cam, ctr, cur, main, clock, THREE }; }, // for tools (render sheets)
    // for pictures: unit `key` frozen `t` seconds into its movement (null: everything back at rest) · swap frozen half-way
    freeze(key, t = 0) { cur.player.stopAll(); clock.speed = key ? 0 : 1; if (key) { cur.player.play(key, clock.t); clock.t += t * 1000; } },
    flashAt(t = null) { flashHold = t; }, // tests: the amber flash held at t seconds (null = live)
    // --- game (#12) ---
    setTapHook(fn) { tapHook = fn || null; },
    // parts the child can tap in the current view: one grid of taps over the screen (16 × 11, the middle 90 %), and
    // a part counts when at least `min` of them hit it – on screen, big enough, nothing in front (with x-ray on: what
    // lies inside). "game": false (config) leaves a part out; sub-pieces never. ~176 rays, once per question.
    gameParts(min = 2) {
      if (!cur) return [];
      const r = el.getBoundingClientRect(), hits = new Map();
      for (let j = 0; j < 11; j++) for (let i = 0; i < 16; i++) {
        const h = hitAt(r.left + r.width * (0.05 + 0.9 * (i + 0.5) / 16), r.top + r.height * (0.05 + 0.9 * (j + 0.5) / 11));
        if (h && h.part.game !== false) hits.set(h.part.id, (hits.get(h.part.id) || 0) + 1);
      }
      // "game": {"minPx": n} (config, travelling bodies): a small body counts too when it is on screen, at least
      // n px across (radius), and a tap on its middle really takes it (nothing in front; the tapPad helps the finger)
      const minPx = cur.cfg.game?.minPx;
      if (minPx && cur.orbits.length) {
        const f = r.height / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), fwd = cam.getWorldDirection(new THREE.Vector3());
        for (const [unit, meshes] of cur.units) {
          const p = meshes[0].userData.info.part;
          if (p.game === false || (hits.get(p.id) || 0) >= min) continue;
          const g = meshes[0].geometry;
          if (!g.boundingSphere) g.computeBoundingSphere();
          const sp = g.boundingSphere.clone().applyMatrix4(meshes[0].matrixWorld), depth = sp.center.clone().sub(cam.position).dot(fwd);
          if (depth <= 0 || sp.radius / depth * f < minPx) continue;
          const q = sp.center.clone().project(cam);
          if (Math.abs(q.x) > 0.85 || Math.abs(q.y) > 0.85) continue;
          const h = hitNear(r.left + (q.x + 1) / 2 * r.width, r.top + (1 - q.y) / 2 * r.height);
          if (h && h.unit === unit) hits.set(p.id, min);
        }
      }
      return cur.C.parts.filter(p => (hits.get(p.id) || 0) >= min).map(p => p.id);
    },
    part(id) { return cur ? partOf(id) || null : null; },
    deselect() { select(null); },
    hint(id) {
      if (!cur) return;
      lastHint = id;
      hintSt = { t0: performance.now(), objs: unitsOf(id).flatMap(k => cur.units.get(k)), color: new THREE.Color(cur.cfg.flash === false ? 0xffffff : AMBER) };
    },
    hinting() { return !!hintSt; },
    lastHint() { return lastHint; }, // tests: the part that blinked last as a hint
    // show part `id` as if it had been tapped (amber flash + name), without its movement or sound
    reveal(id) {
      const p = cur && partOf(id), keys = p ? unitsOf(id) : [];
      if (!keys.length) return;
      select({ unit: keys[0], item: p, objs: keys.flatMap(k => cur.data.get(k)?.glow || cur.units.get(k)) });
      onPick(p);
    },
    // a joyful moment: these parts all do their movement at once (every piece of each), and the motes burst
    cheer(ids = []) {
      if (!cur) return;
      for (const id of ids) for (const k of unitsOf(id)) if (!cur.player.busy(k)) cur.player.play(k, clock.t);
      startBurst();
    },
    bursting() { return burstSt ? +motes.material.opacity.toFixed(2) : 0; },
    fadeAt(k) { fade = null; setFade(main, k); },
    camera() { return [...cam.position.toArray(), ...ctr.target.toArray()].map(v => +v.toFixed(6)); },
    // angle (degrees) of each node of unit `key` from its rest pose (0 = exactly at rest)
    angles(key) {
      const u = cur?.data.get(key);
      const ang = n => { const q = n.quaternion.clone().multiply(n.userData.rest.quat.clone().invert()); return 2 * Math.atan2(Math.hypot(q.x, q.y, q.z), Math.abs(q.w)) * 180 / Math.PI; };
      return u ? [...u.nodes, ...(u.rig?.nodes || [])].map(n => +ang(n).toFixed(4)) : null;
    },
    units() { return cur ? [...cur.units.keys()] : []; },
    // highlight state of the meshes of the selection: [mesh name, amber overlay visible, overlay opacity]
    glow() { return sel ? sel.objs.map(m => [m.name, !!m.userData.hl?.visible && m.userData.hl.material.color.getHex() === AMBER, +(m.userData.hl?.material.opacity || 0).toFixed(2)]) : []; },
    // look at the object from direction dir (from below too); dist × the home distance
    lookFrom(dir, dist = 1) { if (!cur) return; camAnim = null; const h = homeView(cur, dir); cam.position.copy(h.t).addScaledVector(h.p.clone().sub(h.t), dist); ctr.target.copy(h.t); ctr.update(); },
    speed(k) { clock.speed = k; },
    lastTap() { return lastTap; },
    at(x, y) { const h = cur && hitAt(x, y); return h ? h.unit + (h.kid ? '/' + h.kid.id : '') : null; },
    look(dir) { if (!cur) return; camAnim = null; const h = homeView(cur, dir); cam.position.copy(h.p); ctr.target.copy(h.t); ctr.update(); },
    selected() { return sel ? { unit: sel.unit, id: sel.item.id } : null; },
    lights() { return cur?.lights ? [...cur.lights].filter(([, l]) => l.level > 0).map(([m]) => m.name) : []; },
    restError() {
      if (!cur) return 0;
      return cur.player.restError(cur.allNodes);
    },
    parts() {
      return cur ? cur.meshes.map(m => [m.name, m.userData.info ? m.userData.info.part.id + (m.userData.info.kid ? '/' + m.userData.info.kid.id : '') + ' ' + m.userData.info.unit : null, !!m.userData.ghost]) : [];
    },
    // Test helper: a screen point where a tap hits part `id` (and its sub-piece `kid`), or null.
    // `id` may also be a unit key ("wheel:WheelFrontL") to aim at one piece only.
    // probe(null) = a point where a tap hits nothing (empty space).
    probe(id, kid) {
      if (!cur) return null;
      const r = el.getBoundingClientRect();
      if (id == null) {
        for (let j = 1; j < 10; j++) for (let i = 1; i < 14; i++) {
          const x = r.left + r.width * i / 14, y = r.top + r.height * j / 10;
          if (!hitNear(x, y)) return { x, y };
        }
        return null;
      }
      const objs = [...cur.units].filter(([k]) => k === id || k.startsWith(id + ':')).flatMap(([, v]) => v)
        .filter(m => !kid || m.userData.info.kid?.id === kid);
      const pts = [];
      const per = Math.max(4, Math.ceil(96 / Math.max(1, objs.length))); // ~96 tries in all: raycasts are slow
      for (const m of objs) {
        const n = m.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / per));
        const mid = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
        for (let i = Math.floor(step / 2); i < n; i += step) {
          const v = m.localToWorld(m.getVertexPosition(i, new THREE.Vector3()));
          pts.push(v.clone().lerp(mid, 0.5), v); // halfway to the middle first: vertices often sit on an edge
        }
      }
      const ok = h => h && (h.part.id === id || h.unit === id) && (!kid || h.kid?.id === kid);
      const scr = pts.map(p => p.clone().project(cam)).filter(s => Math.abs(s.x) <= 0.95 && Math.abs(s.y) <= 0.95)
        .map(s => [Math.round(r.left + (s.x + 1) / 2 * r.width), Math.round(r.top + (1 - s.y) / 2 * r.height)]);
      // not on an edge: the part must also be hit a few px around the point (3 px, or 1 px for thin parts)
      for (const d of [3, 1]) for (const [x, y] of scr) {
        const h = hitAt(x, y);
        if (ok(h) && [[d, 0], [-d, 0], [0, d], [0, -d]].every(([dx, dy]) => ok(hitAt(x + dx, y + dy)))) return { x, y, unit: h.unit };
      }
      return null;
    },
  };
}
