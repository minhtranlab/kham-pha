# Khám phá

iPad web app (PWA) for a 5-year-old: tap parts of realistic 3D objects to see and hear their names (Vietnamese / English).
Live: https://minhtranlab.github.io/kham-pha/ · Plain static files, no build step, works offline after the first open.

## Files
`index.html` (screens + styles) · `js/app.js` (navigation, flags, language) · `js/viewer.js` (shared 3D core, knows no object names) ·
`js/actions.js` (what a tapped part does) · `js/speech.js` · `sw.js` (offline cache) · `objects/<id>/` (config.json, model.glb, thumb.png) ·
`vendor/` (three.js r169, Nunito 900) · `tools/` (not used by the app).

## Add an object
1. Make `objects/<id>/` with `model.glb` (compress: see below), `config.json` and `thumb.png`.
2. Add `'<id>'` to `OBJECTS` in `js/app.js`.
3. `node tools/render-images.mjs <id>` → writes `thumb.png` (needs Playwright, see `tools/pw.mjs`).
4. Add the model's licence to `CREDITS.md` and `credit` in config.json.
5. `node tools/update-sw.mjs` (refreshes the offline file list + cache version), test, commit.

Compress a model: `npx @gltf-transform/cli dedup in.glb a.glb && npx @gltf-transform/cli resize a.glb b.glb --width 2048 --height 2048 && npx @gltf-transform/cli webp b.glb c.glb --quality 88 && npx @gltf-transform/cli meshopt c.glb model.glb` (node names are kept).

## config.json
```json
{"id":"car", "name":{"vi":"Ô tô","en":"Car"}, "model":"model.glb", "credit":"…",
 "textures":{"License":"plate.png"},
 "parts":[{"id":"door","vi":"Cửa xe","en":"Door","match":["^BodyDoor"],"unit":"Door([RL])",
           "action":{"type":"open","axis":"y","hinge":{"z":"max","x":"outer"},"dir":"out","angle":60},
           "children":[{"id":"handle","vi":"Tay nắm cửa","en":"Door handle","match":["Handle"]},
                       {"id":"tire","vi":"Lốp xe","en":"Tire","material":["^Tire"]}]},
          {"id":"pedal","vi":"Chân ga","en":"Accelerator pedal","match":["^Pedal"],
           "action":{"type":"press","axis":"x","hinge":{"y":"max"},"dir":"+z","with":[{"units":"^wheel:"}]}},
          {"id":"head","vi":"Đầu","en":"Head","regions":[{"sphere":[0,1.2,0.4,0.3]},{"box":[x1,y1,z1,x2,y2,z2]}]}],
 "ignore":["^Interior"], "hide":["Logo"], "xray":{"ghost":["body","door"],"nodes":["^InteriorCage$"]},
 "view":{"dir":[1,0.42,1.15],"distance":0.8,"targetY":0.42}}
```
- `match`: regexes on node names. From the tapped mesh upwards, the nearest named node decides: `hide` → `parts` in order (first wins) → `ignore` (not tappable, taps pass through it). `material`: regexes on the mesh's material name (for unnamed meshes).
- `unit` (optional regex): splits a part into pieces that glow/zoom/move separately (each left/right door); capture group 1 = piece key, so unit keys look like `door:L`.
- `children`: second tap on a sub-piece of the selected piece names it (glow only, no movement).
- `regions`: tap zones in the model's own coordinates, for one-piece models (scans). Checked before `match`.
- `action`: what the part does on the first tap (glow + zoom + name always happen). Types `open` `fold` `press` `swing` `spin` `steer` `shake` `lightOn` `blink`; pivots, axes and links are described at the top of `js/actions.js`. Every movement ends exactly at the start pose; a second tap while it moves does not restart it.
- `dim` (on a part): its lights look off at rest (emissive × dim), so `lightOn` / `blink` are clearly visible.
- `textures`: replace a material's colour texture with a file next to the model (made-up licence plate).
- `xray.ghost`: part ids that turn see-through (one light ghost material) with the eye button; `xray.nodes`: more nodes to ghost. With x-ray on, a tap goes through ghosted parts to the first solid part behind. `view` is optional.

## Offline
`sw.js` precaches the app shell at install. Models are cached the first time the page requests them (cache-first, keyed by the model's own hash), so a model is downloaded once; the page waits (≤ 6 s) for the service worker to take control before requesting a model. `node tools/update-sw.mjs` rewrites the file list, model hashes and version.

## Tests
`source "<…>/_cong-cu/pw-env.sh"` then `node tools/test.mjs [--url https://minhtranlab.github.io/kham-pha/] [--out folder]`.
