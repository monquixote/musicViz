/**
 * Zero-dependency isomorphic 16-band log FFT master audio analyzer (Node + Browser).
 * Produces output 100% compatible with `AudioAnalysisSampler` and `music-viz analyze`.
 */

import { normalizeAudioSource, resampleMonoLinear } from './wav.js';

export const ENVELOPE_PRESETS = {
  standard: {
    lowAttack: 0.25, lowRelease: 0.84,
    midAttack: 0.25, midRelease: 0.84,
    highAttack: 0.20, highRelease: 0.82,
    rmsAttack: 0.30, rmsRelease: 0.86,
    bandAttack: 0.20, bandRelease: 0.82,
    kickThresh: 0.08, kickGain: 4.5, kickDecay: 0.80,
    snareThresh: 0.07, snareGain: 4.5, snareDecay: 0.78,
  },
  fast: {
    lowAttack: 0.20, lowRelease: 0.78,
    midAttack: 0.20, midRelease: 0.80,
    highAttack: 0.15, highRelease: 0.76,
    rmsAttack: 0.25, rmsRelease: 0.82,
    bandAttack: 0.18, bandRelease: 0.78,
    kickThresh: 0.075, kickGain: 4.8, kickDecay: 0.72,
    snareThresh: 0.065, snareGain: 4.8, snareDecay: 0.70,
  },
  ambient: {
    lowAttack: 0.40, lowRelease: 0.90,
    midAttack: 0.40, midRelease: 0.90,
    highAttack: 0.35, highRelease: 0.88,
    rmsAttack: 0.42, rmsRelease: 0.92,
    bandAttack: 0.35, bandRelease: 0.89,
    kickThresh: 0.10, kickGain: 3.8, kickDecay: 0.86,
    snareThresh: 0.09, snareGain: 3.8, snareDecay: 0.84,
  },
};

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function percentile(values, p) {
  const sorted = Float32Array.from(values);
  sorted.sort();
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Math.max(sorted[idx] || 1e-4, 1e-4);
}

/**
 * Analyzes a master audio source into `AudioAnalysisSampler`-compatible JSON data.
 *
 * @param {object | ArrayBuffer | Uint8Array} audioInput - decoded WAV, AudioBuffer, or `{ samples, sampleRate }`
 * @param {object} [options]
 * @param {number} [options.fps=60]
 * @param {number} [options.bpm=120]
 * @param {number} [options.beatsPerBar=4]
 * @param {string} [options.preset] - 'standard' | 'fast' | 'ambient'
 * @param {object} [options.envelope] - optional envelope overrides
 * @param {number} [options.numBands=16]
 * @param {number} [options.fftSize=1024]
 * @param {number} [options.analysisSampleRate=22050]
 */
