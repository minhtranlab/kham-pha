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
//   spin  {axis:"thin", toward, turns:3, duration:2.2}                  wheel turns on its own axle (whole turns)
//   steer {axis, ref, toward, angle:90, duration:2.6, wheels:"<unit regex>", wheelAngle:20, wheelAxis:"y"}
//                                       turns left, then right, then exactly straight again (wheels too)
//   turn  {axis, angle:30, times:1, duration:2.4}                        turns one way, the other way, back
//   shake {amp:0.004, duration:1.1}                                     small vibration
//   bounce {amp:0.02, axis:"y", times:2, duration:1.6}                  moves up/down (shift) and back
//   lift  {amp:0.2, axis:"y", up:1.2, hold:1, down:1.4}                  rises (shift), waits, comes down
//   lightOn {boost:1.5, color, duration:3}                              lights on: boost × the model's own glow
//   blink {boost:1.5, color, times:4, period:0.6}                       blinks n times
//   pulse {color:"#ff9a3c", boost:1, times:3, period:1}                 soft glow that swells and fades n times
//   clip  {clips:"<regex on clip names>", from:0, to, hold:1, speed:1, back:true}  plays the model's own
//                                       animation from → to, waits, plays it back to `from` (back:false = once,
//                                       for a clip that itself returns); blends in/out from the rest pose
//                                       (blend:0.4 s), so it always ends exactly at rest
//   morph {target:"<morph target name>", amount:1, times:2, duration:3.6}  a shape of the model swells in and out
//                                       (breathing), on every mesh of the object that has that target
//   move  {offset:[x,y,z], axis, angle:0, up:1.2, hold:1, down:1.4, mirror:false}  goes away by `offset` (model
//                                       units) while turning `angle` about its own centre, waits, comes back
//                                       (a booster falling away); mirror:true – a unit left of the centre goes the
//                                       mirrored way (x of the offset and the angle flipped)
//   beat  {amount:0.1, times:4, period:1, at}  swells by `amount` (×1.1) about its own centre (or `at`) and back,
//                                       `times` times: a heart beating, lungs breathing (amount < 0: squeezes)
//   roll  {axis:"y", hinge:{y:"max"}, amount:0.9, up:1, hold:2.5, down:1}  shrinks along `axis` towards its hinge
//                                       side by `amount` (×0.1 left), waits, comes back: a roller shutter rolling up.
//                                       The unit's nodes must not be turned against the model (axis = a model axis)
//   flame {duration:3, nodes}           the `nodes` (flames, scale ≈ 0 at rest) grow, flicker and die down
//   group {}                            nothing itself: only its "sub" movements play
//   (a part's "dim": 0…1 makes its lights look off at rest, so switching on is clearly visible)
//   glow (or none): amber glow only.
// Any action may have "with":[{"units":"<regex on unit keys>"}]: those units play their own action too.
// "pivot":"node" – each moved node turns about the origin of its own unit node (a wheel's hub);
// "skip":"<regex>" – the action moves the children of the unit's node except those matching (a brake
// caliper does not roll); "local":true – axis letters are the unit node's own axes (a camera head's pan axis);
// "delay": seconds before it starts; "with":[{"units", "action":{…}, "delay"}] – a linked unit plays this
// action instead of its own; "sub":[{"nodes":"<regex on node names>", …action}] – more movements on other
// nodes of the object, played together with this one (rotor blades spinning while a helicopter lifts).
//
// "nodes":"<regex on node names>" (on a part's own action too) – move these nodes instead of the part's meshes:
// the bones of a skinned model. "$1" in it = the piece of the unit ("leg:L" → L). With "pivot":"node" each bone
// turns about its own joint, and a whole chain (a tail) bends.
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

// Does this action move something (or light up)? Parts that do need no amber glow.
export const moves = a => !!(a && a.type && a.type !== 'glow');

// Short amber flash on every tap: fades in (0.2 s), holds (1.2 s), fades out (0.5 s), then 0 – the part
// goes back to normal even while it stays selected. Plays together with the part's movement.
export const FLASH = { up: 0.2, hold: 1.2, down: 0.5, level: 0.6 };
export const FLASH_S = FLASH.up + FLASH.hold + FLASH.down;
export function glowLevel(t) {
  const { up, hold, down, level } = FLASH;
  if (t <= 0 || t >= FLASH_S) return 0;
  const s = x => 0.5 - 0.5 * Math.cos(Math.PI * x);
  return level * (t < up ? s(t / up) : t < up + hold ? 1 : 1 - s((t - up - hold) / down));
}

