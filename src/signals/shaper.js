/**
 * Deterministic per-wire signal shaper for declarative `patch.json` routing.
 * Applies noise gate (smoothstep), curve exponent, gain, optional invert, and clamp.
 * Zero allocations — safe inside 60fps preview & headless render loops.
 */

import { clamp, smoothstepRange } from '../math/easing.js';

/**
 * Shapes a normalized scalar value (typically 0..1) using a wire configuration object.
 *
 * Wire options:
 * - `gate` (number, default 0): noise-floor cutoff (0..1)
 * - `gateSoftness` (number, default 0.08): smoothstep transition width above `gate`
 * - `curve` (number, default 1): power curve exponent (>1 sharpens peaks, <1 lifts quiet detail)
 * - `gain` (number, default 1): output multiplier
 * - `offset` (number, default 0): additive bias after gain
 * - `invert` (boolean, default false): flips 0..1 -> 1..0 before gain/clamp
 * - `min` (number, default 0): lower clamp bound
 * - `max` (number, default 1): upper clamp bound
 */
export function shapeScalar(value, wire) {
  let v = Number.isFinite(value) ? value : 0;
  if (!wire) return v;

  const gate = wire.gate ?? 0;
  if (gate > 0) {
    const softness = Math.max(0.001, wire.gateSoftness ?? 0.08);
    const g = smoothstepRange(gate, gate + softness, Math.abs(v));
    v *= g;
  }

  const curve = wire.curve ?? 1;
  if (curve !== 1 && curve > 0) {
    const sign = v < 0 ? -1 : 1;
    v = sign * Math.pow(Math.abs(v), curve);
  }

  if (wire.invert) {
    v = 1 - v;
  }

  const gain = wire.gain ?? 1;
  const offset = wire.offset ?? 0;
  v = v * gain + offset;

  const min = wire.min ?? 0;
  const max = wire.max ?? 1;
  return clamp(v, min, max);
}

/**
 * Offline/setup-time deterministic fast-attack / smooth-release envelope follower.
 * @param {ArrayLike<number>} raw
 * @param {{ attack?: number, release?: number }} [opts]
 * @returns {Float32Array}
 */
export function bakeEnvelope(raw, { attack = 0.42, release = 0.14 } = {}) {
  const len = raw.length;
  const out = new Float32Array(len);
  let state = 0;
  for (let i = 0; i < len; i++) {
    const target = raw[i] || 0;
    const coef = target > state ? attack : release;
    state += (target - state) * coef;
    out[i] = state;
  }
  return out;
}
