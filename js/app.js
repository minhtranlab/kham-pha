// js/app.js – navigation (#home, #<object id>), flags + remembered language, buttons, name pill.
import { createViewer } from './viewer.js';
import { initSpeech, say } from './speech.js';

// Objects on the home screen, in order. A new object = folder objects/<id>/ + its id here
// (then run `node tools/update-sw.mjs` so it is cached for offline use).
const OBJECTS = ['car', 'rover', 'dino', 'solar'];

const LANG_KEY = 'khampha.lang';
const SW_WAIT_MS = 6000;
const LABEL_MS = 4500;
const $ = id => document.getElementById(id);
const configs = new Map();
let lang = readLang();
let viewer = null, current = null, shown = null, hideTimer = 0, xray = false;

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
  if (shown) show(shown); // a part is selected: show + say it again in the new language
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

function toggleXray(on) {
  xray = on;
  $('xray').setAttribute('aria-pressed', String(on));
}

function setProgress(f) {
  $('loadbar').style.width = Math.round(Math.min(1, f) * 100) + '%';
}

function showHome() {
  current = null;
  show(null);
  viewer?.close();
  $('credit').classList.remove('show');
  $('obj').hidden = true;
  $('home').hidden = false;
  cacheAllModels();
}

async function openObject(id) {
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
    $('credit').textContent = cfg.credit || '';
    $('obj').style.background = cfg.space?.color || ''; // a dark sky, where the object has one
    $('xray').hidden = !cfg.xray; // no x-ray for this object: no eye button
    viewer ??= createViewer($('stage'), { onPick: show, onProgress: setProgress });
    if (cfg.xray?.variant) toggleXray(false); // outside first, whatever the last object showed
    viewer.setXray(xray);
    await swReady;
    await viewer.open(id, `objects/${id}/`, cfg);
    if (current !== id) { if (!current) viewer.close(); return; }
    load.hidden = true;
    document.body.dataset.ready = id; // used by the tests in tools/
    cacheAllModels(); // opened straight on an object: the others are cached after it has shown
  } catch (e) {
    load.classList.add('err');
  }
}

function route() {
  const id = location.hash.slice(1);
  if (OBJECTS.includes(id)) openObject(id); else showHome();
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
    b.addEventListener('click', () => { location.hash = '#' + id; });
    grid.append(b);
  }
}

buildHome();
setLang(lang);
initSpeech();
try { document.fonts.load('900 1em Nunito', 'Aa Đèn'); } catch (e) { /* ignore */ }

$('fvi').addEventListener('click', () => setLang('vi'));
$('fen').addEventListener('click', () => setLang('en'));
$('back').addEventListener('click', () => { location.hash = '#home'; });
$('fit').addEventListener('click', () => viewer?.fitAll());
$('xray').addEventListener('click', () => {
  toggleXray(!xray);
  viewer?.setXray(xray);
});
$('info').addEventListener('click', () => $('credit').classList.toggle('show'));
addEventListener('hashchange', route);
route();

window.KhamPha = { get viewer() { return viewer; } }; // for tools/test.mjs

