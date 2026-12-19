import * as THREE from 'three';
import { lerp, smoothstep } from '../math/easing.js';

const COLOR_SUFFIX_RE = /(Color|Sky|Ground|Zenith|Horizon)$/;

function isColorKey(key, value, explicitSet) {
  if (value instanceof THREE.Color) return true;
  if (explicitSet.has(key)) return true;
  if (typeof value === 'string' && value.startsWith('#')) return true;
  if (COLOR_SUFFIX_RE.test(key) && (typeof value === 'number' || typeof value === 'string')) {
    return true;
  }
  return false;
}

function normalizeMood(mood, explicitSet) {
  const out = {};
  for (const [key, value] of Object.entries(mood)) {
    if (isColorKey(key, value, explicitSet)) {
      out[key] = value instanceof THREE.Color ? value.clone() : new THREE.Color(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Smoothly blends color, lighting, fog, and post-processing mood presets across bars.
 */
export class MoodTrack {
  constructor(segments, { colorKeys = [] } = {}) {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new Error('MoodTrack requires at least one segment');
    }
    const explicitSet = new Set(colorKeys);
    this.segments = [...segments]
      .map((s) => ({
        startBar: s.startBar,
        blendBars: s.blendBars ?? 4,
        mood: normalizeMood(s.mood, explicitSet),
      }))
      .sort((a, b) => a.startBar - b.startBar);
  }

  _cloneMood(mood) {
    const out = {};
    for (const [key, val] of Object.entries(mood)) {
      out[key] = val instanceof THREE.Color ? val.clone() : val;
    }
    return out;
  }

  _blendMoods(a, b, u) {
    const out = {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const va = a[key];
      const vb = b[key];
      if (va instanceof THREE.Color && vb instanceof THREE.Color) {
        out[key] = va.clone().lerp(vb, u);
      } else if (typeof va === 'number' && typeof vb === 'number') {
        out[key] = lerp(va, vb, u);
      } else {
        out[key] = u < 0.5 ? (va !== undefined ? va : vb) : (vb !== undefined ? vb : va);
      }
    }
    return out;
  }

  evaluate(barFloat) {
    const segs = this.segments;
    let idx = 0;
    for (let i = 1; i < segs.length; i++) {
      if (barFloat >= segs[i].startBar) idx = i;
    }

    const currSeg = segs[idx];
    if (idx > 0 && currSeg.blendBars > 0 && barFloat < currSeg.startBar + currSeg.blendBars) {
      const u = smoothstep((barFloat - currSeg.startBar) / currSeg.blendBars);
      return this._blendMoods(segs[idx - 1].mood, currSeg.mood, u);
    }
    return this._cloneMood(currSeg.mood);
  }
}
