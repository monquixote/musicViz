import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

function computeClipTime(clipDur, bpm, t, mode, beatsPerCycle, phase, startTime) {
  if (mode === 'once') {
    const elapsed = Math.max(0, t - (startTime || 0));
    return Math.min(elapsed, Math.max(0, clipDur - 0.001));
  }
  const beatSec = 60 / bpm;
  const cycleSec = Math.max(0.1, (beatsPerCycle || 2) * beatSec);
  const norm = (((t / cycleSec) + (phase || 0)) % 1 + 1) % 1;
  return norm * clipDur;
}

/**
 * Deterministic beat-synced GLTF AnimationMixer wrapper with clip crossfading
 * (distilled from RobotAnimation).
 */
export class GltfBeatRig {
  constructor(
    gltf,
    {
      bpm = 120,
      scale = 1,
      castShadow = true,
      receiveShadow = true,
      disableFrustumCulling = true,
    } = {}
  ) {
    this.bpm = bpm;
    this.root = gltf.scene;
    this.root.scale.setScalar(scale);
    this.bones = {};
    this.meshes = [];

    this.root.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = castShadow;
        obj.receiveShadow = receiveShadow;
        if (disableFrustumCulling) obj.frustumCulled = false;
        this.meshes.push(obj);
      }
      if (obj.isBone) {
        this.bones[obj.name] = obj;
      }
    });

    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = new Map();
    this._overlaySnapshots = new Map();
    this._clampScratch = new THREE.Vector3();
    for (const clip of gltf.animations || []) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
  }

  static cloneFrom(gltf, options = {}) {
    const clonedScene = SkeletonUtils.clone(gltf.scene);
    return new GltfBeatRig(
      { scene: clonedScene, animations: gltf.animations || [] },
      options
    );
  }

  _configureAction(action, weight, t, mode, beatsPerCycle, phase, startTime) {
    const clipDur = Math.max(0.01, action.getClip().duration);
    if (mode === 'once') {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }
    action.enabled = true;
    action.paused = false;
    action.play();
    action.weight = weight;
    action.time = computeClipTime(clipDur, this.bpm, t, mode, beatsPerCycle, phase, startTime);
  }

  getBoneWorldPosition(boneName, outVec) {
    const bone = this.bones[boneName];
    if (!bone) return false;
    bone.updateWorldMatrix(true, false);
    bone.getWorldPosition(outVec);
    return true;
  }

  /**
   * Restores bone transforms previously saved via saveOverlayBones() so
   * Three.js PropertyMixer skip-cache optimizations never accumulate
   * procedural overlays across consecutive frames.
   */
  restoreOverlayBones() {
    for (const [name, snap] of this._overlaySnapshots.entries()) {
      const bone = this.bones[name];
      if (!bone) continue;
      bone.quaternion.copy(snap.quat);
      if (snap.hasPos) {
        bone.position.copy(snap.pos);
      }
    }
  }

  /**
   * Snapshots current clip-evaluated bone quaternions (and optional positions)
   * right after mixer evaluation and before applying procedural bone overlays.
   */
  saveOverlayBones(boneNames, { includePositions = [] } = {}) {
    const names = boneNames ?? Object.keys(this.bones);
    const posSet =
      includePositions instanceof Set ? includePositions : new Set(includePositions);
    for (const name of names) {
      const bone = this.bones[name];
      if (!bone) continue;
      let snap = this._overlaySnapshots.get(name);
      if (!snap) {
        snap = {
          quat: new THREE.Quaternion(),
          pos: new THREE.Vector3(),
          hasPos: false,
        };
        this._overlaySnapshots.set(name, snap);
      }
      snap.quat.copy(bone.quaternion);
      if (posSet.has(name)) {
        snap.hasPos = true;
        snap.pos.copy(bone.position);
      } else {
        snap.hasPos = false;
      }
    }
  }

  /**
   * Blends idle/walk/run locomotion clips deterministically while guarding
   * against shared clip actions (walkAct === runAct) overwriting their weight to 0.
   */
  blendLocomotion({
    idle = 'Idle',
    walk = 'Walk',
    run = 'Run',
    moveWeight = 0,
    runBlend = 0,
    idleTime = null,
    stridePhase = 0,
    t = 0,
    idleBeatsPerCycle = 2,
    autoRestore = true,
  } = {}) {
    if (autoRestore) {
      this.restoreOverlayBones();
    }

    const resolveAction = (ref) => {
      if (!ref) return null;
      if (typeof ref === 'string') return this.actions.get(ref) || null;
      return ref;
    };

    const idleAct = resolveAction(idle);
    const walkAct = resolveAction(walk);
    const runAct = resolveAction(run);

    for (const a of this.actions.values()) {
      if (a !== idleAct && a !== walkAct && a !== runAct) {
        a.stop();
      }
    }

    const mw = Math.max(0, Math.min(1, moveWeight));
    const rb = Math.max(0, Math.min(1, runBlend));
    const phase = ((stridePhase % 1) + 1) % 1;

    const applyAction = (action, weight, time) => {
      if (!action) return;
      if (weight <= 1e-4) {
        action.stop();
        return;
      }
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.enabled = true;
      action.paused = false;
      action.play();
      action.weight = weight;
      action.time = time;
    };

    if (idleAct) {
      const idleDur = Math.max(0.01, idleAct.getClip().duration);
      const resolvedIdleTime =
        idleTime !== null
          ? idleTime
          : computeClipTime(idleDur, this.bpm, t, 'loop', idleBeatsPerCycle, 0, 0);
      applyAction(idleAct, 1 - mw, resolvedIdleTime);
    }

    if (walkAct && runAct && walkAct === runAct) {
      const dur = Math.max(0.01, walkAct.getClip().duration);
      applyAction(walkAct, mw, phase * dur);
    } else {
      if (walkAct) {
        const walkDur = Math.max(0.01, walkAct.getClip().duration);
        applyAction(walkAct, mw * (1 - rb), phase * walkDur);
      }
      if (runAct) {
        const runDur = Math.max(0.01, runAct.getClip().duration);
        applyAction(runAct, mw * rb, phase * runDur);
      }
    }

    this.mixer.time = 0;
    this.mixer.update(0);
    return { idleAct, walkAct, runAct };
  }

  /**
   * Prevents skinned characters from clipping through the floor by evaluating
   * bone-local sphere probes in world space and lifting wrapper.position.y if needed.
   */
  clampToFloor(
    wrapper,
    floorY,
    probes,
    { margin = 0.005, minBoneScale = 0.05, maxLift = Infinity } = {}
  ) {
    wrapper.updateMatrixWorld(true);
    let minY = Infinity;

    for (const probe of probes) {
      let boneName;
      let lx = 0;
      let ly = 0;
      let lz = 0;
      let radius = 0;
      if (Array.isArray(probe)) {
        [boneName, lx = 0, ly = 0, lz = 0, radius = 0] = probe;
      } else {
        boneName = probe.bone;
        [lx = 0, ly = 0, lz = 0] = probe.offset || [];
        radius = probe.radius || 0;
      }

      const bone = this.bones[boneName];
      if (!bone) continue;
      if (
        bone.scale.x < minBoneScale ||
        bone.scale.y < minBoneScale ||
        bone.scale.z < minBoneScale
      ) {
        continue;
      }

      this._clampScratch.set(lx, ly, lz).applyMatrix4(bone.matrixWorld);
      const bottomY = this._clampScratch.y - radius;
      if (bottomY < minY) minY = bottomY;
    }

    if (Number.isFinite(minY) && minY < floorY + margin) {
      const lift = Math.min(maxLift, floorY + margin - minY);
      wrapper.position.y += lift;
      wrapper.updateMatrixWorld(true);
      return lift;
    }
    return 0;
  }

  applyPose(t, pose = {}) {
    this.restoreOverlayBones();
    const {
      position,
      rotationY = 0,
      clip = 'Idle',
      beatsPerCycle = 2,
      phase = 0,
      mode = 'loop',
      startTime = 0,
      prevClip = null,
      prevBeatsPerCycle = 2,
      prevPhase = 0,
      prevMode = 'loop',
      prevStartTime = 0,
      blendAlpha = 1,
    } = pose;

    if (position) {
      this.root.position.set(position[0], position[1], position[2]);
    }
    this.root.rotation.set(0, rotationY, 0);

    const currAction = this.actions.get(clip) || this.actions.get('Idle') || this.actions.values().next().value;
    const isBlending = prevClip && prevClip !== clip && blendAlpha > 0 && blendAlpha < 1;
    const prevAction = isBlending ? this.actions.get(prevClip) : null;

    for (const a of this.actions.values()) {
      if (a !== currAction && a !== prevAction) {
        a.stop();
      }
    }

    if (currAction && prevAction) {
      this._configureAction(prevAction, 1 - blendAlpha, t, prevMode, prevBeatsPerCycle, prevPhase, prevStartTime);
      this._configureAction(currAction, blendAlpha, t, mode, beatsPerCycle, phase, startTime);
      this.mixer.time = 0;
      this.mixer.update(0);
    } else if (currAction) {
      this._configureAction(currAction, 1, t, mode, beatsPerCycle, phase, startTime);
      this.mixer.time = 0;
      this.mixer.update(0);
    }

    this.root.updateMatrixWorld(true);
  }
}

export async function loadGltfBeatRigs(entries, options = {}) {
  const loader = new GLTFLoader();
  const loaded = await Promise.all(
    entries.map(
      ([id, url]) =>
        new Promise((resolve, reject) => {
          loader.load(
            url,
            (gltf) => resolve([id, new GltfBeatRig(gltf, options)]),
            undefined,
            reject
          );
        })
    )
  );
  return Object.fromEntries(loaded);
}
