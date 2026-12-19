/**
 * Precomputed 120Hz trapezoidal cumulative integral of a deterministic velocity function v(t).
 * Allows exact O(1) scrubbing and deterministic offline rendering of travel distance.
 */
export class DistanceLUT {
  constructor(speedFn, durationSec, hz = 120) {
    this.duration = Math.max(0, durationSec);
    this.hz = hz;
    const len = Math.ceil(this.duration * hz) + 4;
    this._lut = new Float64Array(len);

    let acc = 0;
    const dt = 1 / hz;
    for (let i = 1; i < len; i++) {
      const v0 = speedFn((i - 1) * dt);
      const v1 = speedFn(i * dt);
      acc += 0.5 * (v0 + v1) * dt;
      this._lut[i] = acc;
    }
  }

  distanceAt(t) {
    const clamped = Math.max(0, Math.min(this.duration, t));
    const pos = clamped * this.hz;
    const i0 = Math.floor(pos);
    const i1 = Math.min(this._lut.length - 1, i0 + 1);
    const frac = pos - i0;
    return this._lut[i0] + (this._lut[i1] - this._lut[i0]) * frac;
  }

  get totalDistance() {
    return this.distanceAt(this.duration);
  }
}
