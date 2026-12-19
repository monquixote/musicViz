import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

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
    for (const clip of gltf.animations || []) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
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
    this.root.updateMatrixWorld(true);
    bone.getWorldPosition(outVec);
    return true;
  }

  applyPose(t, pose = {}) {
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
