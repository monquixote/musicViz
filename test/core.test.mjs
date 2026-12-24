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
  GltfBeatRig,
  mergeStaticGroup,
  createSharedLightRig,
  assertDeterministic,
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

function createSyntheticGltf() {
  const root = new THREE.Group();
  const rootBone = new THREE.Bone();
  rootBone.name = 'Root';
  const headBone = new THREE.Bone();
  headBone.name = 'Head';
  headBone.position.set(0, 1, 0);
  const footBone = new THREE.Bone();
  footBone.name = 'FootL';
  footBone.position.set(0.2, -0.5, 0);
  rootBone.add(headBone);
  rootBone.add(footBone);
  root.add(rootBone);

  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.add(rootBone);
  mesh.bind(new THREE.Skeleton([rootBone, headBone, footBone]));
  root.add(mesh);

  // Constant-quaternion clip to trigger Three.js PropertyMixer skip cache on repeated frames
  const idleTrack = new THREE.QuaternionKeyframeTrack(
    'Head.quaternion',
    [0, 1],
    [0, 0, 0, 1, 0, 0, 0, 1]
  );
  const idleClip = new THREE.AnimationClip('Idle', 1.0, [idleTrack]);

  // Moving clip for locomotion blend check
  const runTrack = new THREE.VectorKeyframeTrack(
    'FootL.position',
    [0, 0.5, 1.0],
    [0.2, -0.5, -0.4, 0.2, -0.5, 0.4, 0.2, -0.5, -0.4]
  );
  const runClip = new THREE.AnimationClip('Run', 1.0, [runTrack]);

  return { scene: root, animations: [idleClip, runClip] };
}

test('GltfBeatRig.cloneFrom creates independent rigs and mixes', () => {
  const gltf = createSyntheticGltf();
  const a = GltfBeatRig.cloneFrom(gltf, { bpm: 120, scale: 1 });
  const b = GltfBeatRig.cloneFrom(gltf, { bpm: 120, scale: 2 });
  assert.notEqual(a.root, b.root);
  assert.notEqual(a.mixer, b.mixer);
  assert.notEqual(a.bones.Head, b.bones.Head);
  a.root.position.x = 5;
  assert.equal(b.root.position.x, 0);
});

test('GltfBeatRig.getBoneWorldPosition accounts for moved parent wrapper', () => {
  const gltf = createSyntheticGltf();
  const rig = GltfBeatRig.cloneFrom(gltf, { bpm: 120, scale: 1 });
  const wrapper = new THREE.Group();
  wrapper.position.set(10, 2, -5);
  wrapper.add(rig.root);

  const out = new THREE.Vector3();
  const found = rig.getBoneWorldPosition('Head', out);
  assert.equal(found, true);
  assert.ok(Math.abs(out.x - 10) < 1e-5);
  assert.ok(Math.abs(out.y - 3) < 1e-5);
  assert.ok(Math.abs(out.z + 5) < 1e-5);

  wrapper.position.set(20, 4, 3);
  rig.getBoneWorldPosition('Head', out);
  assert.ok(Math.abs(out.x - 20) < 1e-5, `expected stale parent matrix fix (20), got ${out.x}`);
  assert.ok(Math.abs(out.y - 5) < 1e-5);
  assert.ok(Math.abs(out.z - 3) < 1e-5);
});

test('GltfBeatRig overlay snapshot/restore eliminates PropertyMixer drift', () => {
  const gltf = createSyntheticGltf();
  const rig = GltfBeatRig.cloneFrom(gltf, { bpm: 120 });
  const overlayQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.15);

  const evalFrame = (t) => {
    rig.applyPose(t, { clip: 'Idle', beatsPerCycle: 2 });
    rig.saveOverlayBones(['Head']);
    rig.bones.Head.quaternion.multiply(overlayQuat);
    return { headQ: rig.bones.Head.quaternion.clone() };
  };

  const res = assertDeterministic(evalFrame, 1.0, {
    startT: 0,
    step: 1 / 30,
    epsilon: 1e-5,
    label: 'GltfBeatRig overlay',
  });
  assert.equal(res.ok, true);
});

