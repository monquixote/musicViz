import { clamp01, smoothstep } from '../math/easing.js';

/**
 * Deterministic attack-decay reaction envelopes aligned to bar/beat trigger times
 * (e.g., boost pads, drum hits, punching bag impacts, light flashes).
 */
export class PulseTrack {
  constructor(
    timesSec,
    { preAttackSec = 0.05, attackSec = 0.08, decayRate = 3.8, maxAgeSec = 1.2 } = {}
  ) {
    this.times = [...timesSec].sort((a, b) => a - b);
    this.preAttackSec = preAttackSec;
    this.attackSec = Math.max(0.001, attackSec);
    this.decayRate = decayRate;
    this.maxAgeSec = maxAgeSec;
  }

  static fromBars(bars, beatClock, opts) {
    const times = bars.map((b) => beatClock.barToSec(b));
    return new PulseTrack(times, opts);
  }

  static fromBarBeatRanges(ranges, beatClock, opts) {
    const times = [];
    for (const r of ranges) {
      for (let b = r.startBar; b <= r.endBar; b++) {
        const barStart = beatClock.barToSec(b);
        for (const beat of r.beats) {
          times.push(Number((barStart + (beat - 1) * beatClock.beatSec).toFixed(4)));
        }
      }
    }
    return new PulseTrack(times, opts);
  }

  evaluate(t) {
    let bestPulse = 0;
    let bestIdx = -1;
    let bestAge = 0;

    const attackEnd = this.attackSec - this.preAttackSec;
    for (let i = 0; i < this.times.length; i++) {
      const dt = t - this.times[i];
      if (dt < -this.preAttackSec || dt > this.maxAgeSec) continue;
      const attack = smoothstep((dt + this.preAttackSec) / this.attackSec);
      const decay = dt > attackEnd ? Math.exp(-(dt - attackEnd) * this.decayRate) : 1.0;
      const val = attack * decay;
      if (val > bestPulse) {
        bestPulse = val;
        bestIdx = i;
        bestAge = dt;
      }
    }

    return { pulse: clamp01(bestPulse), index: bestIdx, age: bestAge };
  }
}
