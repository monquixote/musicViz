import { lerp, lerpVec3, smoothstep } from '../math/easing.js';

/**
 * Ordered bar-indexed camera segments with smoothstep crossfades and zero teleports.
 */
export class CameraTrack {
  constructor(segments) {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new Error('CameraTrack requires at least one segment');
    }
    this.segments = [...segments]
      .map((s) => ({
        startBar: s.startBar,
        blendBars: s.blendBars ?? 1.5,
        eval: s.eval,
      }))
      .sort((a, b) => a.startBar - b.startBar);
  }

  _normalize(raw) {
    return {
      position: raw.position,
      lookAt: raw.lookAt,
      fov: raw.fov ?? 50,
      roll: raw.roll ?? 0,
    };
  }

  evaluate(barFloat, ctx = {}) {
    const segs = this.segments;
    let idx = 0;
    for (let i = 1; i < segs.length; i++) {
      if (barFloat >= segs[i].startBar) idx = i;
    }

    const currSeg = segs[idx];
    let cam = this._normalize(currSeg.eval(ctx));

    if (idx > 0 && currSeg.blendBars > 0 && barFloat < currSeg.startBar + currSeg.blendBars) {
      const prevCam = this._normalize(segs[idx - 1].eval(ctx));
      const u = smoothstep((barFloat - currSeg.startBar) / currSeg.blendBars);
      cam = {
        position: lerpVec3(prevCam.position, cam.position, u),
        lookAt: lerpVec3(prevCam.lookAt, cam.lookAt, u),
        fov: lerp(prevCam.fov, cam.fov, u),
        roll: lerp(prevCam.roll, cam.roll, u),
      };
    }

    return cam;
  }
}

export function addCameraRumble(cam, t, amp) {
  if (!amp || amp <= 0.0001) return cam;
  const rx = Math.sin(t * 97.3) * amp;
  const ry = Math.cos(t * 113.7) * amp * 0.75;
  cam.position = [cam.position[0] + rx, cam.position[1] + ry, cam.position[2]];
  cam.lookAt = [cam.lookAt[0] + rx * 0.45, cam.lookAt[1] + ry * 0.45, cam.lookAt[2]];
  cam.roll = (cam.roll ?? 0) + Math.sin(t * 83.1) * (amp * 0.06);
  return cam;
}

export function applyCameraState(camera, camState) {
  camera.position.set(camState.position[0], camState.position[1], camState.position[2]);
  camera.lookAt(camState.lookAt[0], camState.lookAt[1], camState.lookAt[2]);
  if (camState.roll && Math.abs(camState.roll) > 0.0001) {
    camera.rotateZ(camState.roll);
  }
  const targetFov = camState.fov ?? camera.fov;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov = targetFov;
    camera.updateProjectionMatrix();
  }
}
