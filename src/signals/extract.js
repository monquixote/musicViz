/**
 * High-level isomorphic entry point for extracting normalized signals from
 * a `.dawproject` archive, optional master WAV, and optional extra bounced stems.
 */

import { parseDawProject } from './dawproject.js';
import { analyzeMasterAudio } from './fftAnalyzer.js';
import { extractStemFeatures } from './audioFeatures.js';
import { createSignalBundle, packBundle } from './engine.js';
import { normalizeAudioSource } from './wav.js';

/**
 * Extracts a complete `SignalBundle` from any combination of `.dawproject`, `masterWav`, and `extraStems`.
 *
 * @param {object} input
 * @param {ArrayBuffer | Uint8Array} [input.dawproject]
 * @param {ArrayBuffer | Uint8Array | object} [input.masterWav]
 * @param {Record<string, ArrayBuffer | Uint8Array | object>} [input.extraStems]
 * @param {number} [input.fps=60]
 * @param {number} [input.bpm]
 * @param {number} [input.beatsPerBar]
 * @param {string} [input.preset]
 * @param {boolean} [input.includeAudio=true]
 * @param {boolean} [input.includeWaves=false]
 * @param {boolean} [input.stemWaves=true]
 */
export async function extractSignals(input = {}) {
  const fps = input.fps ?? 60;
  const includeAudio = input.includeAudio ?? true;
  const includeWaves = input.includeWaves ?? false;
  const stemWaves = input.stemWaves ?? true;

  const masterSource = input.masterWav ? normalizeAudioSource(input.masterWav) : null;
  const daw = input.dawproject
    ? await parseDawProject(input.dawproject, {
        fps,
        durationSec: masterSource?.duration,
        includeAudio,
        includeWaves,
      })
    : null;

  const bpm = input.bpm ?? daw?.project?.bpm ?? 120;
  const beatsPerBar = input.beatsPerBar ?? daw?.project?.beatsPerBar ?? 4;

  const analysis = masterSource
    ? analyzeMasterAudio(masterSource, {
        fps,
        bpm,
        beatsPerBar,
        preset: input.preset,
      })
    : null;

  const targetFrameCount =
    analysis?.frameCount ??
    daw?.frameCount ??
    Math.ceil((masterSource?.duration ?? 0.1) * fps);

  const extraStems = {};
  if (input.extraStems) {
    for (const [name, stemInput] of Object.entries(input.extraStems)) {
      if (!stemInput) continue;
      extraStems[name] = extractStemFeatures(stemInput, {
        fps,
        frameCount: targetFrameCount,
        includeWave: stemWaves,
      });
    }
  }

  const bundle = createSignalBundle({
    project: daw?.project ?? { bpm, beatsPerBar, secPerBeat: 60 / bpm, barSec: (60 / bpm) * beatsPerBar },
    tracks: daw?.tracks ?? [],
    markers: daw?.markers ?? [],
    master: analysis,
    midiTracks: daw?.midiTracks ?? [],
    audioTracks: daw?.audioTracks ?? [],
    automations: daw?.automations ?? [],
    extraStems,
    fps,
    duration: analysis?.duration ?? daw?.duration ?? masterSource?.duration ?? 0.1,
  });

  return {
    bundle,
    analysis,
    daw,
    pack: () => packBundle(bundle),
  };
}
