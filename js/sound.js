// js/sound.js – short recorded sounds (sounds/*.mp3) played with Web Audio. Knows no object: a part asks for a
// sound by name in its config ("sound"), the name is looked up in sounds/sounds.json (name → file).
//
// iOS: audio stays silent until it is unlocked inside a touch – the first touch anywhere resumes the context
// and plays one silent sample. Files are fetched once (the service worker keeps them for offline use),
// decoded once and kept in memory.
//
// A part's "sound": "horn"  |  {"name": "door", "at": 3.1}  |  {"name": "servo", "at": [0.4, 4.6]}  |
//   {"name": "tick", "gain": 0.8}  – "at": seconds after the tap (one or several starts), "gain": 0…1.5.
// The same sound never piles up: while one is still playing, a new start of it is skipped. Starts are timed on the
// audio clock (exact even while the page is busy).
const MANIFEST = 'sounds/sounds.json';
let ctx = null, master = null, list = null, unlocked = false;
const buffers = new Map(); // file → Promise<AudioBuffer|null>
const playing = new Map(); // sound name → end time (ctx seconds) of the copy that plays now
const waiting = new Set(); // sources started or waiting to start (stopped when leaving an object)
export const log = []; // for tools/: [{name, t}] of every sound started (t = performance.now() when it plays)

function context() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(ctx.destination);
  return ctx;
}

function unlock() {
  const c = context();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  if (!unlocked) { // the iOS way: a silent sample started inside the touch
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(0);
    unlocked = true;
  }
}

export function initSound() {
  for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, unlock, { capture: true, passive: true });
  // the iPad may suspend audio when the app goes to the background: wake it on the next touch
  document.addEventListener('visibilitychange', () => { if (document.hidden) unlocked = false; });
  manifest();
}

function manifest() {
  list ??= fetch(MANIFEST).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  return list;
}

function buffer(file) {
  if (!buffers.has(file)) {
    const c = context();
    const p = !c ? Promise.resolve(null) : fetch('sounds/' + file).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(a => new Promise((res, rej) => c.decodeAudioData(a, res, rej))).catch(() => { buffers.delete(file); return null; });
    buffers.set(file, p);
  }
  return buffers.get(file);
}

// Decode the sounds of an object ahead of the first tap (no delay on the first horn).
export async function preload(names) {
  const m = await manifest();
  for (const n of new Set(names)) if (m[n]) buffer(m[n].file || m[n]);
}

// Every sound name used in a config (parts, children, inside variant, "game").
export function soundsOf(cfg) {
  const out = [];
  const walk = x => {
    if (!x || typeof x !== 'object') return;
    if (x.sound) out.push(typeof x.sound === 'string' ? x.sound : x.sound.name);
    for (const v of Array.isArray(x) ? x : Object.values(x)) walk(v);
  };
  walk(cfg);
  return out;
}

async function start(name, gain, at = 0) {
  const asked = performance.now();
  const m = await manifest(), e = m[name];
  if (!e) return;
  const c = context();
  if (!c) return;
  const buf = await buffer(e.file || e);
  if (!buf) return;
  const late = (performance.now() - asked) / 1000; // time spent loading (first use): taken off the wait
  const when = c.currentTime + Math.max(0, at - late);
  if ((playing.get(name) || 0) > when + 0.05) return; // that sound still plays then: no pile-up
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf;
  g.gain.value = (e.gain ?? 1) * (gain ?? 1);
  src.connect(g).connect(master);
  src.start(when); // timed by the audio clock: exact even when the page is busy drawing
  playing.set(name, when + buf.duration);
  waiting.add(src);
  src.onended = () => waiting.delete(src);
  log.push({ name, t: Math.round(asked + Math.max(at, late) * 1000) });
}

// Play a part's "sound" (see above). Returns nothing; failures are silent (no sound is better than an error).
export function play(spec) {
  if (!spec) return;
  const s = typeof spec === 'string' ? { name: spec } : spec;
  for (const at of [].concat(s.at ?? 0)) start(s.name, s.gain, Math.max(0, at));
}

// Leaving an object: its sounds stop, those still waiting never start.
export function cancel() {
  for (const src of waiting) { try { src.stop(); } catch (e) { /* already over */ } }
  waiting.clear();
  playing.clear();
}
