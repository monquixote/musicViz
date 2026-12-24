export {
  clamp,
  clamp01,
  lerp,
  lerpVec3,
  lerpAngle,
  smoothstep,
  smoothstepRange,
  smootherstep,
  remap,
  expDecay,
  windowEnvelope,
} from './math/easing.js';

export { mulberry32, hash2, createNoise3D } from './math/noise.js';
export { assertDeterministic } from './math/determinism.js';

export { AudioAnalysisSampler } from './core/audioSampler.js';
export { createMusicVideoApp } from './core/app.js';

export { BeatClock } from './choreography/beatClock.js';
export { CameraTrack, addCameraRumble, applyCameraState } from './choreography/cameraTrack.js';
export { MoodTrack } from './choreography/moodTrack.js';
export { DistanceLUT } from './choreography/distanceLut.js';
export { PulseTrack } from './choreography/pulseTrack.js';

export { GltfBeatRig, loadGltfBeatRigs } from './gltf/beatRig.js';

export {
  CINEMATIC_GRADE_SHADER,
  precompileScene,
  mergeStaticGroup,
  createContactShadowTexture,
  createContactShadowPool,
  createStudioEnvMap,
  createSharedLightRig,
} from './three/helpers.js';

export { createHud, ensureHudElements, formatTime, formatTimePrecise } from './hud/hud.js';
