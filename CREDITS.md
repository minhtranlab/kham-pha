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

- **Space Shuttle** (`objects/shuttle/model.glb`): orbiter **Discovery (OV-103)** – 3D scan by the **Smithsonian National Air and Space
  Museum** (Smithsonian 3D, https://3d.si.edu), released as **CC0 1.0**; **External Tank** and **Solid Rocket Booster** – NASA 3D Resources
  (https://github.com/nasa/NASA-3D-Resources, “Space Shuttle Parts”), NASA material, not copyrighted in the US.
  Changes (`tools/build-shuttle.mjs`): the three put together as on the launch pad (real size), the scan cut into named pieces, its
  landing gear (down in the museum) cut away and the wells closed with plain black tiles, WebP textures, meshopt. Made in code: the
  cargo bay inside, the x-ray insides (liquid oxygen / liquid hydrogen tanks, solid fuel) and the flames.
  Discovery's paint (US flag, “Discovery”, NASA insignia) is the real orbiter's, kept as scanned; no logo was added.
  Neither NASA nor the Smithsonian endorses this app. `objects/shuttle/thumb.png` is a render of this model.

- **Human body** (`objects/body/model.glb`): skeleton and organs from **BodyParts3D**, © The Database Center for Life Science
  licensed under CC Attribution 4.0 International (https://dbarchive.biosciencedbc.jp/en/bodyparts3d, https://creativecommons.org/licenses/by/4.0/).
  Changes (`tools/build-body.mjs`): parts grouped into 10 bone groups and 9 organs, fewer triangles, turned to face the front, arm/hand/leg/foot
  bones split left/right, organ colours made softer (no blood red); the lungs' airway tree is kept inside soft lung shapes made in code.
  The outer layer is a smooth, neutral mannequin made in code (`tools/body-skin.py`, rounded shapes fitted to the skeleton, hands with fingers
  and feet with toes): no genitals; BodyParts3D's own skin is not used. Hair, eyes, nose, mouth and ears are made in code in the app (`js/face.js`). `objects/body/thumb.png` is a render of this model.
- **Fire truck** (`objects/firetruck/model.glb`): “German Ladder Fire Truck (MAN TGA)” by **cm_dp** –
  https://sketchfab.com/3d-models/403fbe45460041c2a97031d0635634cf – **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
  Changed (`tools/build-firetruck.mjs`): scaled to metres, cut into named parts with a moving hierarchy (turntable, ladder sections,
  doors, roller shutters, outriggers, wheels), the town crest on the doors and the licence plate text painted over; the water cannon
  and its water jet are made in code. App not endorsed by the author or by MAN. `objects/firetruck/thumb.png` is a render of this model.

## Sounds (`sounds/`)
Real recordings, cut short, made mono, levels evened out (MP3). From freesound.org unless noted.
- `horn.mp3`: “Car Horn Mercury Marquis.mp3” by DigPro120 – https://freesound.org/people/DigPro120/sounds/558842/ – CC0.
- `engine.mp3`: “startCarMoskwich412.wav” by **Zabuhailo** – https://freesound.org/people/Zabuhailo/sounds/173062/ – **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/). Cut to the first 3.2 s.
- `door.mp3`: “Car_Door_Close_01.wav” by BenDrain – https://freesound.org/people/BenDrain/sounds/488053/ – CC0.
- `wiper.mp3`: “12_windshield wipers.wav” by 16GPanskasSoun_D – https://freesound.org/people/16GPanskasSoun_D/sounds/498216/ – CC0.
- `tick.mp3`: “Hazard Lights - 2012 Toyota Tacoma.wav” by alaskajf – https://freesound.org/people/alaskajf/sounds/490543/ – CC0.
- `roar.mp3`: “Dromedaries mooing” by schots – https://freesound.org/people/schots/sounds/693564/ – CC0. Lowered by 4 semitones.
- `step.mp3`: “Giant step” by DasWaff – https://freesound.org/people/DasWaff/sounds/721601/ – CC0.
- `swish.mp3`: “swish twig.wav” by blukotek – https://freesound.org/people/blukotek/sounds/254866/ – CC0.
- `rotor.mp3`: “Dji Mavic Mini 2 take-off UP-DOWN XY mic placement Zoom H5.wav” by Sadiquecat – https://freesound.org/people/Sadiquecat/sounds/683300/ – CC0.
- `gravel.mp3`: Perseverance's wheels driving on Mars (sol 16), recorded by the rover's own microphone – **NASA/JPL-Caltech** –
  https://science.nasa.gov/resource/sounds-of-perseverance-mars-rover-driving-sol-16-90-second-highlights/ – NASA material, not copyrighted in the US.
- `servo.mp3`: “Servo motor working” by D31V228 – https://freesound.org/people/D31V228/sounds/723999/ – CC0.
- `correct.mp3`: “Sansula 04 F' [RAW]” by cabled_mess – https://freesound.org/people/cabled_mess/sounds/380739/ – CC0.
- `celebrate.mp3`: “sansula A minor” by iluppai – https://freesound.org/people/iluppai/sounds/148848/ – CC0.
- `launch.mp3`: natural sound of Discovery's launch on STS-131 (5 April 2010), from NASA's “Historical sounds” page
  (https://www.nasa.gov/historical-sounds/, file 590189main_ringtone_131_launchNats.mp3) – NASA material, not copyrighted in the US.
- `separate.mp3`: Space Shuttle landing gear drop, STS-132 – NASA “Historical sounds” (590327main_ringtone_landingGearDrop.mp3) –
  NASA material, not copyrighted in the US. Used for the boosters and the tank letting go (two dull thumps and air).
- `heartbeat.mp3`: “SW002_Stethoscope_Chest_Heart_Heartbeat_Clean_At_Heart.wav” by **shapingwaves** – https://freesound.org/s/362374/ – **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/). A 4.3 s cut, low rumble filtered.
- `siren.mp3`: “German firetruck emergency doctor car siren.mp3” by EveryT – https://freesound.org/s/627182/ – CC0. A real German two-tone siren recorded in the street.
- `airhorn.mp3`: “air horn close and loud.WAV” by goose278 – https://freesound.org/s/174819/ – CC0. One blast of a truck's air horn.
- `hydraulic.mp3`: “FR- Truck Hydraulics pump.wav” by **Dan_AudioFile** – https://freesound.org/s/610061/ – **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/). 2.5 s of a truck crane's hydraulic pump starting up.
- `water.mp3`: “S21-27 Fire hose.wav” by craigsmith – https://freesound.org/s/675571/ – CC0. 4 s of a fire hose spraying.
- `breath.mp3`: “Slow Breathing Woman.wav” by helenavelikaja – https://freesound.org/people/helenavelikaja/sounds/485402/ – CC0. One slow breath, made louder.

## Code and fonts
- **three.js** r169 (`vendor/three/`), MIT licence – see `vendor/three/LICENSE`.
- **Nunito** 900 (`vendor/fonts/`, via @fontsource/nunito 5.3.1), SIL Open Font License 1.1 – see `vendor/fonts/OFL.txt`.
