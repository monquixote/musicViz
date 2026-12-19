/**
 * Pure deterministic math and easing helpers for music video choreography.
 */

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function lerpVec3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function smoothstep(t) {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

export function smoothstepRange(edge0, edge1, x) {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  return smoothstep((x - edge0) / (edge1 - edge0));
}

export function smootherstep(t) {
  const c = clamp01(t);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

export function remap(v, inMin, inMax, outMin, outMax, clamped = true) {
  const raw = inMax === inMin ? 0 : (v - inMin) / (inMax - inMin);
  const t = clamped ? clamp01(raw) : raw;
  return outMin + (outMax - outMin) * t;
}

export function expDecay(dt, rate) {
  return Math.exp(-Math.max(0, dt) * rate);
}

export function windowEnvelope(x, start, end, fadeIn = 0, fadeOut = 0) {
  if (x < start || x > end) return 0;
  const enter = fadeIn > 0 ? smoothstep((x - start) / fadeIn) : 1;
  const exit = fadeOut > 0 ? 1 - smoothstep((x - (end - fadeOut)) / fadeOut) : 1;
  return clamp01(enter * exit);
}
