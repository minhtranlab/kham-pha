// sw.js – offline. The app shell (code, three.js, fonts, configs, pictures) is precached at install.
// 3D models are cached cache-first, each downloaded only once: when the page asks for one (opening an
// object: the page gets the stream at once, so its loading bar moves) or, after the home screen has shown,
// all of them one after the other in the background (message "cache-models"), so the whole app works
// offline after the first open on wifi. A model already being downloaded is never fetched a second time.
// FILES, MODELS and VERSION are rewritten by `node tools/update-sw.mjs` (VERSION = hash of all
// files): any change gives a new shell cache; a model is fetched again only if its own hash changed.
const VERSION = '1acb8f6424';
const FILES = [
  './',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'index.html',
  'js/actions.js',
  'js/app.js',
  'js/face.js',
  'js/game.js',
  'js/sound.js',
  'js/speech.js',
  'js/viewer.js',
  'manifest.webmanifest',
  'objects/body/config.json',
  'objects/body/face/cat-ears.jpg',
  'objects/body/face/cat-eyes.jpg',
  'objects/body/face/cat-hair.jpg',
  'objects/body/face/cat-mouth.jpg',
  'objects/body/face/cat-nose.jpg',
  'objects/body/face/ears-big.jpg',
  'objects/body/face/ears-normal.jpg',
  'objects/body/face/ears-small.jpg',
  'objects/body/face/eyes-almond.jpg',
  'objects/body/face/eyes-happy.jpg',
  'objects/body/face/eyes-lashes.jpg',
  'objects/body/face/eyes-round.jpg',
  'objects/body/face/hair-bald.jpg',
  'objects/body/face/hair-curly.jpg',
  'objects/body/face/hair-long.jpg',
  'objects/body/face/hair-ponytail.jpg',
  'objects/body/face/hair-short.jpg',
  'objects/body/face/mouth-big.jpg',
  'objects/body/face/mouth-calm.jpg',
  'objects/body/face/mouth-grin.jpg',
  'objects/body/face/mouth-smile.jpg',
  'objects/body/face/nose-button.jpg',
  'objects/body/face/nose-straight.jpg',
  'objects/body/face/nose-wide.jpg',
  'objects/body/thumb.png',
  'objects/car/config.json',
  'objects/car/thumb.png',
  'objects/dino/config.json',
  'objects/dino/thumb.png',
  'objects/firetruck/config.json',
  'objects/firetruck/thumb.png',
  'objects/rover/config.json',
  'objects/rover/thumb.png',
  'objects/shuttle/config.json',
  'objects/shuttle/thumb.png',
  'objects/solar/config.json',
  'objects/solar/thumb.png',
  'sounds/airhorn.mp3',
  'sounds/breath.mp3',
  'sounds/celebrate.mp3',
  'sounds/correct.mp3',
  'sounds/door.mp3',
  'sounds/engine.mp3',
  'sounds/gravel.mp3',
  'sounds/heartbeat.mp3',
  'sounds/horn.mp3',
  'sounds/hydraulic.mp3',
  'sounds/launch.mp3',
  'sounds/roar.mp3',
  'sounds/rotor.mp3',
  'sounds/separate.mp3',
  'sounds/servo.mp3',
  'sounds/siren.mp3',
  'sounds/sounds.json',
  'sounds/step.mp3',
  'sounds/swish.mp3',
  'sounds/tick.mp3',
  'sounds/water.mp3',
  'sounds/wiper.mp3',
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
  'objects/body/model.glb': '0818efe96a',
  'objects/car/model.glb': '0c236f6dc7',
  'objects/dino/model.glb': '62d0a59e30',
  'objects/dino/skeleton.glb': '372c2903b5',
  'objects/firetruck/model.glb': '3665965159',
  'objects/rover/model.glb': '591a376df4',
  'objects/shuttle/model.glb': '2c6f0ff265',
  'objects/solar/model.glb': '282b142ba6',
};
const CACHE = 'kham-pha-' + VERSION;
const MODEL_CACHE = 'kham-pha-models';
const scoped = p => new URL(p, self.registration.scope).href;
const modelKey = p => scoped(p) + '?v=' + MODELS[p];
const loading = new Map(); // model path → promise: the download running now (page or background)

// Background: every model not cached yet, one at a time.
async function cacheModels() {
  const mc = await caches.open(MODEL_CACHE);
  for (const p of Object.keys(MODELS)) {
    try {
      if (await mc.match(modelKey(p))) continue;
      if (!loading.has(p)) {
        const job = fetch(scoped(p), { cache: 'no-cache' }).then(res => (res.ok ? mc.put(modelKey(p), res) : null)).finally(() => loading.delete(p));
        loading.set(p, job);
      }
      await loading.get(p);
    } catch (e) { /* offline or failed: tried again at the next open */ }
  }
}
self.addEventListener('message', e => { if (e.data === 'cache-models') e.waitUntil(cacheModels()); });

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
      if (loading.has(path)) { // the background download of this model is running: wait for it
        await loading.get(path).catch(() => {});
        const done = await mc.match(modelKey(path));
        if (done) return done;
      }
      const res = await fetch(req);
      // keep a copy in the background; the page gets the stream at once (its loading bar moves)
      if (res.status === 200 && res.type === 'basic') {
        const job = mc.put(modelKey(path), res.clone()).finally(() => loading.delete(path));
        loading.set(path, job);
        e.waitUntil(job);
      }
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
