import type * as THREE from 'three';
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type Vec3Tuple = [number, number, number];
export type MusicVizTheme = 'neon' | 'arrakis' | 'cavern';

export interface SectionDef {
  name: string;
  startBar: number;
}

export interface StillDef {
  name: string;
  sec?: number;
  bar?: number;
}

export interface AudioFrameRaw {
  rms: number;
  low: number;
  mid: number;
  high: number;
  kick: number;
  snare: number;
  bands: number[];
}

export interface AudioAnalysisData {
  fps: number;
  bpm?: number;
  beatsPerBar?: number;
  numBands?: number;
  preset?: string;
  duration: number;
  frameCount: number;
  frames: AudioFrameRaw[];
}

export interface AudioFrameSample extends AudioFrameRaw {
  peakBands: number[];
}

export interface TimeInfo {
  t: number;
  bar: number;
  barFloat: number;
  beatInBar: number;
  beatProgress: number;
  barProgress: number;
  sixteenth: number;
  sixteenthFrac: number;
  section: string;
  sectionIndex: number;
  sectionBarOffset: number;
}

export interface HudTelemetry {
  text: string;
  active?: boolean;
}

export interface HudConfig {
  theme?: MusicVizTheme;
  showIntroTitle?: boolean;
  introWindow?: [number, number, number?, number?] | null;
  outroWindow?: [number, number, number?, number?] | null;
  eqColors?: string[] | null;
  barPad?: number;
}

export interface MusicVideoConfig {
  artist?: string;
  title?: string;
  subtitle?: string;
  bpm?: number;
  beatsPerBar?: number;
  duration?: number;
  sourceWav?: string;
  audioUrl?: string;
  analysisUrl?: string;
  render?: {
    fps?: number;
    width?: number;
    height?: number;
    crf?: number;
    out?: string;
  };
  renderer?: {
    antialias?: boolean;
    powerPreference?: WebGLPowerPreference;
    shadows?: boolean;
    exposure?: number;
    toneMapping?: THREE.ToneMapping;
    maxPixelRatio?: number;
  };
  scene?: {
    background?: THREE.ColorRepresentation;
  };
  camera?: {
    fov?: number;
    near?: number;
    far?: number;
  };
  bloom?: {
    enabled?: boolean;
    strength?: number;
    radius?: number;
    threshold?: number;
  };
  fade?: {
    inSec?: number;
    outSec?: number;
  };
  sampler?: {
    peakHoldFrames?: number;
  };
  hud?: HudConfig;
  sections?: SectionDef[];
  stills?: StillDef[];
  thumbnail?: {
    sec?: number;
    bar?: number;
    titled?: boolean;
  };
}

export interface MusicVideoContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloomPass: UnrealBloomPass | null;
  config: MusicVideoConfig & {
    duration: number;
    renderFps: number;
    renderWidth: number;
    renderHeight: number;
  };
  beatClock: BeatClock;
  sampler: AudioAnalysisSampler;
  analysisData: AudioAnalysisData;
  isRenderMode: boolean;
  baseUrl: string;
}

export type SetupUpdateFn = (
  t: number,
  frameData: AudioFrameSample,
  timeInfo: TimeInfo
) => void | { telemetry?: HudTelemetry | null };

export interface SetupResult {
  update?: SetupUpdateFn;
  telemetry?: (t: number, frameData: AudioFrameSample, timeInfo: TimeInfo) => HudTelemetry | null;
  onDispose?: () => void;
}

export interface CameraState {
  position: Vec3Tuple;
  lookAt: Vec3Tuple;
  fov: number;
  roll: number;
}

export interface CameraSegment<TCtx = Record<string, any>> {
  startBar: number;
  blendBars?: number;
  eval: (ctx: TCtx) => {
    position: Vec3Tuple;
    lookAt: Vec3Tuple;
    fov?: number;
    roll?: number;
  };
}

export interface MoodSegment {
  startBar: number;
  blendBars?: number;
  mood: Record<string, THREE.Color | number | string | boolean>;
}

export interface PulseResult {
  pulse: number;
  index: number;
  age: number;
}

export interface GltfPose {
  position?: Vec3Tuple;
  rotationY?: number;
  clip?: string;
  beatsPerCycle?: number;
  phase?: number;
  mode?: 'loop' | 'once';
  startTime?: number;
  prevClip?: string | null;
  prevBeatsPerCycle?: number;
  prevPhase?: number;
  prevMode?: 'loop' | 'once';
  prevStartTime?: number;
  blendAlpha?: number;
}

export interface GltfBeatRigOptions {
  bpm?: number;
  scale?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  disableFrustumCulling?: boolean;
}

export function clamp(v: number, min: number, max: number): number;
export function clamp01(v: number): number;
export function lerp(a: number, b: number, t: number): number;
export function lerpVec3(a: Vec3Tuple, b: Vec3Tuple, t: number): Vec3Tuple;
export function lerpAngle(a: number, b: number, t: number): number;
export function smoothstep(t: number): number;
export function smoothstepRange(edge0: number, edge1: number, x: number): number;
export function smootherstep(t: number): number;
export function remap(
  v: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
  clamped?: boolean
): number;
export function expDecay(dt: number, rate: number): number;
export function windowEnvelope(
  x: number,
  start: number,
  end: number,
  fadeIn?: number,
  fadeOut?: number
): number;