const ease = x => (x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x));
// 0 → 1 in `up` s, stays 1 for `hold` s, back to 0 in `down` s.
const envelope = (t, up, hold, down) => (t < up ? ease(t / up) : t < up + hold ? 1 : 1 - ease((t - up - hold) / down));
const back = (t, d, times = 1) => (1 - Math.cos(2 * Math.PI * times * Math.min(1, t / d))) / 2; // 0 → 1 → 0, `times` times
// 0 → +1 → −1 → 0 (`times` times), smooth at both ends: left, right, straight again
const WAVE_MAX = 0.7698; // max of sin(2πx)·sin(πx) on [0,1]
const wave = (t, d, times = 1) => { const x = Math.min(1, t / d) * times % 1; return t >= d ? 0 : Math.sin(2 * Math.PI * x) * Math.sin(Math.PI * x) / WAVE_MAX; };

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
  if (!moves(action)) return null;
  if (action.type === 'clip') { // the model's own animation: its tracks, resolved to nodes
    const re = new RegExp(action.clips || '.');
    const tracks = [];
    for (const clip of obj.clips || []) {
      if (!re.test(clip.name)) continue;
      for (const tr of clip.tracks) {
        const [name, prop] = [tr.name.slice(0, tr.name.lastIndexOf('.')), tr.name.slice(tr.name.lastIndexOf('.') + 1)];
        const node = obj.root.getObjectByName(name) || obj.root.getObjectByName(name.replace(/_/g, '.')) || null;
        if (!node || !['position', 'quaternion', 'scale'].includes(prop)) continue;
        restOf(node);
        tracks.push({ node, prop, it: tr.createInterpolant(), end: tr.times[tr.times.length - 1] });
      }
    }
    return { tracks, nodes: [], end: Math.max(0, ...tracks.map(t => t.end)) };
  }
  if (action.type === 'morph') {
    const list = (obj.meshes || []).filter(m => m.morphTargetDictionary?.[action.target] != null).map(m => ({ m, i: m.morphTargetDictionary[action.target] }));
    return { nodes: [], morphs: list };
  }
  if (action.type === 'flame') return { nodes: unit.nodes, pivots: new Map() };
  const ref = action.ref ? obj.find(new RegExp(action.ref)) : unit.meshes;
  const box = new THREE.Box3();
  if (action.ref) ref.forEach(m => box.expandByObject(m)); else box.copy(unit.box);
  // pivot
  let pivot;
  if (action.at) pivot = obj.root.localToWorld(v3(action.at));
  else if (action.pivot === 'node') pivot = unit.nodes[0].getWorldPosition(new THREE.Vector3());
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
  if (action.local) axis.applyQuaternion(unit.nodes[0].getWorldQuaternion(new THREE.Quaternion())).normalize();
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
  if (action.mirror && unit.center.x < obj.center.x) sign = -1; // move: the left one goes the mirrored way
  // nodes moved by this action: the unit's nodes, or (skip) their children except the skipped ones
  let nodes = unit.nodes;
  const pivots = new Map(); // pivot:"node" – every node turns about its own unit node's origin
  if (action.skip) {
    const sk = new RegExp(action.skip);
    nodes = unit.nodes.flatMap(n => n.children.filter(c => !sk.test(c.name) && !c.userData.overlay).map(c => { pivots.set(c, n); return c; }));
    nodes.forEach(restOf);
  } else nodes.forEach(n => pivots.set(n, n));
  if (action.pivot === 'node') for (const [n, top] of pivots) pivots.set(n, top.getWorldPosition(new THREE.Vector3()));
  else pivots.clear();
  return { pivot, axis, sign, center: unit.center.clone(), nodes, pivots };
}

// Stores the rest pose of a node that may move. parentInv: world → parent space, at rest.
export function restOf(node) {
  if (!node.userData.rest) {
    node.parent.updateWorldMatrix(true, false);
    node.userData.rest = {
      pos: node.position.clone(), quat: node.quaternion.clone(), scale: node.scale.clone(),
      parentInv: node.parent.matrixWorld.clone().invert(),
    };
  }
  return node.userData.rest;
}

