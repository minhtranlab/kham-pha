// js/viewer.js – shared 3D core: load a model, pick parts (first + second tap), x-ray, camera.
// Nothing here knows about a particular object: names, rules and actions all come from
// objects/<id>/config.json (see README.md for the schema).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { AMBER, startAction } from './actions.js';

const TAP_PX = 8;            // a tap = pointer moved less than this …
const TAP_MS = 500;          // … and was released within this time
const FLY_MS = 750;
const GHOST_OPACITY = 0.12;  // x-ray shell
const GLASS_OPACITY = 0.35;  // transmission is too heavy for iPad: plain see-through glass instead
const DEFAULT_VIEW = { dir: [1, 0.42, 1.15], distance: 0.8, targetY: 0.42 };

const regexes = list => (list || []).map(s => new RegExp(s));

// --- config → rules -------------------------------------------------------
function compile(cfg) {
  const prep = p => ({
    ...p,
    re: regexes(p.match),
    unitRe: p.unit ? new RegExp(p.unit) : null,
    kids: (p.children || []).map(prep),
  });
  return {
    parts: (cfg.parts || []).map(prep),
    hide: regexes(cfg.hide),
    ignore: regexes(cfg.ignore),
    ghost: new Set(cfg.xray?.ghost || []),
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
      const kid = named(mesh, root, nm => part.kids.find(k => k.re.some(r => r.test(nm))));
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

function glow(objs, k) {
  for (const o of objs) {
    for (const m of [].concat(o.material)) {
      if (o.userData.marker) { o.visible = k > 0; m.opacity = k * 0.6; continue; }
      if (!m.emissive) continue;
      if (k <= 0) { m.emissive.copy(m.userData.base.em); m.emissiveIntensity = m.userData.base.ei; }
      else { m.emissive.setHex(AMBER); m.emissiveIntensity = k; }
    }
  }
}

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
  ctr.maxPolarAngle = Math.PI * 0.495;

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = new Map(); // id → Promise<object state>
  const ray = new THREE.Raycaster();
  let cur = null, sel = null, camAnim = null, xray = false;

  function resize() {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(wrap);

  function build(root, cfg) {
    const C = compile(cfg);
    const o = { cfg, C, root, group: new THREE.Group(), meshes: [], units: new Map(), markers: new Map() };
    o.group.add(root);
    let box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -box.min.y, -c.z); // centre on the floor
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    o.size = box.getSize(new THREE.Vector3());
    o.maxDim = Math.max(o.size.x, o.size.y, o.size.z);
    o.radius = box.getBoundingSphere(new THREE.Sphere()).radius;
    o.group.add(softShadow(o.size.x * 1.5, o.size.z * 1.5));

    root.traverse(m => {
      if (!m.isMesh) return;
      const info = classify(m, C, root);
      if (info?.hide) { m.visible = false; return; }
      m.material = Array.isArray(m.material) ? m.material.map(prepMaterial) : prepMaterial(m.material);
      m.userData.info = info;
      o.meshes.push(m);
      if (info) {
        if (!o.units.has(info.unit)) o.units.set(info.unit, []);
        o.units.get(info.unit).push(m);
      }
    });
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
        g => resolve(build(g.scene, cfg)),
        e => { if (e.total) onProgress(e.loaded / e.total); },
        reject)));
      loaded.get(id).catch(() => loaded.delete(id));
    }
    return loaded.get(id);
  }

  function homeView(o) {
    const v = o.C.view;
    const t = new THREE.Vector3(0, o.size.y * v.targetY, 0);
    const vf = THREE.MathUtils.degToRad(cam.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * cam.aspect);
    const dist = o.radius / Math.sin(Math.min(vf, hf) / 2) * v.distance;
    return { t, p: t.clone().addScaledVector(new THREE.Vector3(...v.dir).normalize(), dist) };
  }

  function fly(view) {
    camAnim = { t0: performance.now(), ft: ctr.target.clone(), fp: cam.position.clone(), t: view.t.clone(), p: view.p.clone() };
  }

  function flyTo(objs) {
    const b = new THREE.Box3();
    objs.forEach(x => b.expandByObject(x));
    const c = b.getCenter(new THREE.Vector3());
    const s = b.getSize(new THREE.Vector3()).length();
    const dir = cam.position.clone().sub(ctr.target).normalize();
    const dist = THREE.MathUtils.clamp(s * 2.2, cur.maxDim * 0.32, cur.maxDim * 1.1);
    fly({ t: c, p: c.clone().addScaledVector(dir, dist) });
  }

  function select(s) {
    if (sel) { glow(sel.objs, 0); sel.action.stop(); }
    sel = s;
    if (s) s.action = startAction(s.item.action, s.objs);
  }

  function setGhost(o, on) {
    for (const m of o.meshes) {
      if (!o.C.ghost.has(m.userData.info?.part.id)) continue;
      for (const mat of [].concat(m.material)) {
        const b = mat.userData.base;
        mat.transparent = on || b.tr;
        mat.opacity = on ? Math.min(b.op, GHOST_OPACITY) : b.op;
        mat.depthWrite = on ? false : b.dw;
        mat.needsUpdate = true;
      }
    }
  }

  // What a ray hit means: region parts first, then the mesh's own part.
  function hitInfo(h) {
    const local = cur.root.worldToLocal(h.point.clone());
    const p = cur.C.parts.find(p => inRegions(p.regions, local));
    if (p) return { part: p, unit: p.id, local };
    const i = h.object.userData.info;
    return i ? { ...i, local } : null;
  }

  function hitAt(x, y) {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), cam);
    const list = ray.intersectObjects(cur.meshes, false).filter(h => h.object.visible).map(hitInfo).filter(Boolean);
    // with x-ray on, look through the ghosted shell to the parts inside
    return (xray && list.find(i => !cur.C.ghost.has(i.part.id))) || list[0] || null;
  }

  function pick(x, y) {
    if (!cur) return;
    const hit = hitAt(x, y);
    if (!hit) { select(null); onPick(null); fly(homeView(cur)); return; }
    if (sel && sel.unit === hit.unit) { // second tap: a sub-piece of the selected part?
      const kid = hit.part.kids.find(k => inRegions(k.regions, hit.local)) || hit.kid;
      if (kid) {
        const objs = cur.markers.get(kid) || cur.units.get(hit.unit).filter(m => m.userData.info.kid === kid);
        select({ unit: hit.unit, item: kid, objs });
        onPick(kid);
        return;
      }
    }
    const objs = cur.units.get(hit.unit) || cur.markers.get(hit.part) || [];
    select({ unit: hit.unit, item: hit.part, objs });
    onPick(hit.part);
    if (objs.length) flyTo(objs);
  }

  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', e => { down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  el.addEventListener('pointerup', e => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < TAP_PX && performance.now() - down.t < TAP_MS) pick(e.clientX, e.clientY);
    down = null;
  });

  function frame(now) {
    if (camAnim) {
      let k = Math.min(1, (now - camAnim.t0) / FLY_MS);
      k = 1 - (1 - k) ** 3;
      ctr.target.lerpVectors(camAnim.ft, camAnim.t, k);
      cam.position.lerpVectors(camAnim.fp, camAnim.p, k);
      if (k >= 1) camAnim = null;
    }
    if (sel) glow(sel.objs, sel.action.update(now));
    ctr.update();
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
    // Test helper: a screen point where a tap hits part `id` (and its sub-piece `kid`), or null.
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
      const per = Math.max(4, Math.ceil(48 / Math.max(1, objs.length))); // ~48 tries in all: raycasts are slow
      for (const m of objs) {
        const n = m.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / per));
        for (let i = Math.floor(step / 2); i < n; i += step) pts.push(m.localToWorld(m.getVertexPosition(i, new THREE.Vector3())));
      }
      for (const p of pts) {
        const s = p.clone().project(cam);
        if (Math.abs(s.x) > 0.95 || Math.abs(s.y) > 0.95) continue;
        const x = r.left + (s.x + 1) / 2 * r.width, y = r.top + (1 - s.y) / 2 * r.height;
        const h = hitAt(x, y);
        if (h?.part.id === id && (!kid || h.kid?.id === kid)) return { x, y };
      }
      return null;
    },
  };
}
