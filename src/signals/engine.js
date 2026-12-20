/**
 * Normalized signal bundle builder, compact binary packer/unpacker,
 * and zero-allocation deterministic `SignalEngine` with `patch.json` wire shaping.
 */

import { AudioAnalysisSampler } from '../core/audioSampler.js';
import { PulseTrack } from '../choreography/pulseTrack.js';
import { clamp, lerp } from '../math/easing.js';
import { shapeScalar } from './shaper.js';

export const BUNDLE_SCHEMA_VERSION = 1;

function sampleCurvePoints(points, t, fallback = 0) {
  const len = points.length;
  if (len === 0) return fallback;
  if (t <= points[0].t) return points[0].v;
  const last = points[len - 1];
  if (t >= last.t) return last.v;
  let lo = 0;
  let hi = len - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const p0 = points[lo];
  const p1 = points[hi];
  const span = Math.max(1e-5, p1.t - p0.t);
  return lerp(p0.v, p1.v, (t - p0.t) / span);
}

/**
 * Builds a normalized `SignalBundle` from parsed DAWproject data, optional master FFT analysis,
 * and optional extra bounced audio stems (e.g. `{ vocals: stemFeatures }`).
 */
export function createSignalBundle({
  project = null,
  tracks = [],
  markers = [],
  master = null,
  midiTracks = [],
  audioTracks = [],
  automations = [],
  extraStems = {},
  fps = 60,
  duration = null,
} = {}) {
  const resolvedFps = master?.fps ?? fps ?? 60;
  let maxDur = duration ?? master?.duration ?? 0;

  for (const mt of midiTracks) {
    const last = mt.notes[mt.notes.length - 1];
    if (last && last.t + last.dur > maxDur) maxDur = last.t + last.dur;
  }
  for (const at of audioTracks) {
    if (at.features && at.features.frameCount / at.features.fps > maxDur) {
      maxDur = at.features.frameCount / at.features.fps;
    }
  }
  for (const feat of Object.values(extraStems || {})) {
    if (feat && feat.frameCount / feat.fps > maxDur) {
      maxDur = feat.frameCount / feat.fps;
    }
  }
  const resolvedDuration = Math.max(0.1, Number(maxDur.toFixed(4)));
  const frameCount = Math.ceil(resolvedDuration * resolvedFps);

  const catalog = [];
  const data = {
    pulses: {},
    notes: {},
    curves: {},
    streams: {}, // Uint8Array envelopes/transients (0..255)
    waves: {},   // Int8Array oscilloscope buffers (-127..127)
    clipRanges: {},
  };

  function addDescriptor(desc) {
    catalog.push(desc);
  }

  // 1) Master FFT signals (when master analysis is available)
  if (master && Array.isArray(master.frames) && master.frames.length > 0) {
    const masterDefs = [
      ['master:rms', 'scalar', 'Master RMS'],
      ['master:low', 'scalar', 'Master Low (20-140 Hz)'],
      ['master:mid', 'scalar', 'Master Mid (180-2.2 kHz)'],
      ['master:high', 'scalar', 'Master High (2.5-10 kHz)'],
      ['master:kick', 'pulse', 'Master Kick (Flux)'],
      ['master:snare', 'pulse', 'Master Snare (Flux)'],
      ['master:bands', 'bands', `Master Spectrum (${master.numBands ?? 16} bands)`],
    ];
    for (const [id, kind, label] of masterDefs) {
      addDescriptor({
        id,
        kind,
        label,
        trackId: null,
        trackName: 'Master',
        groupName: 'Master',
        color: '#00f5ff',
        meta: { source: 'master' },
      });
    }
  }

  // 2) MIDI tracks -> notes + onset pulse + optional drum/percussion key splits
  for (const mt of midiTracks) {
    const notesId = `track:${mt.trackId}:notes`;
    data.notes[notesId] = mt.notes;
    addDescriptor({
      id: notesId,
      kind: 'notes',
      label: `${mt.trackName} — Notes`,
      trackId: mt.trackId,
      trackName: mt.trackName,
      groupName: mt.groupName,
      color: mt.color,
      meta: { count: mt.notes.length, isPercussive: Boolean(mt.isPercussive) },
    });

    const pulseId = `track:${mt.trackId}:pulse`;
    data.pulses[pulseId] = mt.onsets;
    addDescriptor({
      id: pulseId,
      kind: 'pulse',
      label: `${mt.trackName} — Onsets`,
      trackId: mt.trackId,
      trackName: mt.trackName,
      groupName: mt.groupName,
      color: mt.color,
      meta: { count: mt.onsets.length, isPercussive: Boolean(mt.isPercussive) },
    });

    if (Array.isArray(mt.keySplits)) {
      for (const ks of mt.keySplits) {
        const keyId = `track:${mt.trackId}:key:${ks.key}`;
        data.pulses[keyId] = ks.times;
        addDescriptor({
          id: keyId,
          kind: 'pulse',
          label: `${mt.trackName} — ${ks.name} (${ks.key})`,
          trackId: mt.trackId,
          trackName: mt.trackName,
          groupName: mt.groupName,
          color: mt.color,
          meta: { key: ks.key, keyName: ks.name, count: ks.times.length },
        });
      }
    }
  }

  // 3) Automation curves (CC & plugin parameter lanes)
  for (const auto of automations) {
    const id = `track:${auto.trackId}:${auto.key}`;
    data.curves[id] = auto.points;
    addDescriptor({
      id,
      kind: 'curve',
      label: `${auto.trackName} — ${auto.label}`,
      trackId: auto.trackId,
      trackName: auto.trackName,
      groupName: null,
      color: null,
      meta: { target: auto.target, points: auto.points.length },
    });
  }

  // 4) Embedded audio tracks
  for (const at of audioTracks) {
    const panLabel =
      at.pan < 0.35 ? ' (L)' : at.pan > 0.65 ? ' (R)' : '';

    if (at.clipRanges && at.clipRanges.length > 0) {
      data.clipRanges[`track:${at.trackId}`] = at.clipRanges;
    }

    if (at.features) {
      const envId = `track:${at.trackId}:env`;
      data.streams[envId] = at.features.env;
      addDescriptor({
        id: envId,
        kind: 'envelope',
        label: `${at.trackName}${panLabel} — Envelope`,
        trackId: at.trackId,
        trackName: at.trackName,
        groupName: at.groupName,
        color: at.color,
        meta: { pan: at.pan, ...at.features.stats },
      });

      const trId = `track:${at.trackId}:transient`;
      data.streams[trId] = at.features.transient;
      addDescriptor({
        id: trId,
        kind: 'transient',
        label: `${at.trackName}${panLabel} — Transients`,
        trackId: at.trackId,
        trackName: at.trackName,
        groupName: at.groupName,
        color: at.color,
        meta: { pan: at.pan, ...at.features.stats },
      });

      if (at.features.wave) {
        const waveId = `track:${at.trackId}:wave`;
        data.waves[waveId] = {
          samples: at.features.wave,
          waveSamples: at.features.waveSamples,
          fps: at.features.fps,
          frameCount: at.features.frameCount,
        };
        addDescriptor({
          id: waveId,
          kind: 'waveform',
          label: `${at.trackName}${panLabel} — Oscilloscope`,
          trackId: at.trackId,
          trackName: at.trackName,
          groupName: at.groupName,
          color: at.color,
          meta: { waveSamples: at.features.waveSamples, pan: at.pan },
        });
      }
    }
  }

  // 5) Extra user-supplied bounced stems (e.g. vocals.wav)
  for (const [stemName, feat] of Object.entries(extraStems || {})) {
    if (!feat) continue;
    const displayName = stemName.charAt(0).toUpperCase() + stemName.slice(1);
    const envId = `stem:${stemName}:env`;
    data.streams[envId] = feat.env;
    addDescriptor({
      id: envId,
      kind: 'envelope',
      label: `${displayName} Stem — Envelope`,
      trackId: null,
      trackName: displayName,
      groupName: 'Stems',
      color: '#ff2a85',
      meta: { source: 'stem', stemName, ...feat.stats },
    });

    const trId = `stem:${stemName}:transient`;
    data.streams[trId] = feat.transient;
    addDescriptor({
      id: trId,
      kind: 'transient',
      label: `${displayName} Stem — Transients`,
      trackId: null,
      trackName: displayName,
      groupName: 'Stems',
      color: '#ff2a85',
      meta: { source: 'stem', stemName, ...feat.stats },
    });

    if (feat.wave) {
      const waveId = `stem:${stemName}:wave`;
      data.waves[waveId] = {
        samples: feat.wave,
        waveSamples: feat.waveSamples,
        fps: feat.fps,
        frameCount: feat.frameCount,
      };
      addDescriptor({
        id: waveId,
        kind: 'waveform',
        label: `${displayName} Stem — Oscilloscope`,
        trackId: null,
        trackName: displayName,
        groupName: 'Stems',
        color: '#ff2a85',
        meta: { source: 'stem', stemName, waveSamples: feat.waveSamples },
      });
    }
  }

  return {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    fps: resolvedFps,
    duration: resolvedDuration,
    frameCount,
    project,
    tracks,
    markers,
    catalog,
    master,
    data,
  };
}