// Unit keys that move together with unit `key` (its "with" links and, for steer, its "wheels").
export function linkedUnits(action, key, keys) {
  keys = [...keys]; // may be an iterator: read it once, each regex below walks the whole list
  const out = [];
  for (const re of [...(action?.with || []).map(w => w.units), action?.type === 'steer' ? action.wheels : null].filter(Boolean)) {
    const r = new RegExp(re);
    for (const k of keys) if (k !== key && r.test(k) && !out.includes(k)) out.push(k);
  }
  for (const k of keys) if (k.startsWith(key + '~') && !out.includes(k)) out.push(k); // its "sub" movements
  return out;
}

// --- player ------------------------------------------------------------------------
// units: Map(key → { part, meshes, nodes, box, center, rig }) built by the viewer.
export function createPlayer(units) {
  let running = [];
  let moved = new Set();
  let shaped = new Map(); // mesh → index of the morph target in use

  // one running movement of one unit; `kind` is the action type, `owner` the tapped unit
  function motion(key, action, owner, extra = {}) {
    const u = units.get(key);
    if (!u) return null;
    const a = { ...action, ...extra };
    const type = a.type;
    const h = HINGE[type];
    let dur, f;
    const nodes = u.rig?.nodes || u.nodes;
    const at = n => u.rig.pivots?.get(n) || u.rig.pivot;
    const rot = (t, angle) => u.rig && nodes.map(n => ({ n, order: 1, point: at(n), axis: u.rig.axis, angle: angle * u.rig.sign }));
    const axisOf = s => (Array.isArray(s) ? v3(s).normalize() : signed(s || 'y') || v3(AXES.y));
    const shift = (vec) => ({ shift: nodes.map(n => ({ n, off: vec })) });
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
      f = t => ({ rot: u.rig && nodes.map(n => ({ n, order: 0, point: at(n), axis: u.rig.axis, angle: total * ease(t / dur) * u.rig.sign })) });
    } else if (type === 'yaw') { // a linked unit turning with a steer (e.g. front wheels), about its own hub
      dur = a.duration;
      const axis = axisOf(a.wheelAxis), ang = THREE.MathUtils.degToRad(a.wheelAngle ?? 20), hub = u.rig?.pivot || u.center;
      f = t => ({ rot: u.nodes.map(n => ({ n, order: 1, point: hub, axis, angle: ang * wave(t, dur) })) });
    } else if (type === 'steer' || type === 'turn') {
      dur = a.duration ?? (type === 'steer' ? 2.6 : 2.4);
      const ang = THREE.MathUtils.degToRad(a.angle ?? (type === 'steer' ? 90 : 30)), n = a.times ?? 1;
      f = t => ({ rot: rot(t, ang * wave(t, dur, n)) });
    } else if (type === 'bounce') {
      dur = a.duration ?? 1.6;
      const amp = a.amp ?? 0.02, n = a.times ?? 2, axis = axisOf(a.axis);
      f = t => shift(axis.clone().multiplyScalar(amp * back(t, dur, n)));
    } else if (type === 'lift') {
      const up = a.up ?? 1.2, hold = a.hold ?? 1, down = a.down ?? 1.4, amp = a.amp ?? 0.2, axis = axisOf(a.axis);
      dur = up + hold + down;
      f = t => shift(axis.clone().multiplyScalar(amp * envelope(t, up, hold, down)));
    } else if (type === 'move') {
      const up = a.up ?? 1.2, hold = a.hold ?? 1, down = a.down ?? 1.4, ang = THREE.MathUtils.degToRad(a.angle ?? 0);
      const off = v3(a.offset || [0, 0, 0]);
      if (a.mirror) off.x *= u.rig?.sign ?? 1;
      dur = up + hold + down;
      f = t => { const e = envelope(t, up, hold, down); return { rot: rot(t, ang * e), ...shift(off.clone().multiplyScalar(e)) }; };
    } else if (type === 'roll') {
      const up = a.up ?? 1, hold = a.hold ?? 2.5, down = a.down ?? 1, amount = a.amount ?? 0.9;
      dur = up + hold + down;
      f = t => ({ scale: u.rig ? nodes.map(n2 => ({ n: n2, order: 0, point: u.rig.pivot, axis: u.rig.axis, scale: 1 - amount * envelope(t, up, hold, down) })) : [] });
    } else if (type === 'beat') {
      const n = a.times ?? 4, period = a.period ?? 1, amount = a.amount ?? 0.1;
      dur = n * period;
      // a quick swell and a slower fall each period (a heartbeat's "lub"), or an even swell for slow breaths
      const shape = x => (a.even ? (1 - Math.cos(2 * Math.PI * x)) / 2 : x < 0.3 ? Math.sin(Math.PI / 2 * x / 0.3) : Math.cos(Math.PI / 2 * (x - 0.3) / 0.7) ** 2);
      f = t => ({ scale: nodes.map(n2 => ({ n: n2, order: 0, point: u.rig?.pivot || u.center, scale: 1 + amount * shape((t % period) / period) })) });
    } else if (type === 'flame') {
      dur = a.duration ?? 3;
      f = t => {
        const e = envelope(t, 0.35, Math.max(0, dur - 0.95), 0.6);
        return { set: nodes.map((n, i) => {
          const flick = 1 + 0.13 * Math.sin(t * 37 + i * 2.1) + 0.07 * Math.sin(t * 71 + i), w = Math.max(0.001, e * (1 + 0.06 * Math.sin(t * 53 + i * 1.3)));
          return { n, prop: 'scale', value: [w, Math.max(0.001, e * flick), w] };
        }) };
      };
    } else if (type === 'clip') {
      if (!u.rig?.tracks.length) return null;
      const from = a.from ?? 0, to = a.to ?? u.rig.end, sp = a.speed ?? 1, twoWay = a.back !== false;
      const go = Math.abs(to - from) / sp, hold = twoWay ? (a.hold ?? 1) : 0;
      const bl = a.blend ?? (go > 0 ? 0.4 : 0.8);
      dur = (twoWay ? 2 * go + hold : go) + 2 * bl;
      const play = dur - 2 * bl;
      f = t => {
        const tp = Math.min(play, Math.max(0, t - bl));            // playing time
        let k = twoWay ? (tp < go ? tp / go : tp < go + hold ? 1 : 1 - (tp - go - hold) / go) : tp / (go || 1);
        const time = from + (to - from) * (twoWay ? ease(k) : k);
        const w = Math.min(ease(t / bl), ease((dur - t) / bl));    // weight of the clip over the rest pose
        const set = [];
        for (const tr of u.rig.tracks) {
          const r = tr.node.userData.rest, val = tr.it.evaluate(time);
          if (tr.prop === 'quaternion') {
            const q0 = r.quat, q1 = new THREE.Quaternion().fromArray(val);
            set.push({ n: tr.node, prop: 'quaternion', value: q0.clone().slerp(q1, w).toArray() });
          } else {
            const v0 = tr.prop === 'scale' ? r.scale : r.pos;
            set.push({ n: tr.node, prop: tr.prop, value: v0.clone().lerp(new THREE.Vector3().fromArray(val), w).toArray() });
          }
        }
        return { set };
      };
    } else if (type === 'morph') {
      dur = a.duration ?? 3.6;
      const amount = a.amount ?? 1, n = a.times ?? 2;
      f = t => ({ morph: amount * back(t, dur, n) });
    } else if (type === 'group') {
      dur = a.duration ?? 0.1;
      f = () => ({});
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
    } else if (type === 'pulse') {
      const period = a.period ?? 1, n = a.times ?? 3;
      dur = period * n;
      const color = new THREE.Color(a.color || '#ff9a3c'), boost = a.boost ?? 1;
      f = t => ({ light: { level: boost * back(t, dur, n), color, glow: true } });
    } else return null;
    return { key, type, owner, dur, f, u };
  }

  function start(key, now, extra) {
    const u = units.get(key);
    const action = extra?.action || u?.part.action;
    // a running steer/turn/clip plays to its end; all others too – the same movement is never stacked
    if (!action) return;
    const list = [];
    if (!(running.some(m => m.key === key && m.type === action.type))) {
      const m = motion(key, action, key);
      if (m) list.push(m);
    }
    for (const k of linkedUnits(action, key, units.keys())) {
      // steer turns its wheels about the vertical; other links play the linked unit's own action
      // (or the one given in "with"), after its own delay
      const w = (action.with || []).find(w => new RegExp(w.units).test(k));
      const a = action.type === 'steer' && new RegExp(action.wheels).test(k)
        ? { type: 'yaw', duration: action.duration ?? 2.6, wheelAngle: action.wheelAngle, wheelAxis: action.wheelAxis }
        : w?.action || units.get(k).part.action;
      if (!a || running.some(m => m.key === k && m.type === a.type)) continue;
      const m = motion(k, a, key);
      if (m) { m.delay = w?.delay ?? a.delay ?? 0; list.push(m); }
    }
    if (list[0] && list[0].key === key) list[0].delay = action.delay ?? 0;
    for (const m of list) { m.t0 = now + (m.delay || 0) * 1000; running.push(m); }
  }

  const q = new THREE.Quaternion(), p = new THREE.Vector3(), ax = new THREE.Vector3(), m3 = new THREE.Matrix3();
  function applyOps(n, ops) {
    const r = restOf(n);
    n.position.copy(r.pos);
    n.quaternion.copy(r.quat);
    n.scale.copy(r.scale);
    ops.sort((a, b) => a.order - b.order);
    for (const o of ops) {
      if (o.prop) { n[o.prop].fromArray(o.value); continue; } // clip: the animation's own value
      if (o.off) { n.position.add(ax.copy(o.off).applyMatrix3(m3.setFromMatrix4(r.parentInv))); continue; }
      if (o.scale && o.axis) { // roll: along one axis about a point
        p.copy(o.point).applyMatrix4(r.parentInv);
        ax.copy(o.point).add(o.axis).applyMatrix4(r.parentInv).sub(p).normalize();
        const d = n.position.clone().sub(p);
        n.position.copy(p).add(d.addScaledVector(ax, d.dot(ax) * (o.scale - 1)));
        const loc = ax.clone().applyQuaternion(n.quaternion.clone().invert()), k = ['x', 'y', 'z'].reduce((b, c) => (Math.abs(loc[c]) > Math.abs(loc[b]) ? c : b), 'x');
        n.scale[k] *= o.scale;
        continue;
      }
      if (o.scale) { p.copy(o.point).applyMatrix4(r.parentInv); n.position.sub(p).multiplyScalar(o.scale).add(p); n.scale.multiplyScalar(o.scale); continue; } // beat: about a point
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
      const ops = new Map(), lights = new Map(), shapes = new Map();
      running = running.filter(m => (now - m.t0) / 1000 < m.dur);
      for (const m of running) {
        const t = (now - m.t0) / 1000;
        if (t < 0) continue; // delayed: not started yet
        const r = m.f(t);
        for (const o of [...(r.set || []), ...(r.scale || []), ...(r.rot || []), ...(r.shift || [])]) {
          if (!ops.has(o.n)) ops.set(o.n, []);
          ops.get(o.n).push(o.prop ? { ...o, order: -1 } : o.off ? { off: o.off, order: 2 } : o.scale ? { ...o, order: 0.5 } : o);
        }
        if (r.morph != null) for (const { m: mesh, i } of m.u.rig.morphs) shapes.set(mesh, [i, r.morph]);
        if (r.light) for (const mesh of m.u.meshes) {
          const old = lights.get(mesh);
          if (!old || old.level < r.light.level) lights.set(mesh, r.light);
        }
      }
      for (const n of moved) if (!ops.has(n)) applyOps(n, []); // finished: exactly back to rest
      for (const [n, list] of ops) applyOps(n, list);
      moved = new Set(ops.keys());
      for (const [mesh, i] of shaped) if (!shapes.has(mesh)) mesh.morphTargetInfluences[i] = 0;
      for (const [mesh, [i, v]] of shapes) mesh.morphTargetInfluences[i] = v;
      shaped = new Map([...shapes].map(([mesh, [i]]) => [mesh, i]));
      return lights;
    },
    // Stop everything now and put every node back to rest.
    stopAll() {
      running = [];
      for (const n of moved) applyOps(n, []);
      moved = new Set();
      for (const [mesh, i] of shaped) mesh.morphTargetInfluences[i] = 0;
      shaped = new Map();
    },
    // Test helper: largest distance of any moved-at-least-once node from its rest pose.
    restError(allNodes) {
      let e = 0;
      for (const u of units.values()) for (const { m, i } of u.rig?.morphs || []) e = Math.max(e, m.morphTargetInfluences[i]);
      for (const n of allNodes) {
        const r = n.userData.rest;
        if (!r) continue;
        e = Math.max(e, n.position.distanceTo(r.pos), 1 - Math.abs(n.quaternion.dot(r.quat)), n.scale.distanceTo(r.scale));
      }
      return e;
    },
  };
}