export function analyzeMasterAudio(audioInput, options = {}) {
  const source = normalizeAudioSource(audioInput);
  if (!source) {
    throw new Error('analyzeMasterAudio requires a valid audio source.');
  }

  const fps = options.fps ?? 60;
  const bpm = options.bpm ?? 120;
  const beatsPerBar = options.beatsPerBar ?? 4;
  const numBands = options.numBands ?? 16;
  const fftSize = options.fftSize ?? 1024;
  const sampleRate = options.analysisSampleRate ?? 22050;
  const presetName = options.preset ?? (bpm >= 150 ? 'fast' : 'standard');
  const basePreset = ENVELOPE_PRESETS[presetName];
  if (!basePreset) {
    throw new Error(`Unknown preset "${presetName}". Expected standard, fast, or ambient.`);
  }
  const env = { ...basePreset, ...options.envelope };

  const monoRaw = source.toMonoFloat32();
  const samples = resampleMonoLinear(monoRaw, source.sampleRate, sampleRate);
  const totalSamples = samples.length;
  const duration = source.duration;
  const frameCount = Math.max(1, Math.round(duration * fps));

  // Hann window
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const halfBins = fftSize >> 1;
  const minFreq = 32;
  const maxFreq = 10000;
  const bandRanges = [];
  for (let b = 0; b < numBands; b++) {
    const f0 = minFreq * Math.pow(maxFreq / minFreq, b / numBands);
    const f1 = minFreq * Math.pow(maxFreq / minFreq, (b + 1) / numBands);
    const k0 = Math.max(1, Math.floor(f0 / binHz));
    const k1 = Math.min(halfBins - 1, Math.max(k0, Math.ceil(f1 / binHz)));
    bandRanges.push([k0, k1]);
  }

  function avgBandEnergy(mag, hzLow, hzHigh) {
    const k0 = Math.max(1, Math.floor(hzLow / binHz));
    const k1 = Math.min(halfBins - 1, Math.ceil(hzHigh / binHz));
    let sum = 0;
    let count = 0;
    for (let k = k0; k <= k1; k++) {
      sum += mag[k];
      count++;
    }
    return count > 0 ? sum / count : 0;
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const mag = new Float32Array(halfBins);
  const halfFft = fftSize >> 1;

  const rawRms = new Float32Array(frameCount);
  const rawLow = new Float32Array(frameCount);
  const rawMid = new Float32Array(frameCount);
  const rawHigh = new Float32Array(frameCount);
  const rawBands = new Array(numBands);
  for (let b = 0; b < numBands; b++) rawBands[b] = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f / fps) * sampleRate);
    const start = center - halfFft;
    let sqSum = 0;

    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const s = idx >= 0 && idx < totalSamples ? samples[idx] : 0;
      sqSum += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }

    fftRadix2(re, im);

    for (let k = 0; k < halfBins; k++) {
      mag[k] = Math.hypot(re[k], im[k]) / (fftSize * 0.25);
    }

    rawRms[f] = Math.sqrt(sqSum / fftSize);
    rawLow[f] = avgBandEnergy(mag, 20, 140);
    rawMid[f] = avgBandEnergy(mag, 180, 2200);
    rawHigh[f] = avgBandEnergy(mag, 2500, 10000);

    for (let b = 0; b < numBands; b++) {
      const [k0, k1] = bandRanges[b];
      let peak = 0;
      let sum = 0;
      for (let k = k0; k <= k1; k++) {
        sum += mag[k];
        if (mag[k] > peak) peak = mag[k];
      }
      const val = (sum / (k1 - k0 + 1)) * 0.6 + peak * 0.4;
      rawBands[b][f] = Math.log1p(val * 12);
    }
  }

  const bandScale = new Float32Array(numBands);
  for (let b = 0; b < numBands; b++) {
    bandScale[b] = percentile(rawBands[b], 0.985);
  }
  const lowScale = percentile(rawLow, 0.99);
  const midScale = percentile(rawMid, 0.99);
  const highScale = percentile(rawHigh, 0.99);
  const rmsScale = percentile(rawRms, 0.99);

  const q = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;

  const smoothBands = new Float32Array(numBands);
  let prevLow = 0;
  let prevMidHigh = 0;
  let kickEnv = 0;
  let snareEnv = 0;
  let smoothLow = 0;
  let smoothMid = 0;
  let smoothHigh = 0;
  let smoothRms = 0;

  const frames = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const lowN = Math.min(1, rawLow[i] / lowScale);
    const midN = Math.min(1, rawMid[i] / midScale);
    const highN = Math.min(1, rawHigh[i] / highScale);
    const rmsN = Math.min(1, rawRms[i] / rmsScale);

    smoothLow =
      lowN > smoothLow
        ? smoothLow * env.lowAttack + lowN * (1 - env.lowAttack)
        : smoothLow * env.lowRelease + lowN * (1 - env.lowRelease);
    smoothMid =
      midN > smoothMid
        ? smoothMid * env.midAttack + midN * (1 - env.midAttack)
        : smoothMid * env.midRelease + midN * (1 - env.midRelease);
    smoothHigh =
      highN > smoothHigh
        ? smoothHigh * env.highAttack + highN * (1 - env.highAttack)
        : smoothHigh * env.highRelease + highN * (1 - env.highRelease);
    smoothRms =
      rmsN > smoothRms
        ? smoothRms * env.rmsAttack + rmsN * (1 - env.rmsAttack)
        : smoothRms * env.rmsRelease + rmsN * (1 - env.rmsRelease);

    const lowFlux = Math.max(0, lowN - prevLow);
    const midHighN = midN * 0.45 + highN * 0.55;
    const mhFlux = Math.max(0, midHighN - prevMidHigh);
    prevLow = lowN;
    prevMidHigh = midHighN;

    const kickTrig = lowFlux > env.kickThresh ? Math.min(1, lowFlux * env.kickGain) : 0;
    const snareTrig = mhFlux > env.snareThresh ? Math.min(1, mhFlux * env.snareGain) : 0;
    kickEnv = Math.max(kickTrig, kickEnv * env.kickDecay);
    snareEnv = Math.max(snareTrig, snareEnv * env.snareDecay);

    const outBands = new Array(numBands);
    for (let b = 0; b < numBands; b++) {
      const target = Math.min(1, rawBands[b][i] / bandScale[b]);
      smoothBands[b] =
        target > smoothBands[b]
          ? smoothBands[b] * env.bandAttack + target * (1 - env.bandAttack)
          : smoothBands[b] * env.bandRelease + target * (1 - env.bandRelease);
      outBands[b] = q(smoothBands[b]);
    }

    frames[i] = {
      rms: q(smoothRms),
      low: q(smoothLow),
      mid: q(smoothMid),
      high: q(smoothHigh),
      kick: q(kickEnv),
      snare: q(snareEnv),
      bands: outBands,
    };
  }

  return {
    fps,
    bpm,
    beatsPerBar,
    numBands,
    preset: presetName,
    duration: Number(duration.toFixed(3)),
    frameCount,
    frames,
  };
}