export function mulberry32(seed: number): () => number;
export function hash2(a: number, b: number): number;
export function createNoise3D(seed?: number): {
  noise3D: (x: number, y: number, z: number) => number;
  fbm3D: (x: number, y: number, z: number, octaves?: number) => number;
  ridgedFbm3D: (x: number, y: number, z: number, octaves?: number) => number;
};

export class AudioAnalysisSampler {
  readonly fps: number;
  readonly frameCount: number;
  readonly duration: number;
  readonly numBands: number;
  constructor(analysisData: AudioAnalysisData, options?: { peakHoldFrames?: number });
  sampleAtTime(t: number): AudioFrameSample;
}

export class BeatClock {
  readonly bpm: number;
  readonly beatsPerBar: number;
  readonly beatSec: number;
  readonly barSec: number;
  readonly sixteenthSec: number;
  readonly sections: SectionDef[];
  constructor(options?: { bpm?: number; beatsPerBar?: number; sections?: SectionDef[] });
  barToSec(bar: number): number;
  secToBar(t: number): number;
  getSectionAtBar(bar: number): { name: string; startBar: number; index: number };
  getTimeInfo(t: number): TimeInfo;
  barProgress(barFloat: number, startBar: number, lengthBars: number): number;
  barWindow(barFloat: number, startBar: number, endBar: number, fadeInBars?: number, fadeOutBars?: number): number;
}

export class CameraTrack<TCtx = Record<string, any>> {
  readonly segments: Array<Required<CameraSegment<TCtx>>>;
  constructor(segments: Array<CameraSegment<TCtx>>);
  evaluate(barFloat: number, ctx?: TCtx): CameraState;
}

export function addCameraRumble(cam: CameraState, t: number, amp: number): CameraState;
export function applyCameraState(camera: THREE.PerspectiveCamera, camState: CameraState): void;

export class MoodTrack {
  readonly segments: Array<{ startBar: number; blendBars: number; mood: Record<string, any> }>;
  constructor(segments: MoodSegment[], options?: { colorKeys?: string[] });
  evaluate(barFloat: number): Record<string, any>;
}

export class DistanceLUT {
  readonly duration: number;
  readonly hz: number;
  readonly totalDistance: number;
  constructor(speedFn: (t: number) => number, durationSec: number, hz?: number);
  distanceAt(t: number): number;
}

export class PulseTrack {
  readonly times: number[];
  constructor(
    timesSec: number[],
    options?: {
      preAttackSec?: number;
      attackSec?: number;
      decayRate?: number;
      maxAgeSec?: number;
    }
  );
  static fromBars(
    bars: number[],
    beatClock: BeatClock,
    options?: {
      preAttackSec?: number;
      attackSec?: number;
      decayRate?: number;
      maxAgeSec?: number;
    }
  ): PulseTrack;
  static fromBarBeatRanges(
    ranges: Array<{ startBar: number; endBar: number; beats: number[] }>,
    beatClock: BeatClock,
    options?: {
      preAttackSec?: number;
      attackSec?: number;
      decayRate?: number;
      maxAgeSec?: number;
    }
  ): PulseTrack;
  evaluate(t: number): PulseResult;
}

export class GltfBeatRig {
  readonly bpm: number;
  readonly root: THREE.Group;
  readonly bones: Record<string, THREE.Bone>;
  readonly meshes: THREE.Mesh[];
  readonly mixer: THREE.AnimationMixer;
  readonly actions: Map<string, THREE.AnimationAction>;
  constructor(gltf: GLTF, options?: GltfBeatRigOptions);
  getBoneWorldPosition(boneName: string, outVec: THREE.Vector3): boolean;
  applyPose(t: number, pose?: GltfPose): void;
}

export function loadGltfBeatRigs(
  entries: Array<[string, string]>,
  options?: GltfBeatRigOptions
): Promise<Record<string, GltfBeatRig>>;

export function formatTime(sec: number): string;
export function formatTimePrecise(sec: number): string;
export function ensureHudElements(options?: { showIntroTitle?: boolean; isRenderMode?: boolean }): void;
export function createHud(
  config: MusicVideoConfig,
  options?: HudConfig
): {
  update: (
    t: number,
    frameData: AudioFrameSample,
    timeInfo?: TimeInfo,
    telemetry?: HudTelemetry | null
  ) => void;
  setDuration: (nextDuration: number) => void;
};

export function createMusicVideoApp(options: {
  config: MusicVideoConfig;
  setup: (ctx: MusicVideoContext) => SetupResult | SetupUpdateFn | Promise<SetupResult | SetupUpdateFn>;
  canvasId?: string;
}): Promise<{
  renderAtTime: (t: number) => void;
  beatClock?: BeatClock;
  sampler?: AudioAnalysisSampler;
  dispose: () => void;
}>;
