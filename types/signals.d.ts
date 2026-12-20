export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ZipArchive {
  entries: Map<string, ZipEntry>;
  list(): string[];
  has(name: string): boolean;
  readBytes(name: string): Promise<Uint8Array>;
  readText(name: string): Promise<string>;
}

export function crc32(bytes: Uint8Array): number;
export function openZip(input: ArrayBuffer | Uint8Array): ZipArchive;
export function createZip(
  files: Array<{ name: string; data: string | Uint8Array | ArrayBuffer }>
): Uint8Array;

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function decodeXmlEntities(str: string): string;
export function parseXml(xmlStr: string): XmlNode;
export function findChild(node: XmlNode | null, tag: string): XmlNode | null;
export function findChildren(node: XmlNode | null, tag: string): XmlNode[];
export function walkXml(
  node: XmlNode | null,
  fn: (node: XmlNode, parent: XmlNode | null) => void,
  parent?: XmlNode | null
): void;

export interface DecodedAudioSource {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  totalFrames: number;
  duration: number;
  readMonoSample(frameIdx: number): number;
  toMonoFloat32(): Float32Array;
  getChannelFloat32(ch: number): Float32Array;
}

export function decodeWav(input: ArrayBuffer | Uint8Array): DecodedAudioSource;
export function fromAudioBuffer(audioBuffer: AudioBuffer): DecodedAudioSource;
export function normalizeAudioSource(
  input: DecodedAudioSource | AudioBuffer | ArrayBuffer | Uint8Array | { samples: Float32Array; sampleRate: number } | null
): DecodedAudioSource | null;
export function resampleMonoLinear(
  samples: Float32Array | number[],
  srcRate: number,
  dstRate: number
): Float32Array;

export interface EnvelopePreset {
  lowAttack: number;
  lowRelease: number;
  midAttack: number;
  midRelease: number;
  highAttack: number;
  highRelease: number;
  rmsAttack: number;
  rmsRelease: number;
  bandAttack: number;
  bandRelease: number;
  kickThresh: number;
  kickGain: number;
  kickDecay: number;
  snareThresh: number;
  snareGain: number;
  snareDecay: number;
}

export const ENVELOPE_PRESETS: Record<'standard' | 'fast' | 'ambient', EnvelopePreset>;

export interface MasterAnalysisFrame {
  rms: number;
  low: number;
  mid: number;
  high: number;
  kick: number;
  snare: number;
  bands: number[];
}

export interface MasterAnalysisData {
  fps: number;
  bpm: number;
  beatsPerBar: number;
  numBands: number;
  preset: string;
  duration: number;
  frameCount: number;
  frames: MasterAnalysisFrame[];
}

export function analyzeMasterAudio(
  audioInput: DecodedAudioSource | AudioBuffer | ArrayBuffer | Uint8Array | { samples: Float32Array; sampleRate: number },
  options?: {
    fps?: number;
    bpm?: number;
    beatsPerBar?: number;
    preset?: 'standard' | 'fast' | 'ambient';
    envelope?: Partial<EnvelopePreset>;
    numBands?: number;
    fftSize?: number;
    analysisSampleRate?: number;
  }
): MasterAnalysisData;

export interface StemFeatures {
  fps: number;
  frameCount: number;
  waveSamples: number;
  env: Uint8Array;
  transient: Uint8Array;
  wave: Int8Array | null;
  stats: {
    activeFrames: number;
    strongHits: number;
    refPeak: number;
    clipCount: number;
  };
}

export interface AudioTimelineClip {
  startSec: number;
  endSec: number;
  playStartSec?: number;
  audio: DecodedAudioSource | AudioBuffer | ArrayBuffer | Uint8Array | { samples: Float32Array; sampleRate: number };
}

export function extractStemFeatures(
  sourceOrClips:
    | DecodedAudioSource
    | AudioBuffer
    | ArrayBuffer
    | Uint8Array
    | { samples: Float32Array; sampleRate: number }
    | AudioTimelineClip[],
  options?: {
    fps?: number;
    frameCount?: number;
    includeWave?: boolean;
    waveSamples?: number;
    rmsWindowSec?: number;
    fastWindowSec?: number;
    scopeHalfWinSec?: number;
    envAttack?: number;
    envRelease?: number;
    envGateStart?: number;
    envGateEnd?: number;
    envCurve?: number;
    transientGate?: number;
    transientDecay?: number;
    stride?: number;
  }
): StemFeatures;

export interface DawProjectMeta {
  version: string;
  application: string;
  applicationVersion: string;
  bpm: number;
  beatsPerBar: number;
  beatUnit: number;
  secPerBeat: number;
  barSec: number;
}

export interface DawTrackInfo {
  id: string;
  name: string;
  parentId: string | null;
  groupName: string | null;
  path: string;
  contentType: string;
  color: string | null;
  pan: number;
  mute: boolean;
  volume: number;
  devices: string[];
  isGroup: boolean;
}

export interface DawMarker {
  name: string;
  beat: number;
  bar: number;
  barFloat: number;
  timeSec: number;
  color: string | null;
}

export interface DawNote {
  t: number;
  dur: number;
  key: number;
  vel: number;
}

export interface ActiveNote {
  key: number;
  vel: number;
  age: number;
  dur: number;
  env: number;
}

export interface DawParameterInfo {
  id: string;
  name: string;
  tag: string;
  trackId: string;
  deviceName: string;
  min: number | null;
  max: number | null;
  unit: string;
}

export interface DawMidiTrack {
  trackId: string;
  trackName: string;
  groupName: string | null;
  color: string | null;
  isPercussive: boolean;
  notes: DawNote[];
  onsets: number[];
  keySplits: Array<{ key: number; name: string; times: number[] }>;
}