/**
 * Packs a `SignalBundle` into a JSON-serializable `manifest` + single contiguous `binary` Uint8Array.
 * Note: `master` FFT analysis is intentionally excluded from `signals.json` so projects can serve
 * `analysis.json` separately (or pass it alongside `unpackBundle(manifest, bin, master)`).
 */
export function packBundle(bundle) {
  const chunks = [];
  let byteOffset = 0;

  const streamIndex = {};
  for (const [id, arr] of Object.entries(bundle.data.streams)) {
    const view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    streamIndex[id] = { byteOffset, byteLength: view.byteLength, length: arr.length, type: 'u8' };
    chunks.push(view);
    byteOffset += view.byteLength;
  }

  const waveIndex = {};
  for (const [id, w] of Object.entries(bundle.data.waves)) {
    const view = new Uint8Array(w.samples.buffer, w.samples.byteOffset, w.samples.byteLength);
    waveIndex[id] = {
      byteOffset,
      byteLength: view.byteLength,
      length: w.samples.length,
      waveSamples: w.waveSamples,
      fps: w.fps,
      frameCount: w.frameCount,
      type: 'i8',
    };
    chunks.push(view);
    byteOffset += view.byteLength;
  }

  const binary = new Uint8Array(byteOffset);
  let pos = 0;
  for (const c of chunks) {
    binary.set(c, pos);
    pos += c.byteLength;
  }

  const manifest = {
    schemaVersion: bundle.schemaVersion ?? BUNDLE_SCHEMA_VERSION,
    fps: bundle.fps,
    duration: bundle.duration,
    frameCount: bundle.frameCount,
    project: bundle.project,
    tracks: bundle.tracks,
    markers: bundle.markers,
    catalog: bundle.catalog,
    data: {
      pulses: bundle.data.pulses,
      notes: bundle.data.notes,
      curves: bundle.data.curves,
      clipRanges: bundle.data.clipRanges,
      streams: streamIndex,
      waves: waveIndex,
    },
  };

  return { manifest, binary };
}

