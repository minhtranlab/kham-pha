// js/app.js – navigation (#home, #<object id>), flags + remembered language, buttons, name pill.
import { createViewer } from './viewer.js';
import { initSpeech, say } from './speech.js';
import { createGame } from './game.js';
import { OPTIONS as FACE_OPTIONS, HAIR_COLORS, DEFAULT as FACE_DEFAULT } from './face.js';
import { initSound, play as playSound, preload as preloadSounds, soundsOf, cancel as cancelSounds, log as soundLog } from './sound.js';

// Objects on the home screen, in order. A new object = folder objects/<id>/ + its id here
// (then run `node tools/update-sw.mjs` so it is cached for offline use).
const OBJECTS = ['car', 'rover', 'dino', 'solar', 'shuttle', 'body', 'firetruck'];
// Parent lock: only these objects are released for the child. Every other object (and every new one, by default)
// shows a dimmed tile with a small lock; the parent code opens it for this visit only (back home = locked again).
// To release an object, add its id here.
const OPEN = ['car', 'rover', 'dino', 'solar'];
const PARENT_HASH = '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'; // SHA-256 of the parent code
const TEST_KEY = 'khampha.parentHash'; // tools/ (tests) put PARENT_HASH here: every object open without the keypad
const passed = new Set(); // locked objects the code opened during this visit
const isLocked = id => !OPEN.includes(id) && !passed.has(id) && localStorage.getItem(TEST_KEY) !== PARENT_HASH;

const LANG_KEY = 'khampha.lang';
const SW_WAIT_MS = 6000;
const LABEL_MS = 4500;
const $ = id => document.getElementById(id);
const configs = new Map();
let lang = readLang();
let viewer = null, current = null, shown = null, hideTimer = 0, xray = false, painting = false, game = null;
// Paint mode (#10): kid-friendly colours (not neon), then "back to original" (long press: the whole object).
const PAINTS = ['#D9463B', '#EF8B2C', '#F2C531', '#4CAF6A', '#3B7DD8', '#8A5CC7', '#EE8FB5', '#F4F2EE', '#26272B'];
const LONG_MS = 700;
let brush = PAINTS[0];

// Offline: register the service worker first and, on the very first open, let it take control before
// a model is requested – the model then goes through it once and is kept (no second download).
const swReady = (() => {
  if (!('serviceWorker' in navigator)) return Promise.resolve();
  const sw = navigator.serviceWorker;
  return sw.register('sw.js').then(() => sw.controller || new Promise(res => {
    sw.addEventListener('controllerchange', res, { once: true });
    setTimeout(res, SW_WAIT_MS); // never block the app for long
  })).catch(() => {});
})();

// After the first screen has shown: ask the service worker to cache every model in the background
// (one at a time), so all objects work offline later. Once per page load.
let prefetched = false;
function cacheAllModels() {
  if (prefetched || !('serviceWorker' in navigator)) return;
  prefetched = true;
  swReady.then(() => setTimeout(() => {
    const sw = navigator.serviceWorker.controller;
    if (sw) sw.postMessage('cache-models');
    else navigator.serviceWorker.ready.then(r => r.active?.postMessage('cache-models'));
  }, 1500));
}

function readLang() {
  try { return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'vi'; } catch (e) { return 'vi'; }
}

function setLang(l) {
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch (e) { /* private mode: just not remembered */ }
  document.documentElement.lang = l;
  $('fvi').setAttribute('aria-pressed', String(l === 'vi'));
  $('fen').setAttribute('aria-pressed', String(l === 'en'));
  for (const b of document.querySelectorAll('.tile')) {
    getConfig(b.dataset.id).then(c => b.setAttribute('aria-label', c.name?.[lang] || b.dataset.id), () => {});
  }
  if (game) game.relabel(); // a question waits: asked again in the new language
  else if (shown) show(shown); // a part is selected: show + say it again in the new language
}

