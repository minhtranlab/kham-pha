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
 "textures":{"<material>":"file.png"},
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
- `children`: second tap on a sub-piece of the selected piece names it (glow only, no movement). `"still":true` on a child: it does not move with the part's action (gauge panel behind a steering wheel).
- `say` (optional, on a part or child): text for the voice when the iPad mispronounces the shown name, `{"vi":"Nắp ca pô"}` (a plain string = Vietnamese). `vi`/`en` stay the text shown.
- `next` (optional): the part a child usually taps next on this one (mast → camera head); only used by the tests.
- `regions`: tap zones in the model's own coordinates, for one-piece models (scans). Checked before `match`.
- `view` (optional, on a part or child): camera preset for a good look at it, `{"dir":[x,y,z],"distance":1}` – direction from the part to the camera (model axes) and × the distance that frames the part (it then spans about half the screen). First tap on a part: the camera glides calmly (1.2 s) to this view, or without a preset frames the part from the current direction (coming round to its side when it is on the far side), then the child has full control. No move when the part is already well framed (centre in the middle 50 % of the screen and big enough). Second tap on a sub-piece: only comes closer when it is too small on screen. Empty space: deselect, the camera stays; the fit button flies back to the object's `view`.
- `pose` (object level): `[{"clips":"<regex on clip names>","at":3}]` – the model's own animation set at that time becomes the rest pose (rover: camera mast upright). `resize`: `[{"node":"<regex>","scale":2,"shift":[x,y,z]}]` – a node scaled about its bottom centre (stays on the floor), then moved (Ingenuity ×2 beside the rover).
- `action`: what the part does on the first tap (name + voice always happen). Every tapped part or child (moving parts too) flashes amber briefly – fade in 0.2 s, hold 1.2 s, fade out 0.5 s – then looks normal again while it stays selected (an amber overlay that shows on every material, glass, metal and skinned meshes too). `"flash": false` (object level): no amber at all. `"glide": false` (object level): a tap never moves the camera (the child zooms by hand). Types `open` `fold` `press` `swing` `spin` `steer` `turn` `shake` `bounce` `lift` `lightOn` `blink` `pulse` `clip` (the model's own animation) `group`; pivots (`pivot:"node"`), axes (`local`), `skip`, `delay`, `with` and `sub` are described at the top of `js/actions.js`. Every movement ends exactly at the start pose; a second tap while it moves does not restart it.
- `action.nodes`: move these nodes instead of the part's own meshes – the bones of a skinned model (`"^b_tail[2-9]$"` with `"pivot":"node"` bends a tail; `$1` = the piece of the unit, `leg:L` → `L`). `morph`: a morph target swells in and out (breathing).
- `glow` (on a part): regex on mesh names that glow with it (skin → the whole body).
- `dim` (on a part): its lights look off at rest (emissive × dim), so `lightOn` / `blink` are clearly visible.
- `textures`: replace a material's colour texture with a file next to the model (made-up licence plate).
- `xray.ghost`: part ids that turn see-through (one light ghost material) with the eye button; `xray.nodes`: more nodes to ghost. With x-ray on, a tap goes through ghosted parts to the first solid part behind. No `xray` → no eye button for that object.
- `xray.variant`: `{"model":"skeleton.glb","parts":[…]}` – instead of ghosting, the eye button cross-fades to a second model with its own part list (dinosaur → skeleton). It must be built in the same coordinates as `model` (same place and size); it shares its floor shadow and home view. Always opens on the outside.
- `view` is optional.
- Travelling parts (solar system): `orbits`: `[{"node":"^earth_orbit$","period":110}]` – nodes that turn all the time about their own y axis (seconds per round). Tapping a part that travels stops them all until it is deselected (`keep`: never stops, a body turning about itself; `free`: a moon, stops only when it is the tapped one; `boost`: faster while its sub-piece is selected; `face`: turns until that node looks at the camera). The camera travels along with the body tapped last. `view` on a part may be `{"toward":"^sun$","angle":48,"up":0.28}` (seen from the lit side; `min` = size on screen that counts as already framed).
- Look of one object: `space` `{color, stars}` (dark sky), `lights` `{environment, sun, lamp:{node,intensity}}`, `halos` (soft glare around a node), `guides` (thin lines that fade close up), `shadow:false`, `zoom` `{near,min,max,context}`, `tapPad` (px: a tap that hits nothing takes the part around the finger), `thumb` (own picture for the home tile), `shaped` on a part or child (amber in the shape of its texture: clouds, rings).
- Node names: three.js removes `.` and turns spaces into `_` (`arm.003` → `arm003`), so `match` regexes use the cleaned names; clip names in `clip.clips` keep their dots.

## Offline
`sw.js` precaches the app shell at install. Models are cached the first time the page requests them (cache-first, keyed by the model's own hash), so a model is downloaded once; the page waits (≤ 6 s) for the service worker to take control before requesting a model. `node tools/update-sw.mjs` rewrites the file list, model hashes and version.

## Model scripts (need GT_DIR = a folder with @gltf-transform, meshoptimizer, draco3dgltf, sharp; default `../research/tools`)
`tools/fix-car.mjs` (car: plate texture in the file, logos out, front wheels straight) · `tools/build-rover.mjs` (NASA Perseverance + Ingenuity → `objects/rover/model.glb`) · `tools/make-icons.mjs` (app icons from `tools/icon-A.png`) · `tools/look.mjs <id> out.png '<shots>'` (debug render sheet: colour nodes, tap, take pictures) · `tools/parts-info.mjs <id>` (each part's centre and size, for choosing `view` presets).
· `tools/build-dino.mjs <folder with the 2 downloads>` (one-piece skinned models → named parts on the same bones + skeleton in the same place) · `tools/build-solar.mjs <folder with the textures>` (spheres, tilts, orbits → `objects/solar/model.glb`)

## Tests
`source "<…>/_cong-cu/pw-env.sh"` then `node tools/test.mjs [--obj car|rover|dino|solar] [--inside: the eye-button model] [--url https://minhtranlab.github.io/kham-pha/] [--out folder] [--quick] [--only first,names,moves,special,camera,swap,orbits,xray,offline,prefetch]`.
- #9: every orbit may carry `incline`: `[degrees, node degrees]` – its plane tilted about a horizontal line (`guide`: the path nodes tilted with it), and `steady`: nodes below it that keep their direction in space (a planet's tilted axis). With every orbit `keep`, nothing ever stops.
- #10 paint mode: the palette button (no text) opens a column of colours + "back to original". With a colour chosen a tap paints the tapped piece (a second tap on the same piece paints the sub-piece under the finger), says its name, and nothing moves, flashes or glides. The painted colour keeps the material's texture detail, roughness, metalness and lights (brightness relative to the material's average × the colour, a shader patch added the first time a material is painted); glass gets a light tint only. Kept per object side in localStorage (`khampha.paint.<id>` / `khampha.paint.<id>~inside`). Long press on "back to original": the whole object. `"paint": false` on the object (solar system: no palette button) or on a part / child (named, not painted).
- #11 sounds: `"sound"` on a part or child – `"horn"`, or `{"name":"door","at":3.15}` / `{"name":"servo","at":[0.4,4.6]}` (seconds after the tap, one or more starts), `"gain"` optional. Names → files in `sounds/sounds.json` (`{"horn":{"file":"horn.mp3","gain":1}}`); short recorded MP3s in `sounds/` (precached for offline). A part's sound starts with its movement (not again while it still moves); a child's on its second tap; the same sound never piles up; paint mode is silent. Web Audio, unlocked on the first touch (iOS). Candidates + listening page: `research/sounds/nghe-thu.html` on the Mac (A = in the app). Test: `node tools/test-sound.mjs`.
- #12 game "… ở đâu?": the magnifier button (no text) on every object starts a round of 5 (`js/game.js`). The camera flies to the whole object, then each question picks a part the child can tap in the current view (`viewer.gameParts()`: on screen, big enough, really hit by a tap; sub-pieces never; with x-ray on, what lies inside), speaks "<name> ở đâu?" / "Where is the …?" and shows the name with a question-mark icon. Right part: its usual movement + flash + name + sound, and `correct`. Wrong part: nothing happens to it, no sound; the right part blinks softly twice (white where the object has `"flash": false`) and the question is asked again; a second miss shows the right part (flash + name) and goes on. After 5: the `game.cheer` parts move together, warm motes burst around the view, `celebrate` plays, then explore mode is back. Config: `"game": false` on a part leaves it out, `"ask": {"en": "Where is Jupiter?"}` replaces a question, `"game": {"cheer": [part ids]}` on the object. The eye button, the palette, home or another object end a round. Test: `node tools/test-game.mjs`.
- #13 fly mode (solar system): a button (no text, a Sun with a wavy trail) shown only where the config has `fly`. On: the orbit plane turns (about the `pivot` node) so the way the Sun flies (`toward`) is `angle` degrees off it, the Sun flies at `pace` units/s, orbits run `speed` × faster, every `trails` node (`{node, color, period}` or `{node, color, life}`; `width` px) draws a thin soft additive ribbon in the Sun's frame – a helix – that fades after `turns` rounds (at most `maxLife` s, `points` points per trail); `dust` faint stars in a box of `dustBox` × the object's radius drift past; the round paths fade out; the camera glides to `view` `{dir, distance, lead}` and the child keeps full control. Taps as always (name + voice). The fit button and the game keep the fly view; switching fly ends a game round. Off (or home): normal view, trails gone. `"game": {"minPx": 5}`: small travelling bodies (Mercury, Moon) can be asked when at least that many px in radius and a tap on their middle really takes them. Test: `node tools/test-fly.mjs`.