/**
 * Reconstructs a `SignalBundle` from `{ manifest, binary }` (and optional `master` analysis JSON).
 */
export function unpackBundle(manifest, binaryBuffer, master = null) {
  const binBytes =
    binaryBuffer instanceof Uint8Array
      ? binaryBuffer
      : new Uint8Array(binaryBuffer || 0);

  const streams = {};
  for (const [id, desc] of Object.entries(manifest.data?.streams || {})) {
    streams[id] = binBytes.slice(desc.byteOffset, desc.byteOffset + desc.byteLength);
  }

  const waves = {};
  for (const [id, desc] of Object.entries(manifest.data?.waves || {})) {
    const copied = binBytes.slice(desc.byteOffset, desc.byteOffset + desc.byteLength);
    waves[id] = {
      samples: new Int8Array(copied.buffer, copied.byteOffset, desc.length),
      waveSamples: desc.waveSamples,
      fps: desc.fps,
      frameCount: desc.frameCount,
    };
  }

  return {
    schemaVersion: manifest.schemaVersion ?? BUNDLE_SCHEMA_VERSION,
    fps: manifest.fps ?? 60,
    duration: manifest.duration ?? 0,
    frameCount: manifest.frameCount ?? 0,
    project: manifest.project ?? null,
    tracks: manifest.tracks ?? [],
    markers: manifest.markers ?? [],
    catalog: manifest.catalog ?? [],
    master: master ?? manifest.master ?? null,
    data: {
      pulses: manifest.data?.pulses ?? {},
      notes: manifest.data?.notes ?? {},
      curves: manifest.data?.curves ?? {},
      clipRanges: manifest.data?.clipRanges ?? {},
      streams,
      waves,
    },
  };
}

