// js/actions.js – what a part does when it is tapped. Knows no object names: every number,
// hinge and link comes from the "action" object of a part in objects/<id>/config.json.
//
// How it works: a movement never accumulates. At load time every node that can move gets its rest
// pose stored; each frame a moved node is put back to rest and the running movements are applied on
// top (rotations about a pivot, small shifts). When a movement ends its node is simply left at rest,
// so it always finishes exactly at the start pose, and two movements on one node just add up.
//
// Action types (t in seconds; all optional fields have defaults):
//   open  {axis, hinge|at, dir, angle:60, up:0.8, hold:1.7, down:0.8}   door / hood: opens, waits, closes
//   fold  {… same, angle:60, up:0.5, hold:0.8, down:0.5}                mirror folds in and back
//   press {… same, angle:14, up:0.3, hold:1.2, down:0.4}                pedal tilts down and up
//   swing {axis, at|hinge, dir, angle:70, times:2, duration:2.6}        wiper sweeps back and forth
//   spin  {axis:"thin", toward, turns:3, duration:2.2}                  wheel turns on its own axle
//   steer {axis, ref, toward, angle:90, duration:2.6, wheels:"<unit regex>", wheelAngle:20, wheelAxis:"y"}
//   shake {amp:0.004, duration:1.1}                                     small vibration
//   lightOn {boost:1.5, color, duration:3}                              lights on: boost × the model's own glow
//   blink {boost:1.5, color, times:4, period:0.6}                       blinks n times
//   (a part's "dim": 0…1 makes its lights look off at rest, so switching on is clearly visible)
//   glow (or none): amber glow only.
// Any action may have "with":[{"units":"<regex on unit keys>"}]: those units play their own action too.
//
// Geometry fields (model coordinates = the glTF scene's own coordinates):
//   axis:  "x" | "y" | "z" | [x,y,z] | "thin" (the unit's thinnest direction, e.g. a wheel's axle)
//   toward: "+x" … "-z" – flips the axis so it points that way (sign of the angle then has a meaning)
//   hinge: {x|y|z: "min"|"max"|"mid"|"inner"|"outer"|0…1} – pivot on the unit's box, per axis
//          (inner/outer = the side nearer to / farther from the object's centre, so left/right mirror)
//   at:    [x,y,z] – pivot given directly
//   ref:   regex – use these meshes (anywhere in the object) instead of the unit for box / thin axis
//   dir:   "+x" … "-z" | "out" | "in" – which way the unit's centre must move; picks the angle's sign

import * as THREE from 'three';

export const AMBER = 0xffb400;

// Amber pulse for 1.6 s, then a steady soft glow while the part stays selected.
export function glowLevel(t) {
  return t < 1.6 ? 0.45 + 0.35 * Math.sin(t * 8) : 0.4;
}

const ease = x => (x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));
// 0 → 1 in `up` s, stays 1 for `hold` s, back to 0 in `down` s.
const envelope = (t, up, hold, down) => (t < up ? ease(t / up) : t < up + hold ? 1 : 1 - ease((t - up - hold) / down));
const back = (t, d, times = 1) => (1 - Math.cos(2 * Math.PI * times * Math.min(1, t / d))) / 2; // 0 → 1 → 0, `times` times

const HINGE = {
  open: { angle: 60, up: 0.8, hold: 1.7, down: 0.8 },
  fold: { angle: 60, up: 0.5, hold: 0.8, down: 0.5 },
  press: { angle: 14, up: 0.3, hold: 1.2, down: 0.4 },
};

const v3 = a => new THREE.Vector3(...a);
const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const signed = s => { const m = /^([+-])?([xyz])$/.exec(s || ''); return m ? v3(AXES[m[2]]).multiplyScalar(m[1] === '-' ? -1 : 1) : null; };

// Thinnest direction of a cloud of points (smallest eigenvector of the covariance, Jacobi method).
function thinAxis(points) {
  const c = new THREE.Vector3();
  points.forEach(p => c.add(p));
  c.divideScalar(points.length || 1);
  const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = [p.x - c.x, p.y - c.y, p.z - c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i][j] += d[i] * d[j];
  }
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-12) continue;
      const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
      const cs = Math.cos(th), sn = Math.sin(th);
      for (let k = 0; k < 3; k++) { // A ← Jᵀ A J, V ← V J
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = cs * akp - sn * akq; a[k][q] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = cs * apk - sn * aqk; a[q][k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = cs * vkp - sn * vkq; v[k][q] = sn * vkp + cs * vkq;
      }
    }
  }
  const i = [0, 1, 2].reduce((m, k) => (a[k][k] < a[m][m] ? k : m), 0);
  return new THREE.Vector3(v[0][i], v[1][i], v[2][i]).normalize();
}

function meshPoints(meshes, max = 6000) {
  const pts = [];
  const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  const step = Math.max(1, Math.floor(total / max));
  for (const m of meshes) {
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  }
  return pts;
}