test('GltfBeatRig.blendLocomotion guards walkAct === runAct', () => {
  const gltf = createSyntheticGltf();
  const rig = GltfBeatRig.cloneFrom(gltf, { bpm: 120 });
  const runAct = rig.actions.get('Run');

  // Shared clip for both walk and run, runBlend = 0 should NOT zero out weight!
  rig.blendLocomotion({
    idle: 'Idle',
    walk: 'Run',
    run: 'Run',
    moveWeight: 1,
    runBlend: 0,
    stridePhase: 0.5,
  });

  assert.equal(runAct.isRunning(), true);
  assert.ok(Math.abs(runAct.weight - 1) < 1e-6);
  assert.ok(
    Math.abs(rig.bones.FootL.position.z - 0.4) < 1e-4,
    `expected FootL.position.z ~ 0.4, got ${rig.bones.FootL.position.z}`
  );
});

test('GltfBeatRig.clampToFloor lifts wrapper and skips scaled-down bones', () => {
  const gltf = createSyntheticGltf();
  const rig = GltfBeatRig.cloneFrom(gltf, { bpm: 120 });
  const wrapper = new THREE.Group();
  wrapper.position.set(0, 0.2, 0);
  wrapper.add(rig.root);

  // FootL is at local y=-0.5 relative to Root => world y=-0.3 before clamp
  const lift = rig.clampToFloor(
    wrapper,
    0,
    [
      ['FootL', 0, -0.1, 0, 0.05], // bottom at -0.3 - 0.1 - 0.05 = -0.45
      ['Head', 0, -5, 0, 1],       // scaled down below -> must be skipped
    ],
    { margin: 0.01 }
  );
  // First verify Head would have caused a huge lift if not hidden; test hidden bone explicitly:
  assert.ok(lift > 4, 'unhidden probe should lift');

  wrapper.position.set(0, 0.2, 0);
  rig.bones.Head.scale.setScalar(0);
  const lift2 = rig.clampToFloor(
    wrapper,
    0,
    [
      ['FootL', 0, -0.1, 0, 0.05],
      ['Head', 0, -5, 0, 1],
    ],
    { margin: 0.01 }
  );
  assert.ok(Math.abs(lift2 - 0.46) < 1e-5, `expected lift ~0.46, got ${lift2}`);
  assert.ok(Math.abs(wrapper.position.y - 0.66) < 1e-5);
});

test('mergeStaticGroup merges shared-material meshes and preserves excluded subtrees', () => {
  const root = new THREE.Group();
  const matA = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  const matB = new THREE.MeshBasicMaterial({ color: 0x00ff00 });

  const m1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matA);
  const m2Geo = new THREE.BoxGeometry(1, 1, 1);
  m2Geo.deleteAttribute('uv'); // verify missing UV zero-fill works
  const m2 = new THREE.Mesh(m2Geo, matA);
  m2.position.set(2, 0, 0);

  const mOther = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matB);
  const dynGroup = new THREE.Group();
  const dynMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matA);
  dynGroup.add(dynMesh);

  root.add(m1, m2, mOther, dynGroup);

  const result = mergeStaticGroup(root, [dynGroup]);
  assert.equal(result.mergedCount, 1);
  assert.equal(result.removedCount, 2);
  assert.equal(result.mergedMeshes.length, 1);
  assert.equal(dynGroup.children.length, 1);
  assert.equal(dynGroup.children[0], dynMesh);
  assert.ok(root.children.includes(mOther));
});

test('createSharedLightRig allocates named PointLights and resets cleanly', () => {
  const scene = new THREE.Scene();
  const rig = createSharedLightRig(scene, { names: ['a', 'b'], intensity: 10, distance: 25 });
  assert.equal(rig.lights.length, 2);
  assert.equal(scene.children.length, 2);
  rig.claims.a = true;
  rig.byName.a.intensity = 40;
  rig.reset();
  assert.equal(rig.byName.a.intensity, 0);
  assert.equal(rig.byName.b.intensity, 0);
  assert.equal(rig.claims.a, false);
  rig.dispose();
  assert.equal(scene.children.length, 0);
});

test('assertDeterministic passes for pure functions and catches drift', () => {
  const pure = (t) => ({ v: new THREE.Vector3(Math.sin(t), Math.cos(t), t * 2) });
  assert.equal(assertDeterministic(pure, 1.5).ok, true);

  let drift = 0;
  const stateful = (t) => {
    drift += 0.01;
    return { x: t + drift };
  };
  assert.throws(
    () => assertDeterministic(stateful, 0.5, { step: 0.1, label: 'leaky' }),
    /Determinism check failed for leaky/
  );
});