function getConfig(id) {
  if (!configs.has(id)) {
    const p = fetch(`objects/${id}/config.json`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
    p.catch(() => configs.delete(id));
    configs.set(id, p);
  }
  return configs.get(id);
}

// Text for the voice: optional "say" ({vi, en} or a string for Vietnamese) when the iPad voice
// mispronounces the shown name; otherwise the shown name itself.
const spoken = (item, l) => (typeof item.say === 'string' ? (l === 'vi' ? item.say : null) : item.say?.[l]) || item[l];

// Show + speak the tapped item's name ({vi, en}); null hides it.
function show(item) {
  shown = item;
  clearTimeout(hideTimer);
  const lb = $('label');
  if (!item) { lb.classList.remove('show'); say(''); return; }
  lb.textContent = item[lang];
  lb.classList.add('show');
  say(spoken(item, lang), lang);
  hideTimer = setTimeout(() => lb.classList.remove('show'), LABEL_MS);
}

// Game question: the name with a question-mark icon, spoken as a question; stays until answered.
const ASK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 8.7a3.5 3.5 0 1 1 5.1 3.1c-1 .6-1.7 1.4-1.7 2.6v.4"/><circle cx="12" cy="18.6" r=".6" fill="currentColor"/></svg>';
function ask(q) {
  shown = null;
  clearTimeout(hideTimer);
  const lb = $('label'), icon = document.createElement('i');
  icon.className = 'ask';
  icon.innerHTML = ASK_ICON;
  lb.replaceChildren(icon, document.createTextNode(q.text));
  lb.classList.add('show');
  say(q.say, lang);
}

function setGame(on) {
  if (!on === !game) return;
  $('game').setAttribute('aria-pressed', String(on));
  if (on) {
    setPainting(false);
    if (facing) setFacing(false);
    preloadSounds(['correct', 'celebrate']);
    const cfg = configs.get(current);
    cfg?.then(c => {
      if (current == null || game) return;
      game = createGame({ viewer, cfg: c, lang: () => lang, ask, show, playSound, onEnd: () => { game = null; $('game').setAttribute('aria-pressed', 'false'); } });
    });
  } else game.stop();
}

// Fly mode (#13, solar system): the Sun flies through the Milky Way. A running game round ends.
let flying = false;
function setFly(on) {
  setGame(false);
  flying = on;
  $('fly').setAttribute('aria-pressed', String(on));
  viewer?.setFly(on);
}

// layered x-ray (body: skin → skeleton → organs): xray is then the layer number, 0 = plain view
let layers = 0;
function toggleXray(on) {
  xray = on;
  $('xray').setAttribute('aria-pressed', String(!!on));
  $('xray').dataset.layer = typeof on === 'number' ? on : on ? 1 : 0;
}

// "Build a person" (#18, body): the face button opens big round pictures – a feature (hair, eyes, nose, mouth, ears),
// then its choices (+ hair colours); a choice goes onto the head at once, flashes and says its name. Remembered.
const FACE_KEY = 'khampha.face';
let facing = false, faceCat = 'hair';
function readFace() {
  try { return { ...FACE_DEFAULT, ...JSON.parse(localStorage.getItem(FACE_KEY) || '{}') }; } catch (e) { return { ...FACE_DEFAULT }; }
}
function setFacing(on) {
  if (on) { setGame(false); setPainting(false); }
  if (on && xray) { toggleXray(layers ? 0 : false); viewer?.setXray(xray); } // the face is on the skin
  facing = on;
  $('face').setAttribute('aria-pressed', String(on));
  $('facekit').hidden = !on;
  if (on) { drawFaceKit(); viewer?.faceView(); }
}
function pickFace(choice, feature) {
  const now = viewer?.setFace(choice);
  if (!now) return;
  try { localStorage.setItem(FACE_KEY, JSON.stringify(now)); } catch (e) { /* private mode: not remembered */ }
  drawFaceKit();
  viewer.reveal(feature); // flash + name + voice, like a tap
}
function faceButton(img, label, pressed, onTap) {
  const b = document.createElement('button');
  b.setAttribute('aria-label', label);
  b.setAttribute('aria-pressed', String(pressed));
  if (img) { const i = document.createElement('img'); i.src = img; i.alt = ''; i.draggable = false; b.append(i); }
  b.addEventListener('click', e => { e.stopPropagation(); onTap(); });
  return b;
}
function drawFaceKit() {
  const now = viewer?.face() || readFace(), dir = 'objects/body/face/';
  $('facecats').replaceChildren(...Object.keys(FACE_OPTIONS).map(f => faceButton(`${dir}cat-${f}.jpg`, f, f === faceCat, () => { faceCat = f; drawFaceKit(); })));
  $('faceopts').replaceChildren(...FACE_OPTIONS[faceCat].map(o => faceButton(`${dir}${faceCat}-${o}.jpg`, o, now[faceCat] === o, () => pickFace({ [faceCat]: o }, faceCat))));
  const tints = faceCat === 'hair' && now.hair !== 'bald';
  $('facetints').hidden = !tints;
  if (tints) $('facetints').replaceChildren(...HAIR_COLORS.map(c => { const b = faceButton(null, c, now.color === c, () => pickFace({ color: c }, 'hair')); b.style.setProperty('--c', c); return b; }));
}

function setPainting(on) {
  if (on) { setGame(false); if (facing) setFacing(false); }
  painting = on;
  $('paint').setAttribute('aria-pressed', String(on));
  $('swatches').hidden = !on;
  show(null);
  viewer?.setBrush(on ? brush : null);
}

function buildSwatches() {
  const box = $('swatches');
  const pick = (b, c) => {
    brush = c;
    for (const x of box.children) x.setAttribute('aria-pressed', String(x === b));
    if (painting) viewer?.setBrush(c);
  };
  for (const c of PAINTS) {
    const b = document.createElement('button');
    b.style.setProperty('--c', c);
    b.setAttribute('aria-label', c);
    b.setAttribute('aria-pressed', String(c === brush));
    b.addEventListener('click', () => pick(b, c));
    box.append(b);
  }
  const r = document.createElement('button');
  r.className = 'reset';
  r.setAttribute('aria-label', 'Màu gốc');
  r.setAttribute('aria-pressed', 'false');
  r.innerHTML = '<svg viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 15a8.5 8.5 0 1 0 2.6-6.1"/><path d="M5.5 4.5v5.6h5.6"/></svg>';
  // tap: the brush puts parts back to their own colour · long press: the whole object back to its own colours
  let timer = 0, long = false, t0 = 0;
  const wipe = () => {
    long = true;
    viewer?.paintClear();
    r.classList.remove('done'); void r.offsetWidth; r.classList.add('done');
  };
  r.addEventListener('pointerdown', () => { long = false; t0 = performance.now(); timer = setTimeout(wipe, LONG_MS); });
  // a busy frame can hold the timer back: the time held down decides as well
  r.addEventListener('pointerup', () => { clearTimeout(timer); if (!long && performance.now() - t0 >= LONG_MS) wipe(); });
  r.addEventListener('pointerleave', () => clearTimeout(timer));
  r.addEventListener('pointercancel', () => clearTimeout(timer));
  r.addEventListener('contextmenu', e => e.preventDefault());
  r.addEventListener('click', () => { if (!long) pick(r, 'reset'); });
  box.append(r);
}

function setProgress(f) {
  $('loadbar').style.width = Math.round(Math.min(1, f) * 100) + '%';
}

function showHome() {
  passed.clear(); // back home: opened locked objects are locked again
  setGame(false);
  flying = false;
  $('fly').setAttribute('aria-pressed', 'false');
  current = null;
  cancelSounds();
  setPainting(false);
  setFacing(false);
  viewer?.close();
  $('credit').classList.remove('show');
  $('obj').hidden = true;
  $('home').hidden = false;
  cacheAllModels();
}

async function openObject(id) {
  setGame(false);
  flying = false; // the viewer starts every object in its normal view
  $('fly').setAttribute('aria-pressed', 'false');
  current = id;
  show(null);
  $('credit').classList.remove('show');
  $('home').hidden = true;
  $('obj').hidden = false;
  const load = $('load');
  load.hidden = false;
  load.classList.remove('err');
  setProgress(0);
  delete document.body.dataset.ready;
  try {
    const cfg = await getConfig(id);
    preloadSounds(soundsOf(cfg)); // decoded before the first tap
    $('credit').textContent = cfg.credit || '';
    $('obj').style.background = cfg.space?.color || ''; // a dark sky, where the object has one
    $('xray').hidden = !cfg.xray; // no x-ray for this object: no eye button
    $('paint').hidden = cfg.paint === false; // no paint mode for this object (solar system)
    $('fly').hidden = !cfg.fly; // fly mode only where the object has one (solar system)
    $('face').hidden = !cfg.face; // build a person: only the human body
    setPainting(false);
    setFacing(false);
    viewer ??= createViewer($('stage'), { onPick: show, onProgress: setProgress, onSound: playSound });
    layers = cfg.xray?.layers?.length || 0;
    if (cfg.xray?.variant || layers) toggleXray(layers ? 0 : false); // outside first, whatever the last object showed
    else if (typeof xray === 'number') toggleXray(xray > 0);
    viewer.setXray(xray);
    await swReady;
    await viewer.open(id, `objects/${id}/`, cfg);
    if (current !== id) { if (!current) viewer.close(); return; }
    if (cfg.face) viewer.setFace(readFace()); // the face the child made last time
    load.hidden = true;
    document.body.dataset.ready = id; // used by the tests in tools/
    cacheAllModels(); // opened straight on an object: the others are cached after it has shown
  } catch (e) {
    load.classList.add('err');
  }
}

function route() {
  const id = location.hash.slice(1);
  if (OBJECTS.includes(id) && isLocked(id)) { showHome(); openPin(id); return; }
  if (OBJECTS.includes(id)) openObject(id); else showHome();
}

// --- parent keypad: lock icon, 4 dots, digits 0–9 + delete; no words, no sound -------------------------------
let pinFor = null, pinDigits = '';
async function sha256(text) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function drawPin() { [...$('pindots').children].forEach((d, i) => d.classList.toggle('on', i < pinDigits.length)); }
function openPin(id) { pinFor = id; pinDigits = ''; drawPin(); $('pin').hidden = false; }
function closePin() { pinFor = null; pinDigits = ''; $('pin').hidden = true; }
async function pinKey(k) {
  if (!pinFor) return;
  if (k === 'del') pinDigits = pinDigits.slice(0, -1);
  else if (pinDigits.length < 4) pinDigits += k;
  drawPin();
  if (pinDigits.length < 4) return;
  const id = pinFor, ok = crypto.subtle && (await sha256(pinDigits)) === PARENT_HASH;
  if (ok) { passed.add(id); closePin(); if (location.hash === '#' + id) route(); else location.hash = '#' + id; return; }
  const dots = $('pindots'); // wrong: the dots shake and clear
  dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
  setTimeout(() => { pinDigits = ''; drawPin(); }, 450);
}
function buildPin() {
  const keys = $('pinkeys');
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']) {
    const b = document.createElement('button');
    if (!k) { b.style.visibility = 'hidden'; b.tabIndex = -1; }
    else if (k === 'del') { b.dataset.k = 'del'; b.setAttribute('aria-label', '⌫'); b.innerHTML = '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6h13a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H10l-7-8z"/><path d="m13.5 10.5 7 7m0-7-7 7"/></svg>'; }
    else { b.dataset.k = k; b.textContent = k; }
    if (k) b.addEventListener('click', e => { e.stopPropagation(); pinKey(k); });
    keys.append(b);
  }
  $('pin').addEventListener('click', e => { if (e.target === $('pin')) closePin(); }); // tap outside: close
}

