import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  clamp,
  clamp01,
  lerp,
  lerpVec3,
  lerpAngle,
  smoothstep,
  smoothstepRange,
  smootherstep,
  remap,
  expDecay,
  windowEnvelope,
  mulberry32,
  hash2,
  createNoise3D,
  AudioAnalysisSampler,
  BeatClock,
  CameraTrack,
  addCameraRumble,
  MoodTrack,
  DistanceLUT,
  PulseTrack,
} from '../src/index.js';

test('easing helpers produce expected values', () => {
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp01(-0.5), 0);
  assert.equal(lerp(10, 20, 0.25), 12.5);
  assert.deepEqual(lerpVec3([0, 0, 0], [10, 20, 30], 0.5), [5, 10, 15]);
  const a = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(a) - Math.PI) < 1e-6);
  assert.equal(smoothstep(0), 0);
  assert.equal(smoothstep(0.5), 0.5);
  assert.equal(smoothstep(1), 1);
  assert.equal(smoothstepRange(10, 20, 15), 0.5);
  assert.equal(smootherstep(0.5), 0.5);
  assert.equal(remap(5, 0, 10, 100, 200), 150);
  assert.ok(expDecay(1, 2) < expDecay(0.5, 2));
  assert.equal(windowEnvelope(5, 10, 20, 2, 2), 0);
  assert.equal(windowEnvelope(15, 10, 20, 2, 2), 1);
});

test('noise and PRNG are strictly deterministic', () => {
  const r1 = mulberry32(12345);
  const r2 = mulberry32(12345);
  for (let i = 0; i < 10; i++) {
    assert.equal(r1(), r2());
  }
  assert.equal(hash2(3.1, 7.2), hash2(3.1, 7.2));

  const n1 = createNoise3D(42);
  const n2 = createNoise3D(42);
  assert.equal(n1.noise3D(1.2, 3.4, 5.6), n2.noise3D(1.2, 3.4, 5.6));
  assert.equal(n1.fbm3D(0.5, 1.5, 2.5), n2.fbm3D(0.5, 1.5, 2.5));
  assert.equal(n1.ridgedFbm3D(0.5, 1.5, 2.5), n2.ridgedFbm3D(0.5, 1.5, 2.5));
});

test('AudioAnalysisSampler smooths and holds peaks deterministically', () => {
  const frames = [];
  for (let i = 0; i < 30; i++) {
    const spike = i === 10 ? 1 : 0;
    frames.push({
      rms: spike,
      low: spike,
      mid: 0.2,
      high: 0.1,
      kick: spike,
      snare: 0,
      bands: Array.from({ length: 16 }, (_, b) => (b === 0 ? spike : 0.1)),
    });
  }
  const sampler = new AudioAnalysisSampler({ fps: 60, frameCount: 30, duration: 0.5, frames }, { peakHoldFrames: 10 });
  const atSpike = sampler.sampleAtTime(10 / 60);
  assert.ok(atSpike.rms > 0.3 && atSpike.rms < 0.4, `expected TRI_5 weight 3/9, got ${atSpike.rms}`);
  assert.ok(atSpike.kick > 0.4 && atSpike.kick < 0.6, `expected TRI_3 weight 0.5, got ${atSpike.kick}`);
  assert.equal(atSpike.peakBands[0], 1);

  const afterSpike = sampler.sampleAtTime(15 / 60);
  assert.equal(afterSpike.peakBands[0], 1, 'peak-hold should persist within 10 frames');
  const pastHold = sampler.sampleAtTime(25 / 60);
  assert.equal(pastHold.peakBands[0], 0, 'peak-hold should release after 10 frames');
});

test('BeatClock converts seconds, bars, beats, and sections', () => {
  const clock = new BeatClock({
    bpm: 120,
    beatsPerBar: 4,
    sections: [
      { name: 'Drop', startBar: 9 },
      { name: 'Intro', startBar: 1 },
    ],
  });
  assert.equal(clock.beatSec, 0.5);
  assert.equal(clock.barSec, 2.0);
  assert.equal(clock.barToSec(1), 0);
  assert.equal(clock.barToSec(9), 16);
  assert.equal(clock.secToBar(16), 9);

  const info = clock.getTimeInfo(17.0);
  assert.equal(info.bar, 9);
  assert.equal(info.beatInBar, 3);
  assert.equal(info.section, 'Drop');
  assert.equal(info.sectionIndex, 1);
});

test('CameraTrack crossfades cleanly and applies deterministic rumble', () => {
  const track = new CameraTrack([
    {
      startBar: 1,
      blendBars: 0,
      eval: () => ({ position: [0, 0, 10], lookAt: [0, 0, 0], fov: 50 }),
    },
    {
      startBar: 5,
      blendBars: 2,
      eval: () => ({ position: [10, 0, 10], lookAt: [0, 0, 0], fov: 60 }),
    },
  ]);

  const mid = track.evaluate(6);
  assert.equal(mid.position[0], 5);
  assert.equal(mid.fov, 55);

  const r1 = addCameraRumble({ position: [0, 0, 10], lookAt: [0, 0, 0], fov: 50, roll: 0 }, 1.23, 0.05);
  const r2 = addCameraRumble({ position: [0, 0, 10], lookAt: [0, 0, 0], fov: 50, roll: 0 }, 1.23, 0.05);
  assert.deepEqual(r1, r2);
});

test('MoodTrack normalizes hex/numeric colors and blends moods', () => {
  const moods = new MoodTrack([
    {
      startBar: 1,
      blendBars: 0,
      mood: { bgColor: '#000000', fogDensity: 0.02, skyZenith: 0x000000 },
    },
    {
      startBar: 3,
      blendBars: 2,
      mood: { bgColor: '#ffffff', fogDensity: 0.04, skyZenith: 0xffffff },
    },
  ]);

  const mid = moods.evaluate(4);
  assert.ok(mid.bgColor instanceof THREE.Color);
  assert.ok(mid.skyZenith instanceof THREE.Color);
  assert.ok(Math.abs(mid.bgColor.r - 0.5) < 0.01);
  assert.ok(Math.abs(mid.fogDensity - 0.03) < 1e-6);
});

test('DistanceLUT integrates constant and linear velocity accurately', () => {
  const lut = new DistanceLUT((t) => t * 10, 4, 120);
  // Integral of 10t from 0 to 4 = 5 * 16 = 80
  assert.ok(Math.abs(lut.totalDistance - 80) < 0.05);
  assert.ok(Math.abs(lut.distanceAt(2) - 20) < 0.05);
});

test('PulseTrack evaluates bar and bar-beat triggers', () => {
  const clock = new BeatClock({ bpm: 120, beatsPerBar: 4 });
  const track = PulseTrack.fromBarBeatRanges([{ startBar: 2, endBar: 2, beats: [1, 3] }], clock);
  // Bar 2 beat 1 = 2.0s
  assert.equal(track.evaluate(0.5).pulse, 0);
  const atHit = track.evaluate(2.03);
  assert.ok(atHit.pulse > 0.95);
  const decaying = track.evaluate(2.4);
  assert.ok(decaying.pulse > 0.1 && decaying.pulse < 0.5);
});