export interface DawAudioTrack {
  trackId: string;
  trackName: string;
  groupName: string | null;
  color: string | null;
  pan: number;
  clipCount: number;
  clipRanges: Array<[number, number]>;
  features: StemFeatures | null;
}

export interface DawAutomationLane {
  trackId: string;
  trackName: string;
  key: string;
  kindTag: 'param' | 'cc' | 'expr';
  label: string;
  target: Record<string, string>;
  points: Array<{ t: number; v: number }>;
}

export interface ParsedDawProject {
  project: DawProjectMeta;
  tracks: DawTrackInfo[];
  markers: DawMarker[];
  parameters: Record<string, DawParameterInfo>;
  midiTracks: DawMidiTrack[];
  audioTracks: DawAudioTrack[];
  automations: DawAutomationLane[];
  duration: number;
  fps: number;
  frameCount: number;
}

export function parseDawProject(
  input: ArrayBuffer | Uint8Array,
  options?: {
    fps?: number;
    durationSec?: number;
    includeAudio?: boolean;
    includeWaves?: boolean;
    includeMuted?: boolean;
  }
): Promise<ParsedDawProject>;

export interface WireConfig {
  source: string;
  gate?: number;
  gateSoftness?: number;
  curve?: number;
  gain?: number;
  offset?: number;
  invert?: boolean;
  min?: number;
  max?: number;
  fallback?: number;
}

export function shapeScalar(value: number, wire?: Partial<WireConfig> | null): number;
export function bakeEnvelope(
  raw: ArrayLike<number>,
  opts?: { attack?: number; release?: number }
): Float32Array;

export type SignalKind =
  | 'scalar'
  | 'pulse'
  | 'bands'
  | 'notes'
  | 'curve'
  | 'envelope'
  | 'transient'
  | 'waveform';

export interface SignalDescriptor {
  id: string;
  kind: SignalKind;
  label: string;
  trackId: string | null;
  trackName: string;
  groupName: string | null;
  color: string | null;
  meta: Record<string, unknown>;
}

export interface SignalBundle {
  schemaVersion: number;
  fps: number;
  duration: number;
  frameCount: number;
  project: Partial<DawProjectMeta> | null;
  tracks: DawTrackInfo[];
  markers: DawMarker[];
  catalog: SignalDescriptor[];
  master: MasterAnalysisData | null;
  data: {
    pulses: Record<string, number[]>;
    notes: Record<string, DawNote[]>;
    curves: Record<string, Array<{ t: number; v: number }>>;
    clipRanges: Record<string, Array<[number, number]>>;
    streams: Record<string, Uint8Array>;
    waves: Record<
      string,
      { samples: Int8Array; waveSamples: number; fps: number; frameCount: number }
    >;
  };
}

export interface PackedSignalBundle {
  manifest: Record<string, unknown>;
  binary: Uint8Array;
}

export const BUNDLE_SCHEMA_VERSION: number;
export function createSignalBundle(input?: {
  project?: Partial<DawProjectMeta> | null;
  tracks?: DawTrackInfo[];
  markers?: DawMarker[];
  master?: MasterAnalysisData | null;
  midiTracks?: DawMidiTrack[];
  audioTracks?: DawAudioTrack[];
  automations?: DawAutomationLane[];
  extraStems?: Record<string, StemFeatures>;
  fps?: number;
  duration?: number | null;
}): SignalBundle;
export function packBundle(bundle: SignalBundle): PackedSignalBundle;
export function unpackBundle(
  manifest: Record<string, unknown>,
  binaryBuffer?: ArrayBuffer | Uint8Array | null,
  master?: MasterAnalysisData | null
): SignalBundle;

export class SignalEngine {
  bundle: SignalBundle;
  fps: number;
  duration: number;
  catalog: SignalDescriptor[];
  markers: DawMarker[];
  project: Partial<DawProjectMeta> | null;

  constructor(
    bundle: SignalBundle,
    options?: {
      patch?: Record<string, string | WireConfig>;
      pulseDefaults?: {
        preAttackSec?: number;
        attackSec?: number;
        decayRate?: number;
        maxAgeSec?: number;
      };
    }
  );

  listSignals(kind?: SignalKind | null): SignalDescriptor[];
  setPatch(patch: Record<string, string | WireConfig>): void;
  getMaster(t: number): {
    rms: number;
    low: number;
    mid: number;
    high: number;
    kick: number;
    snare: number;
    bands: number[];
    peakBands: number[];
  } | null;
  getPulse(id: string, t: number): { pulse: number; index: number; age: number };
  getScalar(id: string, t: number, fallback?: number): number;
  getActiveNotes(
    id: string,
    t: number,
    tailSec?: number,
    outArray?: ActiveNote[] | null
  ): ActiveNote[];
  getWave(id: string, t: number, out?: Float32Array): Float32Array;
  isClipActive(trackOrKey: string, t: number): boolean;
  samplePatch(t: number): Record<string, number>;
}

export function extractSignals(input?: {
  dawproject?: ArrayBuffer | Uint8Array;
  masterWav?: DecodedAudioSource | AudioBuffer | ArrayBuffer | Uint8Array | { samples: Float32Array; sampleRate: number };
  extraStems?: Record<
    string,
    DecodedAudioSource | AudioBuffer | ArrayBuffer | Uint8Array | { samples: Float32Array; sampleRate: number }
  >;
  fps?: number;
  bpm?: number;
  beatsPerBar?: number;
  preset?: 'standard' | 'fast' | 'ambient';
  includeAudio?: boolean;
  includeWaves?: boolean;
  stemWaves?: boolean;
}): Promise<{
  bundle: SignalBundle;
  analysis: MasterAnalysisData | null;
  daw: ParsedDawProject | null;
  pack(): PackedSignalBundle;
}>;
