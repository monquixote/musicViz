/**
 * Per-stem 60Hz envelope, pick/attack transient, and optional oscilloscope waveform extractor.
 * Accepts either a single audio source or an array of timeline clips
 * `[{ startSec, endSec, playStartSec, audio }]`.
 */

import { smoothstepRange } from '../math/easing.js';
import { normalizeAudioSource } from './wav.js';

/**
 * Extracts compact deterministic 60Hz features from a stem or timeline clip array.
 *
 * @param {object | Array<{ startSec: number, endSec: number, playStartSec?: number, audio: object }>} sourceOrClips
 * @param {object} [options]
 * @param {number} [options.fps=60]
 * @param {number} [options.frameCount] - explicit total frame count (defaults to audio/clip duration * fps)
 * @param {boolean} [options.includeWave=false] - also extract auto-gained 32-sample oscilloscope Int8Array
 * @param {number} [options.waveSamples=32]
 * @param {number} [options.rmsWindowSec=0.018]
 * @param {number} [options.fastWindowSec=0.006]
 * @param {number} [options.envAttack=0.42]
 * @param {number} [options.envRelease=0.14]
 * @param {number} [options.envGateStart=0.10]
 * @param {number} [options.envGateEnd=0.26]
 * @param {number} [options.envCurve=0.75]
 * @param {number} [options.transientGate=0.26]
 * @param {number} [options.transientDecay=0.84]
 */