const DEFAULT_PULSE_OPTS = {
  preAttackSec: 0.008,
  attackSec: 0.015,
  decayRate: 9.0,
  maxAgeSec: 0.5,
};

/**
 * Zero-allocation deterministic runtime sampler & declarative `patch.json` router.
 */
export class SignalEngine {
  /**
   * @param {object} bundle - `SignalBundle` from `createSignalBundle` or `unpackBundle`
   * @param {{ patch?: Record<string, object | string>, pulseDefaults?: object }} [options]
   */
  constructor(bundle, options = {}) {
    this.bundle = bundle;
    this.fps = bundle.fps ?? 60;
    this.duration = bundle.duration ?? 0;
    this.catalog = bundle.catalog ?? [];
    this.markers = bundle.markers ?? [];
    this.project = bundle.project ?? null;

    this._masterSampler =
      bundle.master && Array.isArray(bundle.master.frames) && bundle.master.frames.length > 0
        ? new AudioAnalysisSampler(bundle.master)
        : null;

    this._pulseDefaults = { ...DEFAULT_PULSE_OPTS, ...options.pulseDefaults };
    this._pulseTracks = new Map();
    for (const [id, times] of Object.entries(bundle.data?.pulses || {})) {
      this._pulseTracks.set(id, new PulseTrack(times, this._pulseDefaults));
    }

    this._notesMap = bundle.data?.notes ?? {};
    this._curvesMap = bundle.data?.curves ?? {};
    this._streamsMap = bundle.data?.streams ?? {};
    this._wavesMap = bundle.data?.waves ?? {};
    this._clipRangesMap = bundle.data?.clipRanges ?? {};

    // Reusable buffers for zero-allocation sampling
    this._zeroPulse = { pulse: 0, index: -1, age: Infinity };
    this._patch = {};
    this._patchOut = {};
    this._noteScratch = [];
    this._lastMasterT = -1;
    this._lastMasterVal = null;

    this.setPatch(options.patch || {});
  }

  /**
   * Lists all available signal descriptors, optionally filtered by `kind`.
   */
  listSignals(kind = null) {
    if (!kind) return this.catalog;
    return this.catalog.filter((d) => d.kind === kind);
  }

  /**
   * Updates the live `patch.json` routing table (targetName -> signalId | wireConfig).
   * Wire config: `{ source, gate?, gateSoftness?, curve?, gain?, offset?, invert?, min?, max?, fallback? }`
   */
  setPatch(patch) {
    const normalized = {};
    const out = {};
    for (const [target, spec] of Object.entries(patch || {})) {
      if (typeof spec === 'string') {
        normalized[target] = { source: spec };
      } else if (spec && typeof spec === 'object' && spec.source) {
        normalized[target] = { ...spec };
      }
      out[target] = 0;
    }
    this._patch = normalized;
    this._patchOut = out;
  }

  getMaster(t) {
    if (!this._masterSampler) return null;
    if (this._lastMasterT === t && this._lastMasterVal) return this._lastMasterVal;
    this._lastMasterT = t;
    this._lastMasterVal = this._masterSampler.sampleAtTime(Math.max(0, t));
    return this._lastMasterVal;
  }

  getPulse(id, t) {
    const track = this._pulseTracks.get(id);
    if (!track) return this._zeroPulse;
    return track.evaluate(Math.max(0, t));
  }