function buildHome() {
  const grid = $('grid');
  for (const id of OBJECTS) {
    const b = document.createElement('button');
    b.className = 'tile';
    b.dataset.id = id;
    const img = document.createElement('img');
    img.src = `objects/${id}/thumb.png`;
    img.alt = '';
    img.draggable = false;
    b.append(img);
    if (!OPEN.includes(id)) {
      b.classList.toggle('locked', isLocked(id));
      const lock = document.createElement('span');
      lock.className = 'lock';
      lock.hidden = !isLocked(id);
      lock.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>';
      b.append(lock);
    }
    b.addEventListener('click', () => { if (isLocked(id)) openPin(id); else location.hash = '#' + id; });
    grid.append(b);
  }
}

buildHome();
buildPin();
buildSwatches();
setLang(lang);
initSpeech();
initSound();
try { document.fonts.load('900 1em Nunito', 'Aa Đèn'); } catch (e) { /* ignore */ }

$('fvi').addEventListener('click', () => setLang('vi'));
$('fen').addEventListener('click', () => setLang('en'));
$('back').addEventListener('click', () => { location.hash = '#home'; });
$('fit').addEventListener('click', () => viewer?.fitAll());
$('xray').addEventListener('click', () => {
  setGame(false); // what can be asked changes with the inside: the round ends
  if (facing) setFacing(false);
  toggleXray(layers ? (xray + 1) % layers : !xray);
  viewer?.setXray(xray);
});
$('paint').addEventListener('click', () => setPainting(!painting));
$('face').addEventListener('click', () => { if (document.body.dataset.ready) setFacing(!facing); });
$('fly').addEventListener('click', () => { if (document.body.dataset.ready) setFly(!flying); });
$('game').addEventListener('click', () => { if (document.body.dataset.ready) setGame(!game); });
$('info').addEventListener('click', () => $('credit').classList.toggle('show'));
addEventListener('hashchange', route);
route();

window.KhamPha = { get viewer() { return viewer; }, get game() { return game; }, sounds: soundLog }; // for tools/test*.mjs

