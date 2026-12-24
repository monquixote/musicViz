import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Deterministic display-space finishing shader pass (applied after OutputPass).
 * Provides subtle radial vignette, chromatic aberration, micro film grain
 * (breaks dark H.264 fog banding), contrast/saturation polish, and optional
 * glistening visor raindrop refraction.
 */
export const CINEMATIC_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.24 },
    uAberration: { value: 0.0012 },
    uGrain: { value: 0.016 },
    uContrast: { value: 1.04 },
    uSaturation: { value: 1.06 },
    uRain: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uAberration;
    uniform float uGrain;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uRain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec2 hash22(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.xx + p3.yz) * p3.zy);
    }

    // Fast procedural glistening visor raindrop bead + slow rivulet layer
    vec3 visorRainLayer(vec2 uv, float scale, float speed, float t) {
      vec2 aspectUv = vec2(uv.x * 1.777, uv.y) * scale;
      float colId = floor(aspectUv.x);
      float shift = hash12(vec2(colId, scale)) * 10.0;
      aspectUv.y += t * speed + shift;

      vec2 cell = floor(aspectUv);
      vec2 f = fract(aspectUv) - 0.5;
      vec2 rnd = hash22(cell + vec2(scale * 3.1, 7.7));

      // Place bead only on sparse cells so drops read naturally
      if (rnd.x < 0.52) return vec3(0.0);

      vec2 dropPos = (rnd - 0.5) * vec2(0.45, 0.55);
      vec2 d = (f - dropPos) * vec2(1.0, 0.72);
      float dist = length(d);
      float rad = 0.085 + 0.055 * rnd.y;
      float bead = smoothstep(rad, rad * 0.25, dist);

      // Faint trailing rivulet tail above the bead
      float tailMask = smoothstep(rad * 0.55, 0.0, abs(f.x - dropPos.x))
        * smoothstep(dropPos.y + 0.36, dropPos.y, f.y)
        * step(dropPos.y, f.y) * 0.35;

      // Upper specular glint dot inside each bead
      float glint = smoothstep(rad * 0.55, 0.05 * rad, length(d - vec2(-0.02, 0.025))) * bead;
      return vec3(d * bead + vec2(0.0, -0.02) * tailMask, glint + (bead + tailMask) * 0.25);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);
      float edgeMask = smoothstep(0.16, 0.52, length(centered));

      vec2 rainRefract = vec2(0.0);
      float rainGlint = 0.0;
      if (uRain > 0.005) {
        vec3 r1 = visorRainLayer(vUv, 9.0, 0.42, uTime);
        vec3 r2l = visorRainLayer(vUv + vec2(0.37, 0.19), 15.0, 0.68, uTime);
        rainRefract = (r1.xy + r2l.xy * 0.75) * (0.018 * edgeMask * uRain);
        rainGlint = (r1.z + r2l.z * 0.7) * edgeMask * uRain;
      }

      vec2 sampleUv = clamp(vUv + rainRefract, 0.0, 1.0);
      vec2 caOff = centered * (uAberration * (0.35 + r2 * 2.6));

      vec4 base = texture2D(tDiffuse, sampleUv);
      float r = texture2D(tDiffuse, clamp(sampleUv + caOff, 0.0, 1.0)).r;
      float b = texture2D(tDiffuse, clamp(sampleUv - caOff, 0.0, 1.0)).b;
      vec3 col = vec3(r, base.g, b);

      // Gentle filmic contrast & saturation polish
      col = (col - 0.5) * uContrast + 0.5;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Cool-white specular glints on storm visor beads
      col += vec3(0.75, 0.88, 1.0) * rainGlint * 0.22;

      // Subtle radial lens vignette
      float vig = 1.0 - uVignette * smoothstep(0.18, 0.72, r2 * 1.45);
      col *= vig;

      // Deterministic micro film grain (breaks dark H.264 fog banding)
      float g = (hash12(vUv * vec2(1920.0, 1080.0) + fract(uTime * 17.31) * 113.0) - 0.5) * uGrain;
      col += g;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
    }
  `,
};

/**
 * Temporarily flips all scene objects visible to pre-compile WebGL shaders
 * at startup so mid-song stage transitions never stutter or freeze.
 */
export function precompileScene(renderer, scene, camera) {
  const savedVis = [];
  scene.traverse((obj) => {
    savedVis.push([obj, obj.visible]);
    if (
      obj.isGroup ||
      obj.isMesh ||
      obj.isPoints ||
      obj.isLineSegments ||
      obj.isInstancedMesh ||
      obj.isSprite
    ) {
      obj.visible = true;
    }
  });
  renderer.compile(scene, camera);
  for (let i = 0; i < savedVis.length; i++) {
    savedVis[i][0].visible = savedVis[i][1];
  }
}

/**
 * Merges static child meshes sharing the exact same material inside rootGroup
 * into single draw-call meshes (non-indexed, position/normal/uv normalized).
 * Excluded subtrees (or predicate matches), SkinnedMesh, InstancedMesh, and
 * multi-material meshes are preserved untouched.
 */
export function mergeStaticGroup(
  rootGroup,
  dynamicExclude = [],
  { minBucketSize = 2 } = {}
) {
  const isPredicate = typeof dynamicExclude === 'function';
  const excludeSet = isPredicate
    ? null
    : dynamicExclude instanceof Set
      ? dynamicExclude
      : new Set(dynamicExclude);

  const isExcluded = (obj) => {
    if (isPredicate) return Boolean(dynamicExclude(obj));
    return excludeSet.has(obj);
  };

  rootGroup.updateMatrixWorld(true);
  const invRoot = rootGroup.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  const buckets = new Map();
  const walk = (node) => {
    if (node !== rootGroup && isExcluded(node)) return;
    if (
      node.isMesh &&
      !node.isSkinnedMesh &&
      !node.isInstancedMesh &&
      node.geometry &&
      node.material &&
      !Array.isArray(node.material)
    ) {
      let list = buckets.get(node.material);
      if (!list) {
        list = [];
        buckets.set(node.material, list);
      }
      list.push(node);
      // Do not merge children attached underneath a merged mesh unless safe;
      // still walk children in case non-mesh anchors exist? Better to skip only excluded.
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(rootGroup);

  const mergedMeshes = [];
  let removedCount = 0;
  let mergedCount = 0;

  for (const [material, meshes] of buckets.entries()) {
    if (meshes.length < minBucketSize) continue;

    const prepared = [];
    let castShadow = false;
    let receiveShadow = false;
    let valid = true;

    for (const mesh of meshes) {
      const geo = mesh.geometry.index
        ? mesh.geometry.toNonIndexed()
        : mesh.geometry.clone();

      relMatrix.multiplyMatrices(invRoot, mesh.matrixWorld);
      geo.applyMatrix4(relMatrix);

      if (!geo.attributes.position) {
        geo.dispose();
        valid = false;
        break;
      }
      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      const vertCount = geo.attributes.position.count;
      if (!geo.attributes.uv) {
        geo.setAttribute(
          'uv',
          new THREE.Float32BufferAttribute(new Float32Array(vertCount * 2), 2)
        );
      }

      for (const attrName of Object.keys(geo.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          geo.deleteAttribute(attrName);
        }
      }

      castShadow = castShadow || mesh.castShadow;
      receiveShadow = receiveShadow || mesh.receiveShadow;
      prepared.push(geo);
    }

    if (!valid || prepared.length === 0) {
      for (const g of prepared) g.dispose();
      continue;
    }

    const mergedGeo = mergeGeometries(prepared, false);
    for (const g of prepared) g.dispose();
    if (!mergedGeo) continue;

    const mergedMesh = new THREE.Mesh(mergedGeo, material);
    mergedMesh.castShadow = castShadow;
    mergedMesh.receiveShadow = receiveShadow;

    for (const mesh of meshes) {
      if (mesh.children.length === 0 && mesh.parent) {
        mesh.parent.remove(mesh);
        removedCount++;
      } else if (mesh.parent) {
        // Preserve child anchors/sub-nodes by reparenting them before removing the mesh
        const childrenCopy = [...mesh.children];
        for (const ch of childrenCopy) {
          rootGroup.attach(ch);
        }
        mesh.parent.remove(mesh);
        removedCount++;
      }
    }

    rootGroup.add(mergedMesh);
    mergedMeshes.push(mergedMesh);
    mergedCount++;
  }

  return { mergedMeshes, removedCount, mergedCount };
}

/**
 * Generates a soft radial ground contact shadow CanvasTexture.
 */
export function createContactShadowTexture(size = 128) {
  let canvas;
  if (typeof document !== 'undefined' && document.createElement) {
    canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(size, size);
  } else {
    throw new Error('createContactShadowTexture requires a Canvas environment');
  }
  const ctx = canvas.getContext('2d');
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(0,0,0,0.68)');
  grad.addColorStop(0.35, 'rgba(0,0,0,0.42)');
  grad.addColorStop(0.68, 'rgba(0,0,0,0.14)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a single-draw-call InstancedMesh pool for grounded contact shadows.
 * Usage per frame: pool.reset(); pool.add(x, floorY, z, diameter, liftHeight); pool.commit();
 */
export function createContactShadowPool(
  scene,
  count = 24,
  {
    opacity = 0.62,
    fadeHeight = 2.6,
    yOffset = 0.012,
    texture = null,
  } = {}
) {
  const ownsTexture = !texture;
  const map = texture || createContactShadowTexture(128);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  if (scene) scene.add(mesh);

  const dummyMatrix = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  let activeCount = 0;

  return {
    mesh,
    count,
    reset() {
      activeCount = 0;
    },
    add(x, floorY, z, diameter, liftHeight = 0) {
      if (activeCount >= count) return false;
      const lift = Math.max(0, liftHeight);
      if (lift >= fadeHeight) return false;
      const hFrac = 1 - lift / fadeHeight;
      const s = diameter * (0.45 + 0.55 * hFrac);
      dummyPos.set(x, floorY + yOffset, z);
      dummyScale.set(s, 1, s);
      dummyMatrix.compose(dummyPos, dummyQuat, dummyScale);
      mesh.setMatrixAt(activeCount, dummyMatrix);
      activeCount++;
      return true;
    },
    commit() {
      mesh.count = activeCount;
      mesh.visible = activeCount > 0;
      if (activeCount > 0) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      if (mesh.parent) mesh.parent.remove(mesh);
      geo.dispose();
      mat.dispose();
      if (ownsTexture) map.dispose();
    },
  };
}

const STUDIO_ENV_PRESETS = {
  lab: {
    background: 0x050a10,
    floorColor: 0x0d1a24,
    sigma: 0.04,
    panels: [
      { pos: [0, 8, 0], size: [14, 3], rot: [Math.PI / 2, 0, 0], color: 0x9ef0ff, intensity: 3.2 },
      { pos: [0, 8, -8], size: [14, 2.5], rot: [Math.PI / 2, 0, 0], color: 0x18ff9c, intensity: 2.2 },
      { pos: [-10, 3, 0], size: [8, 4], rot: [0, Math.PI / 2, 0], color: 0x00d9ff, intensity: 1.8 },
      { pos: [10, 3, -2], size: [8, 4], rot: [0, -Math.PI / 2, 0], color: 0xff2b6a, intensity: 1.6 },
      { pos: [0, 3, 12], size: [12, 5], rot: [0, Math.PI, 0], color: 0x264866, intensity: 1.0 },
    ],
  },
  'neon-night': {
    background: 0x040614,
    floorColor: 0x12101e,
    sigma: 0.045,
    panels: [
      { pos: [0, 10, 0], size: [16, 4], rot: [Math.PI / 2, 0, 0], color: 0x2e4a8f, intensity: 1.4 },
      { pos: [-11, 4, -3], size: [9, 6], rot: [0, Math.PI / 2, 0], color: 0x00e5ff, intensity: 2.6 },
      { pos: [11, 4, -3], size: [9, 6], rot: [0, -Math.PI / 2, 0], color: 0xff2a9d, intensity: 2.5 },
      { pos: [0, 5, -13], size: [14, 5], rot: [0, 0, 0], color: 0xffa833, intensity: 2.2 },
      { pos: [0, 2, 12], size: [12, 4], rot: [0, Math.PI, 0], color: 0x3b2a66, intensity: 1.2 },
    ],
  },
  'warm-studio': {
    background: 0x111012,
    floorColor: 0x1a1816,
    sigma: 0.035,
    panels: [
      { pos: [0, 9, 0], size: [12, 8], rot: [Math.PI / 2, 0, 0], color: 0xfff5ea, intensity: 2.4 },
      { pos: [-10, 4, 2], size: [7, 6], rot: [0, Math.PI / 2, 0], color: 0xffb36b, intensity: 2.2 },
      { pos: [10, 4, -2], size: [7, 6], rot: [0, -Math.PI / 2, 0], color: 0x8cc8ff, intensity: 1.9 },
      { pos: [0, 3, -12], size: [10, 4], rot: [0, 0, 0], color: 0xffffff, intensity: 1.2 },
    ],
  },
};

/**
 * Generates a declarative PMREM environment reflection texture from a named
 * preset ('lab', 'neon-night', 'warm-studio') or custom panel specification.
 * Always disposes the temporary scene and PMREMGenerator.
 */
export function createStudioEnvMap(renderer, presetOrConfig = 'lab') {
  const cfg =
    typeof presetOrConfig === 'string'
      ? STUDIO_ENV_PRESETS[presetOrConfig] || STUDIO_ENV_PRESETS.lab
      : presetOrConfig;

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(cfg.background ?? 0x05080f);

  const disposables = [];
  if (cfg.floorColor !== undefined) {
    const floorGeo = new THREE.PlaneGeometry(40, 40);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshBasicMaterial({ color: cfg.floorColor });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -4;
    envScene.add(floor);
    disposables.push(floorGeo, floorMat);
  }

  for (const p of cfg.panels || []) {
    const [w = 6, h = 4] = p.size || [];
    const geo = new THREE.PlaneGeometry(w, h);
    const color = new THREE.Color(p.color ?? 0xffffff);
    const intensity = p.intensity ?? 1;
    color.multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    if (p.pos) mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (p.rot) mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
    envScene.add(mesh);
    disposables.push(geo, mat);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, cfg.sigma ?? 0.04);
  for (const d of disposables) d.dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * Allocates a small pool of reusable PointLights so multiple stage/FX emitters
 * can share them instead of increasing shader light count.
 */
export function createSharedLightRig(
  scene,
  {
    names = ['stageA', 'stageB', 'fx'],
    color = 0xffffff,
    intensity = 0,
    distance = 36,
    decay = 1.4,
  } = {}
) {
  const lights = [];
  const byName = {};
  const claims = {};

  for (const name of names) {
    const light = new THREE.PointLight(color, intensity, distance, decay);
    light.name = name;
    if (scene) scene.add(light);
    lights.push(light);
    byName[name] = light;
    claims[name] = false;
  }

  return {
    lights,
    byName,
    claims,
    reset() {
      for (const name of names) {
        byName[name].intensity = 0;
        claims[name] = false;
      }
    },
    dispose() {
      for (const light of lights) {
        if (light.parent) light.parent.remove(light);
      }
    },
  };
}
