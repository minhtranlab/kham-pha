// sw.js – offline: precache every file on first open, then serve cache-first.
// The list and VERSION are rewritten by `node tools/update-sw.mjs` (VERSION = hash of all files),
// so any change to any file gives a new cache and the old one is deleted.
const VERSION = 'f38794272d';
const FILES = [
  './',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'index.html',
  'js/actions.js',
  'js/app.js',
  'js/speech.js',
  'js/viewer.js',
  'manifest.webmanifest',
  'objects/car/config.json',
  'objects/car/model.glb',
  'objects/car/thumb.png',
  'vendor/fonts/nunito-latin-900-normal.woff2',
  'vendor/fonts/nunito-vietnamese-900-normal.woff2',
  'vendor/fonts/nunito.css',
  'vendor/three/build/three.module.min.js',
  'vendor/three/examples/jsm/controls/OrbitControls.js',
  'vendor/three/examples/jsm/environments/RoomEnvironment.js',
  'vendor/three/examples/jsm/libs/meshopt_decoder.module.js',
  'vendor/three/examples/jsm/loaders/GLTFLoader.js',
  'vendor/three/examples/jsm/utils/BufferGeometryUtils.js',
];
const CACHE = 'kham-pha-' + VERSION;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('kham-pha-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('./') : undefined);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  })());
});
