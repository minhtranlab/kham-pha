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
import { AMBER, glowLevel, createPlayer, rigFor, restOf, moves } from './actions.js';

const TAP_PX = 8;            // a tap = pointer moved less than this …
const TAP_MS = 500;          // … and was released within this time
const GLIDE_MS = 1200;       // calm camera glide, ease-in-out
const FILL = 0.5;            // a framed part spans about half of the shorter screen side
const FRAMED_MIN = 0.18;     // already well framed: centre in the middle 50 % of the screen and at least this big
const KID_MIN = 0.1;         // a sub-piece smaller than this on screen gets a closer look on the second tap
const GHOST_OPACITY = 0.1;   // x-ray shell: one light, even see-through material
const GLASS_OPACITY = 0.35;  // transmission is too heavy for iPad: plain see-through glass instead
const HL_OPACITY = 1.15;     // amber overlay (× glow level): shows on any material, glass and metal included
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
  let hl;
  if (o.isSkinnedMesh) { hl = new THREE.SkinnedMesh(o.geometry, mat); hl.bind(o.skeleton, o.bindMatrix); hl.bindMode = o.bindMode; }
  else hl = new THREE.Mesh(o.geometry, mat);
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
    hl.material.opacity = Math.min(0.9, (k > 0 ? k : g * 0.6) * HL_OPACITY);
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

