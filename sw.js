// sw.js – offline. The app shell (code, three.js, fonts, configs, pictures) is precached at install;
// 3D models are NOT: the page's own request for a model goes through here once and is kept
// (cache-first), so a model is downloaded only once and still works offline afterwards.
// FILES, MODELS and VERSION are rewritten by `node tools/update-sw.mjs` (VERSION = hash of all
// files): any change gives a new shell cache; a model is fetched again only if its own hash changed.
const VERSION = 'b1b7ecca72';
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
  'objects/car/thumb.png',
  'objects/rover/config.json',
  'objects/rover/thumb.png',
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
const MODELS = {
  'objects/car/model.glb': '0c236f6dc7',
  'objects/rover/model.glb': '591a376df4',
};
const CACHE = 'kham-pha-' + VERSION;
const MODEL_CACHE = 'kham-pha-models';
const scoped = p => new URL(p, self.registration.scope).href;
const modelKey = p => scoped(p) + '?v=' + MODELS[p];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('kham-pha-') && k !== CACHE && k !== MODEL_CACHE).map(k => caches.delete(k)));
    const mc = await caches.open(MODEL_CACHE); // drop models whose file changed
    const keep = new Set(Object.keys(MODELS).map(modelKey));
    await Promise.all((await mc.keys()).filter(r => !keep.has(r.url)).map(r => mc.delete(r)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const path = url.href.slice(self.registration.scope.length).split(/[?#]/)[0];
  if (MODELS[path]) {
    e.respondWith((async () => {
      const mc = await caches.open(MODEL_CACHE);
      const hit = await mc.match(modelKey(path));
      if (hit) return hit;
      const res = await fetch(req);
      // keep a copy in the background; the page gets the stream at once (its loading bar moves)
      if (res.status === 200 && res.type === 'basic') e.waitUntil(mc.put(modelKey(path), res.clone()));
      return res;
    })());
    return;
  }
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