export function extractStemFeatures(sourceOrClips, options = {}) {
  const fps = options.fps ?? 60;
  const includeWave = Boolean(options.includeWave);
  const waveSamples = options.waveSamples ?? 32;
  const rmsWindowSec = options.rmsWindowSec ?? 0.018;
  const fastWindowSec = options.fastWindowSec ?? 0.006;
  const scopeHalfWinSec = options.scopeHalfWinSec ?? 0.010;
  const envAttack = options.envAttack ?? 0.42;
  const envRelease = options.envRelease ?? 0.14;
  const envGateStart = options.envGateStart ?? 0.10;
  const envGateEnd = options.envGateEnd ?? 0.26;
  const envCurve = options.envCurve ?? 0.75;
  const transientGate = options.transientGate ?? 0.26;
  const transientDecay = options.transientDecay ?? 0.84;
  const stride = options.stride ?? 4;

  let clips;
  if (Array.isArray(sourceOrClips)) {
    clips = sourceOrClips
      .filter((c) => c && c.audio && c.endSec > c.startSec)
      .map((c) => ({
        startSec: c.startSec,
        endSec: c.endSec,
        playStartSec: c.playStartSec ?? 0,
        audio: normalizeAudioSource(c.audio),
      }))
      .sort((a, b) => a.startSec - b.startSec);
  } else {
    const audio = normalizeAudioSource(sourceOrClips);
    clips = audio ? [{ startSec: 0, endSec: audio.duration, playStartSec: 0, audio }] : [];
  }

  let maxEndSec = 0;
  for (let i = 0; i < clips.length; i++) {
    if (clips[i].endSec > maxEndSec) maxEndSec = clips[i].endSec;
  }
  const frameCount = Math.max(1, Math.ceil(options.frameCount ?? maxEndSec * fps));

  const rawRms = new Float32Array(frameCount);
  const fastRms = new Float32Array(frameCount);
  // Keep clip reference per frame for oscilloscope extraction
  const frameAudio = includeWave ? new Array(frameCount).fill(null) : null;
  const frameCenter = includeWave ? new Int32Array(frameCount) : null;

  for (let ci = 0; ci < clips.length; ci++) {
    const clip = clips[ci];
    const wav = clip.audio;
    const halfWin = Math.max(1, Math.floor(wav.sampleRate * rmsWindowSec));
    const fastHalfWin = Math.max(1, Math.floor(wav.sampleRate * fastWindowSec));
    const iStart = Math.max(0, Math.floor(clip.startSec * fps));
    const iEnd = Math.min(frameCount - 1, Math.ceil(clip.endSec * fps));

    for (let i = iStart; i <= iEnd; i++) {
      const t = i / fps;
      if (t < clip.startSec || t >= clip.endSec) continue;
      const srcSec = t - clip.startSec + clip.playStartSec;
      const center = Math.floor(srcSec * wav.sampleRate);
      if (center < 0 || center >= wav.totalFrames) continue;

      if (includeWave) {
        frameAudio[i] = wav;
        frameCenter[i] = center;
      }

      const s0 = Math.max(0, center - halfWin);
      const s1 = Math.min(wav.totalFrames, center + halfWin);
      let sumSq = 0;
      let cnt = 0;
      for (let f = s0; f < s1; f += stride) {
        const s = wav.readMonoSample(f);
        sumSq += s * s;
        cnt++;
      }
      if (cnt > 0) rawRms[i] = Math.sqrt(sumSq / cnt);

      const fs0 = Math.max(0, center - fastHalfWin);
      const fs1 = Math.min(wav.totalFrames, center + fastHalfWin);
      let fSumSq = 0;
      let fCnt = 0;
      for (let f = fs0; f < fs1; f += stride) {
        const s = wav.readMonoSample(f);
        fSumSq += s * s;
        fCnt++;
      }
      if (fCnt > 0) fastRms[i] = Math.sqrt(fSumSq / fCnt);
    }
  }

  // Normalize against 99.5th percentile of active frames so outlier clicks don't squash riffs
  const nonZero = [];
  for (let i = 0; i < frameCount; i++) {
    if (rawRms[i] > 1e-4) nonZero.push(rawRms[i]);
  }
  nonZero.sort((a, b) => a - b);
  const refPeak = nonZero.length > 0 ? nonZero[Math.floor(nonZero.length * 0.995)] : 1e-3;
  const safeRef = Math.max(refPeak, 1e-4);

  const env = new Uint8Array(frameCount);
  const transient = new Uint8Array(frameCount);
  const wave = includeWave ? new Int8Array(frameCount * waveSamples) : null;
  const tmpWave = includeWave ? new Float32Array(waveSamples) : null;

  let activeFrames = 0;
  let strongHits = 0;
  let envFollow = 0;
  let prevHit = 0;

  for (let i = 0; i < frameCount; i++) {
    const rawNorm = rawRms[i] / safeRef;
    const coef = rawNorm > envFollow ? envAttack : envRelease;
    envFollow += (rawNorm - envFollow) * coef;
    const gated = smoothstepRange(envGateStart, envGateEnd, envFollow) * Math.pow(Math.max(0, envFollow), envCurve);
    const e = Math.max(0, Math.min(1, gated));
    env[i] = Math.round(e * 255);
    if (e > 0.08) activeFrames++;

    // Trailing 6-frame (~100ms) baseline for pick/attack transient detection
    let baseSum = 0;
    let baseCnt = 0;
    for (let k = 1; k <= 6; k++) {
      if (i - k >= 0) {
        baseSum += fastRms[i - k];
        baseCnt++;
      }
    }
    const base = baseCnt > 0 ? baseSum / baseCnt : 0;
    const rawTransient = Math.max(0, (fastRms[i] - base * 1.05) / (safeRef * 0.58));
    const gatedHit = rawTransient > transientGate ? Math.min(1, (rawTransient - transientGate) / (1 - transientGate)) : 0;
    const h = Math.max(prevHit * transientDecay, gatedHit);
    transient[i] = Math.round(h * 255);
    prevHit = h;
    if (h > 0.45) strongHits++;

    if (includeWave && e > 0.025 && frameAudio[i]) {
      const wav = frameAudio[i];
      const center = frameCenter[i];
      const scopeHalf = Math.max(1, Math.floor(wav.sampleRate * scopeHalfWinSec));
      let localPeak = 0;
      for (let k = 0; k < waveSamples; k++) {
        const frac = k / (waveSamples - 1) - 0.5;
        const idx = center + Math.round(frac * 2 * scopeHalf);
        const s = wav.readMonoSample(idx);
        tmpWave[k] = s;
        const a = Math.abs(s);
        if (a > localPeak) localPeak = a;
      }
      const targetPeak = Math.min(0.95, 0.25 + e * 0.72);
      const gain = localPeak > 1e-4 ? Math.min(18, targetPeak / localPeak) : 0;
      const outBase = i * waveSamples;
      for (let k = 0; k < waveSamples; k++) {
        const v = Math.max(-1, Math.min(1, tmpWave[k] * gain));
        wave[outBase + k] = Math.round(v * 127);
      }
    }
  }

  return {
    fps,
    frameCount,
    waveSamples: includeWave ? waveSamples : 0,
    env,
    transient,
    wave,
    stats: {
      activeFrames,
      strongHits,
      refPeak: Math.round(refPeak * 10000) / 10000,
      clipCount: clips.length,
    },
  };
}