// Pivot point and axis (world space, rest pose) for a unit and its action. Called once at load time.
// unit: { meshes, box, center }, obj: { root, center, find(regex) → meshes }
export function rigFor(action, unit, obj) {
  if (!action || !action.type || action.type === 'glow') return null;
  const ref = action.ref ? obj.find(new RegExp(action.ref)) : unit.meshes;
  const box = new THREE.Box3();
  if (action.ref) ref.forEach(m => box.expandByObject(m)); else box.copy(unit.box);
  // pivot
  let pivot;
  if (action.at) pivot = obj.root.localToWorld(v3(action.at));
  else {
    pivot = box.getCenter(new THREE.Vector3());
    for (const k of ['x', 'y', 'z']) {
      const h = action.hinge?.[k], lo = box.min[k], hi = box.max[k];
      if (h == null || h === 'mid') continue;
      const nearLo = Math.abs(lo - obj.center[k]) < Math.abs(hi - obj.center[k]);
      pivot[k] = h === 'min' ? lo : h === 'max' ? hi : h === 'inner' ? (nearLo ? lo : hi)
        : h === 'outer' ? (nearLo ? hi : lo) : lo + (hi - lo) * h;
    }
  }
  // axis
  let axis;
  if (Array.isArray(action.axis)) axis = v3(action.axis).normalize();
  else if (action.axis === 'thin') axis = thinAxis(meshPoints(ref));
  else axis = v3(AXES[action.axis] || AXES.y);
  const toward = signed(action.toward);
  if (toward && axis.dot(toward) < 0) axis.negate();
  // sign of the angle from the wanted direction of travel
  let sign = 1;
  if (action.dir) {
    const c0 = unit.center.clone(), c1 = c0.clone().sub(pivot).applyAxisAngle(axis, 0.2).add(pivot);
    const flat = v => Math.hypot(v.x - obj.center.x, v.z - obj.center.z);
    const want = signed(action.dir);
    const gain = want ? c1.clone().sub(c0).dot(want) : (flat(c1) - flat(c0)) * (action.dir === 'in' ? -1 : 1);
    if (gain < 0) sign = -1;
  }
  return { pivot, axis, sign, center: unit.center.clone() };
}

// Stores the rest pose of a node that may move. parentInv: world → parent space, at rest.
export function restOf(node) {
  if (!node.userData.rest) {
    node.parent.updateWorldMatrix(true, false);
    node.userData.rest = {
      pos: node.position.clone(), quat: node.quaternion.clone(),
      parentInv: node.parent.matrixWorld.clone().invert(),
    };
  }
  return node.userData.rest;
}

