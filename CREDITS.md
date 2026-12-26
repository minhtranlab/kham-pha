# Credits

## 3D models
- **Car** (`objects/car/model.glb`): “Car Concept” by Eric Chadwick, Darmstadt Graphics Group, based on a CC0 model by Unity Fan.
  From Khronos glTF Sample Assets (https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept).
  Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
  Changes: compressed with gltf-transform (WebP textures ≤ 2048 px, meshopt geometry); the licence plate's Khronos-logo texture is removed from the file and replaced by a plate drawn for this app (`tools/car-plate.png`: plain plate, made-up number, no logo); the front wheels are turned straight; head/tail/turn lights and parts move or light up in the app.
  `objects/car/thumb.png` and `icons/*.png` are renders of this model.

- **Mars rover** (`objects/rover/model.glb`): “Mars 2020 Perseverance Rover” and “Ingenuity Mars Helicopter” 3D models,
  credit **NASA/JPL-Caltech**, from NASA 3D Resources (https://science.nasa.gov/3d-resources/mars-2020-perseverance-rover/,
  https://science.nasa.gov/3d-resources/ingenuity-mars-helicopter/, https://github.com/nasa/NASA-3D-Resources).
  NASA material is not copyrighted in the US; its use here does not mean NASA endorses this app.
  Changes (`tools/build-rover.mjs`): both models in one file, Ingenuity on the ground beside the rover (real size), the six fused
  wheels split into six pieces, only the NASA animations the app plays kept (mast, arm), Draco → meshopt, WebP textures.
  The rover's own paint carries the NASA insignia, the JPL logo and the name “Perseverance”, as on the real rover; no logo was added.
  `objects/rover/thumb.png` is a render of this model.

- **Dinosaur, living** (`objects/dino/model.glb`): this work is based on “Triceratops Horridus”
  (https://sketchfab.com/3d-models/triceratops-horridus-cb7bad2c70dc4748a9c58ef9db5fce5e) by **IagoMendez**
  (https://sketchfab.com/IagoMendez), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
  Changes (`tools/build-dino.mjs`): fewer triangles, cut into named body parts on the same bones, WebP textures, meshopt;
  new eyeballs (drawn for this app), a breathing shape for the belly; parts move or light up in the app.
  `objects/dino/thumb.png` is a render of this model.
- **Dinosaur, skeleton** (`objects/dino/skeleton.glb`): “Animated triceratops skeleton”
  (https://sketchfab.com/3d-models/animated-triceratops-skeleton-06cb55f941d94dc8b95ac46f92d89e7c) by **Zacxophone**
  (https://sketchfab.com/Zacxophone), CC0 1.0. Changes: posed standing, cut into named bones, only the “Roar” clip kept, compressed.

- **Solar system** (`objects/solar/model.glb`): surface pictures of the Sun, planets, Moon, clouds and Saturn's rings by
  **Solar System Scope** (https://www.solarsystemscope.com/textures/), licence CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/),
  based on NASA imagery. Spheres, orbits and sizes are made by `tools/build-solar.mjs` (not to scale).
  Changes: resized, WebP, clouds turned into a see-through layer, Saturn's rings brightened, the Great Red Spot coloured more strongly.
  `objects/solar/thumb.png` is a render of this model.

## Code and fonts
- **three.js** r169 (`vendor/three/`), MIT licence – see `vendor/three/LICENSE`.
- **Nunito** 900 (`vendor/fonts/`, via @fontsource/nunito 5.3.1), SIL Open Font License 1.1 – see `vendor/fonts/OFL.txt`.