  getScalar(id, t, fallback = 0) {
    const safeT = Math.max(0, t);

    // Master shortcuts
    if (id.startsWith('master:')) {
      const m = this.getMaster(safeT);
      if (!m) return fallback;
      const k = id.slice(7);
      if (k in m && typeof m[k] === 'number') return m[k];
      return fallback;
    }

    // 60Hz binary stream (envelope / transient)
    const stream = this._streamsMap[id];
    if (stream) {
      const len = stream.length;
      if (len === 0) return fallback;
      const pos = clamp(safeT * this.fps, 0, len - 1);
      const i0 = Math.floor(pos);
      const i1 = i0 < len - 1 ? i0 + 1 : i0;
      const frac = pos - i0;
      return lerp(stream[i0] / 255, stream[i1] / 255, frac);
    }

    // Automation curve
    const curve = this._curvesMap[id];
    if (curve) {
      return sampleCurvePoints(curve, safeT, fallback);
    }

    // Pulse track -> pulse scalar
    const pulse = this._pulseTracks.get(id);
    if (pulse) {
      return pulse.evaluate(safeT).pulse;
    }

    // Notes track -> active count clamped 0..1? Return 1 if any note active else 0
    const notes = this._notesMap[id];
    if (notes) {
      return this.getActiveNotes(id, safeT).length > 0 ? 1 : 0;
    }

    return fallback;
  }

  /**
   * Returns active MIDI notes at time `t` (reuses internal scratch array unless `outArray` is supplied).
   */
  getActiveNotes(id, t, tailSec = 0.08, outArray = null) {
    const notes = this._notesMap[id];
    const out = outArray || this._noteScratch;
    out.length = 0;
    if (!notes || notes.length === 0) return out;

    const safeT = Math.max(0, t);
    const searchFrom = safeT - 8.0;
    let lo = 0;
    let hi = notes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (notes[mid].t < searchFrom) lo = mid + 1;
      else hi = mid;
    }

    for (let i = lo; i < notes.length; i++) {
      const n = notes[i];
      if (n.t > safeT) break;
      if (safeT <= n.t + n.dur + tailSec) {
        const age = safeT - n.t;
        const env = safeT <= n.t + n.dur ? 1 : Math.max(0, 1 - (safeT - (n.t + n.dur)) / tailSec);
        out.push({ key: n.key, vel: n.vel, age, dur: n.dur, env });
      }
    }
    return out;
  }

  /**
   * Fills `out` (Float32Array of length `waveSamples`) with the interpolated oscilloscope waveform.
   */
  getWave(id, t, out) {
    const entry = this._wavesMap[id];
    if (!entry) {
      if (out) out.fill(0);
      return out ?? new Float32Array(0);
    }
    const { samples, waveSamples, fps, frameCount } = entry;
    const dst = out || new Float32Array(waveSamples);
    const pos = clamp(Math.max(0, t) * fps, 0, Math.max(0, frameCount - 1));
    const i0 = Math.floor(pos);
    const i1 = Math.min(frameCount - 1, i0 + 1);
    const frac = pos - i0;
    const b0 = i0 * waveSamples;
    const b1 = i1 * waveSamples;
    for (let k = 0; k < waveSamples; k++) {
      dst[k] = lerp((samples[b0 + k] || 0) / 127, (samples[b1 + k] || 0) / 127, frac);
    }
    return dst;
  }

  isClipActive(trackOrKey, t) {
    const ranges = this._clipRangesMap[trackOrKey] || this._clipRangesMap[`track:${trackOrKey}`];
    if (!ranges) return false;
    for (let i = 0; i < ranges.length; i++) {
      if (t >= ranges[i][0] && t <= ranges[i][1]) return true;
    }
    return false;
  }

  /**
   * Evaluates every target defined in the active `patch.json` with per-wire shaping.
   * Reuses the returned object across calls to avoid per-frame GC churn.
   */
  samplePatch(t) {
    const out = this._patchOut;
    for (const [target, wire] of Object.entries(this._patch)) {
      const raw = this.getScalar(wire.source, t, wire.fallback ?? 0);
      out[target] = shapeScalar(raw, wire);
    }
    return out;
  }
}