// --- viewer ---------------------------------------------------------------
export function createViewer(wrap, { onPick = () => {}, onProgress = () => {} } = {}) {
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

  function build(root, cfg, base, clips = []) {
    const C = compile(cfg);
    const o = { cfg, C, root, clips, group: new THREE.Group(), meshes: [], units: new Map(), markers: new Map() };
    o.group.add(root);
    restPose(root, cfg, clips);
    let box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -box.min.y, -c.z); // centre on the floor
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    o.size = box.getSize(new THREE.Vector3());
    o.maxDim = Math.max(o.size.x, o.size.y, o.size.z);
    o.radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    o.shadow = softShadow(o.size.x * 1.5, o.size.z * 1.5);
    o.group.add(o.shadow);

    root.traverse(m => {
      if (!m.isMesh) return;
      const info = classify(m, C, root);
      if (info?.hide) { m.visible = false; return; }
      m.material = Array.isArray(m.material) ? m.material.map(prepMaterial) : prepMaterial(m.material);
      m.userData.info = info;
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
      const u = { part, meshes, box, center: box.getCenter(new THREE.Vector3()), nodes: moveNodes(meshes, part, root), kidBox: new Map() };
      for (const m of meshes) { // rest-pose box of each sub-piece (camera framing on the second tap)
        const kid = m.userData.info.kid;
        if (kid) { if (!u.kidBox.has(kid)) u.kidBox.set(kid, new THREE.Box3()); u.kidBox.get(kid).expandByObject(m); }
      }
      u.nodes.forEach(restOf);
      u.rig = rigFor(part.action, u, { root, center: o.center, find, clips: o.clips });
      o.data.set(key, u);
    }
    // "sub" movements of an action: extra units made of other nodes, keyed "<unit>~<i>", played with it
    for (const [key, u] of [...o.data]) {
      (u.part.action?.sub || []).forEach((sub, i) => {
        const re = new RegExp(sub.nodes);
        const nodes = [];
        root.traverse(n => { if (n.name && re.test(n.name) && !nodes.some(t => n.parent && isBelow(n, t))) nodes.push(n); });
        const meshes = [];
        nodes.forEach(n => n.traverse(m => { if (m.isMesh && !m.userData.overlay) meshes.push(m); }));
        if (!meshes.length) return;
        const box = new THREE.Box3();
        meshes.forEach(m => box.expandByObject(m));
        const su = { part: { ...u.part, action: sub }, meshes, box, center: box.getCenter(new THREE.Vector3()), nodes };
        nodes.forEach(restOf);
        su.rig = rigFor(sub, su, { root, center: o.center, find, clips: o.clips });
        o.data.set(key + '~' + i, su);
      });
    }
    o.player = createPlayer(o.data);
    o.allNodes = [...new Set([...o.data.values()].flatMap(u => [...u.nodes, ...(u.rig?.nodes || []), ...(u.rig?.tracks || []).map(t => t.node)]))];
    o.lit = new Set();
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

  function load(id, base, cfg) {
    if (!loaded.has(id)) {
      loaded.set(id, new Promise((resolve, reject) => loader.load(base + cfg.model,
        g => resolve(build(g.scene, cfg, base, g.animations)),
        e => { if (e.total) onProgress(e.loaded / e.total); },
        reject)));
      loaded.get(id).catch(() => loaded.delete(id));
    }
    return loaded.get(id);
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

  // A good view of `box`: preset {dir, distance} from config, else the current direction – coming round to the
  // part's own side when it is on the far side of the object. distance × the distance that frames the part.
  function viewOf(box, preset, keepDir = false, minR = 0.07) {
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, cur.maxDim * minR); // small parts: keep some context
    let dist = r / Math.tan(FILL * fovs() / 2) * (preset?.distance ?? 1);
    dist = THREE.MathUtils.clamp(dist, ctr.minDistance * 1.02, ctr.maxDistance * 0.98);
    let dir;
    if (preset?.dir) dir = new THREE.Vector3(...preset.dir).normalize();
    else {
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
    if (item.view && framed(box) && cam.position.clone().sub(ctr.target).normalize()
      .dot(new THREE.Vector3(...item.view.dir).normalize()) > 0.9) return; // already looking from the preset side
    fly(viewOf(box, item.view));
  }
  const boxOfObjs = objs => objs.reduce((b, m) => b.expandByObject(m), new THREE.Box3());

  // Selection: an item WITHOUT a movement glows amber; one with a movement needs no glow (the movement
  // shows it). Movements run on their own (player) and end by themselves.
  function select(s) {
    sel = s;
    if (s) { s.t0 = performance.now(); s.glow = !moves(s.item.action); }
  }

  function setGhost(o, on) {
    for (const m of o.meshes) {
      if (!m.userData.ghost) continue;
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

  let lastTap = null; // for tests
  function pick(x, y) {
    if (!cur) return;
    const hit = hitAt(x, y);
    lastTap = { x, y, unit: hit?.unit ?? null };
    if (!hit) { select(null); onPick(null); return; } // empty space: deselect only, the view stays
    const objs = cur.units.get(hit.unit) || cur.markers.get(hit.part) || [];
    if (sel && sel.unit === hit.unit) {
      // second tap on the selected unit: its sub-piece, if the tap is on one (glow + name, no movement)
      const kid = hit.part.kids.find(k => inRegions(k.regions, hit.local)) || hit.kid;
      if (kid) {
        const kobjs = cur.markers.get(kid) || objs.filter(m => m.userData.info.kid === kid);
        select({ unit: hit.unit, item: kid, objs: kobjs });
        onPick(kid);
        frameItem(kid, cur.data.get(hit.unit)?.kidBox.get(kid) || boxOfObjs(kobjs), true);
        return;
      }
      // the unit itself again: name again; the movement restarts only once the last one has ended
      select({ unit: hit.unit, item: hit.part, objs });
      onPick(hit.part);
      if (!cur.player.busy(hit.unit)) cur.player.play(hit.unit, clock.t);
      return;
    }
    select({ unit: hit.unit, item: hit.part, objs });
    onPick(hit.part);
    frameItem(hit.part, cur.data.get(hit.unit)?.box || boxOfObjs(objs));
    if (!cur.player.busy(hit.unit)) cur.player.play(hit.unit, clock.t);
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
      if (clock.last != null) clock.t += (now - clock.last) * clock.speed;
      clock.last = now;
      const lights = cur.player.tick(clock.t);
      cur.lights = lights;
      const k = sel?.glow ? glowLevel((now - sel.t0) / 1000) : 0;
      const glowing = new Set(sel?.glow ? sel.objs : []);
      const on = new Set([...glowing, ...lights.keys()]);
      for (const m of cur.lit) if (!on.has(m)) emit(m, 0, null);
      for (const m of on) emit(m, glowing.has(m) ? k : 0, lights.get(m));
      cur.lit = on;
    }
    ctr.update();
    if (cur) { // the floor shadow fades out when the camera goes down to the floor and below it
      const h = (cam.position.y - cur.size.y * 0.02) / (cur.size.y * 0.25);
      cur.shadow.material.opacity = THREE.MathUtils.clamp(h, 0, 1);
      cur.shadow.visible = h > 0;
    }
    renderer.render(scene, cam);
  }

  return {
    // Show object `id` (config already fetched; base = folder URL ending in "/").
    async open(id, base, cfg) {
      const o = await load(id, base, cfg);
      if (cur !== o) {
        if (cur) scene.remove(cur.group);
        cur = o;
        scene.add(o.group);
      }
      select(null);
      setGhost(o, xray);
      resize();
      const h = homeView(o);
      camAnim = null;
      cam.position.copy(h.p);
      ctr.target.copy(h.t);
      ctr.minDistance = o.maxDim * 0.2;
      ctr.maxDistance = o.maxDim * 3;
      ctr.update();
      renderer.setAnimationLoop(frame);
      return o;
    },
    close() {
      select(null);
      if (cur) {
        cur.player.stopAll();
        for (const m of cur.lit) emit(m, 0, null);
        cur.lit = new Set();
      }
      renderer.setAnimationLoop(null);
    },
    setXray(on) {
      xray = on;
      if (cur) setGhost(cur, on);
    },
    fitAll() {
      if (!cur) return;
      select(null);
      onPick(null);
      fly(homeView(cur));
    },
    // Test helpers: movements still running; largest distance of a movable node from its rest pose;
    // what every mesh was classified as (name → part[/child] or null).
    moving() { return cur ? cur.player.count() : 0; },
    gliding() { return !!camAnim; },
    // where the selected item is on screen: {x, y} centre (−1…1), size (fraction of the screen)
    framing() {
      if (!cur || !sel) return null;
      const u = cur.data.get(sel.unit);
      const box = sel.item === u?.part ? u.box : u?.kidBox.get(sel.item) || boxOfObjs(sel.objs);
      const s = onScreen(box);
      return { x: +s.x.toFixed(3), y: +s.y.toFixed(3), size: +s.size.toFixed(3), closest: cam.position.distanceTo(ctr.target) <= ctr.minDistance * 1.05 };
    },
    internals() { return { scene, cam, ctr, cur, THREE }; }, // for tools (render sheets)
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
          if (!hitAt(x, y)) return { x, y };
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
        .map(s => [r.left + (s.x + 1) / 2 * r.width, r.top + (1 - s.y) / 2 * r.height]);
      // not on an edge: the part must also be hit a few px around the point (3 px, or 1 px for thin parts)
      for (const d of [3, 1]) for (const [x, y] of scr) {
        const h = hitAt(x, y);
        if (ok(h) && [[d, 0], [-d, 0], [0, d], [0, -d]].every(([dx, dy]) => ok(hitAt(x + dx, y + dy)))) return { x, y, unit: h.unit };
      }
      return null;
    },
  };
}
