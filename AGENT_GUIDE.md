# AGENT_GUIDE — `@monquixote/music-viz`

Concise contract for building new Three.js music videos with minimal tokens. **Do not re-read old video repos** — everything reusable is already packaged here.

## 1. Scaffold a New Video
```bash
node /Users/nick/Documents/Dev/musicViz/bin/music-viz.mjs init <target-dir> \
  --title "<Track Title>" --artist "Monquixote" --bpm <BPM> \
  --theme neon|arrakis|cavern --wav "<path-to-wav>"
cd <target-dir> && npm install && npm run analyze
```
Edit only: `music-viz.config.js`, `src/choreography.js`, `src/scene.js`, and optional CSS vars in `src/style.css`.

## 2. Determinism Rules (Critical for 60fps MP4 Export)
1. **Everything is a pure function of `t` (seconds):** never use `Math.random()`, `Date.now()`, `performance.now()`, or frame-to-frame mutable state. Use `mulberry32(seed)`, `hash2(a, b)`, `createNoise3D(seed)`, `DistanceLUT`, and `PulseTrack`.
2. **No teleports on camera or mood cuts:** use `CameraTrack` and `MoodTrack` with `blendBars`.
3. **Never write custom `analyze-audio.mjs` or `render-video.mjs`:** use `npm run analyze`, `npm run stills`, `npm run thumb`, and `npm run render`.
4. **Never add `three` as a direct dep inside the library** (it is a peer dependency).
5. **Preview fade-in guard:** already handled inside `createMusicVideoApp` so `t = 0` is visible before hitting Play.

## 3. Runtime API Cheat Sheet (`@monquixote/music-viz`)
- `createMusicVideoApp({ config, setup(ctx) })`
  - `ctx`: `{ scene, camera, renderer, composer, bloomPass, gradePass, maxAnisotropy, config, beatClock, sampler, analysisData, isRenderMode, baseUrl }`
  - `config.grade`: opt-in display-space finishing pass (`{ enabled, vignette, aberration, grain, contrast, saturation, rain }`), exposed as `ctx.gradePass`.
  - `config.renderer.precompile`: defaults to `true`, running `precompileScene(renderer, scene, camera)` after `setup(ctx)` to prevent mid-song transition freezes.
  - `setup` returns `update(t, frameData, timeInfo)` or `{ update, telemetry, onDispose }`.
  - `frameData`: `{ rms, low, mid, high, kick, snare, bands[16], peakBands[16] }` (0..1, TRI_5/TRI_3 smoothed, peak-hold).
  - `timeInfo`: `{ t, bar, barFloat, beatInBar, beatProgress, barProgress, sixteenth, sixteenthFrac, section, sectionIndex, sectionBarOffset }`.
  - URL flags: `?render=1` (exposes `window.__RENDER_API__`), `?hideHud=1`, `?thumbTitle=1`.
- `BeatClock({ bpm, beatsPerBar, sections })`: `barToSec(bar)`, `secToBar(t)`, `getTimeInfo(t)`, `barProgress(barFloat, start, len)`, `barWindow(barFloat, start, end, fadeIn, fadeOut)`.
- `CameraTrack([{ startBar, blendBars, eval(ctx) => { position, lookAt, fov, roll } }])` + `addCameraRumble(cam, t, amp)` + `applyCameraState(camera, camState)`.
- `MoodTrack([{ startBar, blendBars, mood }])`: auto-normalizes hex strings and `*Color`/`*Sky`/`*Ground`/`*Zenith`/`*Horizon` keys to `THREE.Color`.
- `DistanceLUT(speedFn, durationSec, hz = 120)`: `.distanceAt(t)`, `.totalDistance`.
- `PulseTrack.fromBars(bars, beatClock, opts)` / `.fromBarBeatRanges(ranges, beatClock, opts)`: `.evaluate(t) => { pulse, index, age }`.
- `GltfBeatRig(gltf, { bpm, scale })` / `GltfBeatRig.cloneFrom(gltf, opts)` / `loadGltfBeatRigs([[id, url]], opts)`:
  - `.applyPose(t, pose)` (automatically restores saved overlay bones before mixer evaluation).
  - `.saveOverlayBones(boneNames, { includePositions })` / `.restoreOverlayBones()`: prevents Three.js `PropertyMixer` skip-cache drift when applying procedural bone overlays across consecutive frames.
  - `.blendLocomotion({ idle, walk, run, moveWeight, runBlend, idleTime, stridePhase, t })`: guards against `walkAct === runAct` overwriting locomotion weight to `0` (T-pose bug).
  - `.clampToFloor(wrapper, floorY, probes, opts)`: lifts `wrapper.position.y` using bone-local sphere probes (skips scaled-down/hidden bones).
  - `.getBoneWorldPosition(name, outVec)`: walks full ancestor hierarchy (`updateWorldMatrix(true, false)`).
- Three.js Performance & Look-Dev Helpers: `mergeStaticGroup(rootGroup, dynamicExclude)`, `createContactShadowTexture(size)`, `createContactShadowPool(scene, count, opts)`, `createStudioEnvMap(renderer, 'lab'|'neon-night'|'warm-studio'|config)`, `createSharedLightRig(scene, opts)`, `precompileScene(renderer, scene, camera)`, `CINEMATIC_GRADE_SHADER`.
- Determinism & Math: `assertDeterministic(evalFn, targetT, opts)`, `clamp`, `clamp01`, `lerp`, `lerpVec3`, `lerpAngle`, `smoothstep`, `smoothstepRange`, `smootherstep`, `remap`, `expDecay`, `windowEnvelope`, `mulberry32`, `hash2`, `createNoise3D`.
- GLB Asset Inspection CLI: `npx music-viz inspect-glb <model.glb> [--scale N] [--json]` (prints bbox, bones, rest-pose axes, per-bone skinned local AABBs, suggested `clampToFloor` probes, and clip stride estimates without a browser).
- Universal Signal Extractor (`@monquixote/music-viz/signals`): zero-dep isomorphic `.dawproject` + master WAV + stem extractor (`extractSignals`, `parseDawProject`, `analyzeMasterAudio`, `SignalEngine`, `packBundle`, `unpackBundle`, `shapeScalar`). CLI: `npx music-viz extract --daw track.dawproject --wav master.wav --stem vocals=vocals.wav --list`.

## 4. Visual QA & Render Commands
- Single frame check: `npx music-viz render --bar 41 --out output/stills/check.png` (or `--at 60.5`)
- All configured stills: `npm run stills` (edit `stills` array in `music-viz.config.js`)
- Thumbnails: `npm run thumb` (outputs `output/youtube-thumbnail.png` and `output/youtube-thumbnail-titled.png`)
- Quick clip test: `npx music-viz render --start 40 --duration 5 --out output/test.mp4`
- Full render: `npm run build && npm run render`
- Full type reference: `types/index.d.ts`.
