# @monquixote/music-viz

Reusable Three.js music video runtime library, CLI scaffolder, audio analyzer, and deterministic 1080p60 BT.709 MP4 renderer distilled from **CaveVis**, **TrackerViz**, **RobotAnimation**, and **duneRacer**.

## Requirements

- Node.js `>= 20`
- `ffmpeg` and `ffprobe` on `PATH`
- Google Chrome (macOS auto-detected at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, or set `CHROME_PATH` / `--chrome`)

## Scaffold a New Video Project

```bash
node /Users/nick/Documents/Dev/musicViz/bin/music-viz.mjs init ../my-video \
  --title "My Track" \
  --artist "Monquixote" \
  --bpm 128 \
  --theme neon \
  --wav /path/to/master.wav
```

Then inside `../my-video`:

```bash
npm install
npm run analyze   # generates public/audio/preview.mp3 + public/audio/analysis.json
npm run dev       # interactive preview (Space play/pause, H hide HUD, F fullscreen, ←/→ bar)
npm run build
npm run stills    # captures QA stills into output/stills/
npm run thumb     # captures clean & titled YouTube thumbnails
npm run render    # outputs 1080p60 BT.709 H.264 + 320k AAC MP4
```

> **GitHub Pages CI Note:** Scaffolded repos default to a local `file:` dependency for instant offline iteration. Before pushing to GitHub Actions, change `@monquixote/music-viz` in `package.json` to `"github:monquixote/musicViz"` (once pushed).

## Library Exports

- **App Engine:** `createMusicVideoApp` (`@monquixote/music-viz`)
- **Vite Config:** `createMusicVizViteConfig` (`@monquixote/music-viz/vite`)
- **HUD & Themes:** `createHud`, `ensureHudElements`, `formatTime`, `formatTimePrecise`, plus `@monquixote/music-viz/styles.css` (`neon`, `arrakis`, `cavern` themes)
- **Audio & Time:** `AudioAnalysisSampler`, `BeatClock`
- **Universal Signal Extractor (`@monquixote/music-viz/signals`):** `extractSignals`, `parseDawProject`, `analyzeMasterAudio`, `extractStemFeatures`, `SignalEngine`, `packBundle`, `unpackBundle`, `shapeScalar`, `decodeWav`, `fromAudioBuffer`, `openZip`, `parseXml` (zero-dependency, Node 20+ & Browser)
- **CLI:** `music-viz init`, `music-viz analyze`, `music-viz extract`, `music-viz inspect-glb`, `music-viz render`
- **Choreography:** `CameraTrack`, `addCameraRumble`, `applyCameraState`, `MoodTrack`, `DistanceLUT`, `PulseTrack`
- **GLTF Animation:** `GltfBeatRig` (`cloneFrom`, `saveOverlayBones`/`restoreOverlayBones`, `blendLocomotion`, `clampToFloor`, `getBoneWorldPosition`), `loadGltfBeatRigs`
- **Three.js Helpers:** `CINEMATIC_GRADE_SHADER`, `precompileScene`, `mergeStaticGroup`, `createContactShadowTexture`, `createContactShadowPool`, `createStudioEnvMap`, `createSharedLightRig`
- **Math, Noise & Testing:** `assertDeterministic`, `clamp`, `clamp01`, `lerp`, `lerpVec3`, `lerpAngle`, `smoothstep`, `smoothstepRange`, `smootherstep`, `remap`, `expDecay`, `windowEnvelope`, `mulberry32`, `hash2`, `createNoise3D`

## Development

```bash
npm install
npm test        # unit tests
npm run typecheck
npm run test:e2e # full init -> analyze -> build -> stills/thumb -> MP4 smoke test
```

See [AGENT_GUIDE.md](./AGENT_GUIDE.md) for the concise, token-efficient agent workflow.
