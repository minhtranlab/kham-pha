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
 "parts":[{"id":"door","vi":"Cửa xe","en":"Door","match":["^BodyDoor"],"unit":"Door([RL])",
           "action":{"type":"glow"},
           "children":[{"id":"handle","vi":"Tay nắm cửa","en":"Door handle","match":["Handle"]}]},
          {"id":"head","vi":"Đầu","en":"Head","regions":[{"sphere":[0,1.2,0.4,0.3]},{"box":[x1,y1,z1,x2,y2,z2]}]}],
 "ignore":["^Interior"], "hide":["License"], "xray":{"ghost":["body","door"]},
 "view":{"dir":[1,0.42,1.15],"distance":0.8,"targetY":0.42}}
```
- `match`: regexes on node names. From the tapped mesh upwards, the nearest named node decides: `hide` → `parts` in order (first wins) → `ignore` (not tappable).
- `unit` (optional regex): splits a part into pieces that glow/zoom separately (each left/right door); capture group 1 = piece key.
- `children`: second tap on the selected piece names the sub-piece (`match` or `regions`).
- `regions`: tap zones in the model's own coordinates, for one-piece models (scans). Checked before `match`.
- `action.type`: glow now; open, spin, blink, press, steer, swing, shake come in ticket #2 (they glow until then).
- `xray.ghost`: part ids that turn see-through with the eye button. `view` is optional.

## Tests
`source "<…>/_cong-cu/pw-env.sh"` then `node tools/test.mjs [--url https://minhtranlab.github.io/kham-pha/] [--out folder]`.