// Unit keys that move together with unit `key` (its "with" links and, for steer, its "wheels").
export function linkedUnits(action, key, keys) {
  const out = [];
  for (const re of [...(action?.with || []).map(w => w.units), action?.type === 'steer' ? action.wheels : null].filter(Boolean)) {
    const r = new RegExp(re);
    for (const k of keys) if (k !== key && r.test(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

// --- player ------------------------------------------------------------------------
// units: Map(key → { part, meshes, nodes, box, center, rig }) built by the viewer.
export function createPlayer(units) {
  let running = [];
  let moved = new Set();

  // one running movement of one unit; `kind` is the action type, `owner` the tapped unit
  function motion(key, action, owner, extra = {}) {
    const u = units.get(key);
    if (!u) return null;
    const a = { ...action, ...extra };
    const type = a.type;
    const h = HINGE[type];
    let dur, f;
    const rot = (t, angle) => u.rig && u.nodes.map(n => ({ n, order: 1, point: u.rig.pivot, axis: u.rig.axis, angle: angle * u.rig.sign }));
    if (h) {
      const up = a.up ?? h.up, hold = a.hold ?? h.hold, down = a.down ?? h.down, ang = THREE.MathUtils.degToRad(a.angle ?? h.angle);
      dur = up + hold + down;
      f = t => ({ rot: rot(t, ang * envelope(t, up, hold, down)) });
    } else if (type === 'swing') {
      dur = a.duration ?? 2.6;
      const ang = THREE.MathUtils.degToRad(a.angle ?? 70), n = a.times ?? 2;
      f = t => ({ rot: rot(t, ang * back(t, dur, n)) });
    } else if (type === 'spin') {
      dur = a.duration ?? 2.2;
      const total = 2 * Math.PI * Math.round(a.turns ?? 3); // whole turns: the end looks like the start
      f = t => ({ rot: u.rig && u.nodes.map(n => ({ n, order: 0, point: u.rig.pivot, axis: u.rig.axis, angle: total * ease(t / dur) * u.rig.sign })) });
    } else if (type === 'yaw') { // a linked unit turning with a steer (e.g. front wheels)
      dur = a.duration;
      const axis = signed(a.wheelAxis || 'y') || v3(AXES.y), ang = THREE.MathUtils.degToRad(a.wheelAngle ?? 20);
      f = t => ({ rot: u.nodes.map(n => ({ n, order: 1, point: u.center, axis, angle: ang * back(t, dur) })) });
    } else if (type === 'steer') {
      dur = a.duration ?? 2.6;
      const ang = THREE.MathUtils.degToRad(a.angle ?? 90);
      f = t => ({ rot: rot(t, ang * back(t, dur)) });
    } else if (type === 'shake') {
      dur = a.duration ?? 1.1;
      const amp = a.amp ?? 0.004;
      f = t => {
        const k = amp * back(t, dur) ** 0.5;
        const off = new THREE.Vector3(Math.sin(t * 97), Math.sin(t * 131 + 1), Math.sin(t * 113 + 2)).multiplyScalar(k);
        return { shift: u.nodes.map(n => ({ n, off })) };
      };
    } else if (type === 'lightOn') {
      dur = a.duration ?? 3;
      const color = a.color ? new THREE.Color(a.color) : null, boost = a.boost ?? 1.5;
      f = t => ({ light: { level: boost * envelope(t, 0.15, dur - 0.5, 0.35), color } });
    } else if (type === 'blink') {
      const period = a.period ?? 0.6, n = a.times ?? 4;
      dur = period * n;
      const color = a.color ? new THREE.Color(a.color) : null, boost = a.boost ?? 1.5;
      f = t => ({ light: { level: (t % period) < period * 0.55 ? boost : 0, color } });
    } else return null;
    return { key, type, owner, dur, f, u };
  }

  function start(key, now, extra) {
    const u = units.get(key);
    const action = extra?.action || u?.part.action;
    if (!action) return;
    const list = [];
    if (!(running.some(m => m.key === key && m.type === action.type))) {
      const m = motion(key, action, key);
      if (m) list.push(m);
    }
    for (const k of linkedUnits(action, key, units.keys())) {
      // steer turns its wheels about the vertical; other links play the linked unit's own action
      const a = action.type === 'steer' ? { type: 'yaw', duration: action.duration ?? 2.6, wheelAngle: action.wheelAngle, wheelAxis: action.wheelAxis }
        : units.get(k).part.action;
      if (!a || running.some(m => m.key === k && m.type === a.type)) continue;
      const m = motion(k, a, key);
      if (m) list.push(m);
    }
    for (const m of list) { m.t0 = now; running.push(m); }
  }

  const q = new THREE.Quaternion(), p = new THREE.Vector3(), ax = new THREE.Vector3(), m3 = new THREE.Matrix3();
  function applyOps(n, ops) {
    const r = restOf(n);
    n.position.copy(r.pos);
    n.quaternion.copy(r.quat);
    ops.sort((a, b) => a.order - b.order);
    for (const o of ops) {
      if (o.off) { n.position.add(ax.copy(o.off).applyMatrix3(m3.setFromMatrix4(r.parentInv))); continue; }
      p.copy(o.point).applyMatrix4(r.parentInv);                                   // pivot in parent space
      ax.copy(o.point).add(o.axis).applyMatrix4(r.parentInv).sub(p).normalize();   // axis in parent space
      q.setFromAxisAngle(ax, o.angle);
      n.position.sub(p).applyQuaternion(q).add(p);
      n.quaternion.premultiply(q);
    }
  }

  return {
    // Start the action of unit `key` (and its linked units). A movement already running is left alone.
    play(key, now) { start(key, now); },
    // Is unit `key` (as the tapped unit) still moving?
    busy(key) { return running.some(m => m.owner === key); },
    count() { return running.length; },
    // Advance everything; returns Map(mesh → {level, color}) for lights that are on this frame.
    tick(now) {
      const ops = new Map(), lights = new Map();
      running = running.filter(m => (now - m.t0) / 1000 < m.dur);
      for (const m of running) {
        const t = (now - m.t0) / 1000;
        const r = m.f(t);
        for (const o of [...(r.rot || []), ...(r.shift || [])]) {
          if (!ops.has(o.n)) ops.set(o.n, []);
          ops.get(o.n).push(o.off ? { off: o.off, order: 2 } : o);
        }
        if (r.light) for (const mesh of m.u.meshes) {
          const old = lights.get(mesh);
          if (!old || old.level < r.light.level) lights.set(mesh, r.light);
        }
      }
      for (const n of moved) if (!ops.has(n)) applyOps(n, []); // finished: exactly back to rest
      for (const [n, list] of ops) applyOps(n, list);
      moved = new Set(ops.keys());
      return lights;
    },
    // Stop everything now and put every node back to rest.
    stopAll() {
      running = [];
      for (const n of moved) applyOps(n, []);
      moved = new Set();
    },
    // Test helper: largest distance of any moved-at-least-once node from its rest pose.
    restError(allNodes) {
      let e = 0;
      for (const n of allNodes) {
        const r = n.userData.rest;
        if (!r) continue;
        e = Math.max(e, n.position.distanceTo(r.pos), 1 - Math.abs(n.quaternion.dot(r.quat)));
      }
      return e;
    },
  };
}
