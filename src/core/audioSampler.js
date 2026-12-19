/**
 * Deterministic temporal-smoothed sampler for pre-analyzed audio JSON data.
 * Uses zero per-frame allocations so scrubbing and 60fps offline rendering stay fast and reproducible.
 */

const TRI_5 = [1 / 9, 2 / 9, 3 / 9, 2 / 9, 1 / 9];
const TRI_3 = [0.25, 0.5, 0.25];

export class AudioAnalysisSampler {
  constructor(analysisData, { peakHoldFrames = 10 } = {}) {
    if (!analysisData || !Array.isArray(analysisData.frames) || analysisData.frames.length === 0) {
      throw new Error('AudioAnalysisSampler requires non-empty analysisData.frames');
    }

    this._frames = analysisData.frames;
    this.fps = analysisData.fps ?? 60;
    this.frameCount = analysisData.frameCount ?? this._frames.length;
    this.duration = analysisData.duration ?? this.frameCount / this.fps;
    this.numBands = analysisData.numBands ?? this._frames[0].bands?.length ?? 16;
    this._peakHoldFrames = Math.max(0, Math.floor(peakHoldFrames));

    this._tmpBands0 = new Array(this.numBands).fill(0);
    this._tmpBands1 = new Array(this.numBands).fill(0);
    this._s0 = { rms: 0, low: 0, mid: 0, high: 0, kick: 0, snare: 0 };
    this._s1 = { rms: 0, low: 0, mid: 0, high: 0, kick: 0, snare: 0 };

    this._out = {
      rms: 0,
      low: 0,
      mid: 0,
      high: 0,
      kick: 0,
      snare: 0,
      bands: new Array(this.numBands).fill(0),
      peakBands: new Array(this.numBands).fill(0),
    };
  }

  _sampleSmoothedAtIndex(centerIdx, outScalars, outBands) {
    const frames = this._frames;
    const maxIdx = frames.length - 1;
    const numBands = this.numBands;

    let rms = 0;
    let low = 0;
    let mid = 0;
    let high = 0;
    for (let k = 0; k < numBands; k++) outBands[k] = 0;

    for (let o = -2; o <= 2; o++) {
      const w = TRI_5[o + 2];
      const fr = frames[Math.max(0, Math.min(maxIdx, centerIdx + o))];
      rms += (fr.rms ?? 0) * w;
      low += (fr.low ?? 0) * w;
      mid += (fr.mid ?? 0) * w;
      high += (fr.high ?? 0) * w;
      const b = fr.bands;
      if (b) {
        for (let k = 0; k < numBands; k++) {
          outBands[k] += (b[k] ?? 0) * w;
        }
      }
    }

    let kick = 0;
    let snare = 0;
    for (let o = -1; o <= 1; o++) {
      const w = TRI_3[o + 1];
      const fr = frames[Math.max(0, Math.min(maxIdx, centerIdx + o))];
      kick += (fr.kick ?? 0) * w;
      snare += (fr.snare ?? 0) * w;
    }

    outScalars.rms = rms;
    outScalars.low = low;
    outScalars.mid = mid;
    outScalars.high = high;
    outScalars.kick = kick;
    outScalars.snare = snare;
  }

  sampleAtTime(t) {
    const frames = this._frames;
    const maxIdx = frames.length - 1;
    const pos = Math.max(0, Math.min(maxIdx, t * this.fps));
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(maxIdx, idx0 + 1);
    const frac = pos - idx0;

    this._sampleSmoothedAtIndex(idx0, this._s0, this._tmpBands0);
    let s1 = this._s0;
    let bands1 = this._tmpBands0;
    if (idx1 !== idx0) {
      this._sampleSmoothedAtIndex(idx1, this._s1, this._tmpBands1);
      s1 = this._s1;
      bands1 = this._tmpBands1;
    }

    const out = this._out;
    out.rms = this._s0.rms + (s1.rms - this._s0.rms) * frac;
    out.low = this._s0.low + (s1.low - this._s0.low) * frac;
    out.mid = this._s0.mid + (s1.mid - this._s0.mid) * frac;
    out.high = this._s0.high + (s1.high - this._s0.high) * frac;
    out.kick = this._s0.kick + (s1.kick - this._s0.kick) * frac;
    out.snare = this._s0.snare + (s1.snare - this._s0.snare) * frac;

    const numBands = this.numBands;
    for (let k = 0; k < numBands; k++) {
      out.bands[k] = this._tmpBands0[k] + (bands1[k] - this._tmpBands0[k]) * frac;
      out.peakBands[k] = 0;
    }

    const startIdx = Math.max(0, idx0 - this._peakHoldFrames);
    for (let i = startIdx; i <= idx0; i++) {
      const b = frames[i].bands;
      if (!b) continue;
      for (let k = 0; k < numBands; k++) {
        const val = b[k] ?? 0;
        if (val > out.peakBands[k]) {
          out.peakBands[k] = val;
        }
      }
    }

    return out;
  }
}
