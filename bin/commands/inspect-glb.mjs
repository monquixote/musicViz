import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

function printHelp() {
  console.log(`Usage:
  music-viz inspect-glb <model.glb> [options]

Options:
  --scale <number>   Uniform scale factor to apply before measuring (default: 1)
  --json             Emit structured JSON report instead of human-readable text
  -h, --help         Show this help message
`);
}

function fmt(n) {
  const v = Math.abs(n) < 1e-4 ? 0 : n;
  return v.toFixed(3);
}

function fmtVec(v) {
  return `[${fmt(v.x)}, ${fmt(v.y)}, ${fmt(v.z)}]`;
}

function parseArgs(argv) {
  let filePath = null;
  let scale = 1;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      help = true;
    } else if (a === '--json') {
      json = true;
    } else if (a === '--scale') {
      scale = Number.parseFloat(argv[++i]);
      if (!Number.isFinite(scale) || scale <= 0) {
        throw new Error(`Invalid --scale value: ${argv[i]}`);
      }
    } else if (a.startsWith('--scale=')) {
      scale = Number.parseFloat(a.slice('--scale='.length));
      if (!Number.isFinite(scale) || scale <= 0) {
        throw new Error(`Invalid --scale value: ${a}`);
      }
    } else if (!filePath && !a.startsWith('-')) {
      filePath = a;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return { filePath, scale, json, help };
}

function parseGlbInNode(absPath) {
  const buf = fs.readFileSync(absPath);
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

  const loader = new GLTFLoader();
  // Skip embedded image decoding in pure Node.js (no DOM / createImageBitmap required)
  loader.register(() => ({
    name: 'node-skip-textures',
    loadTexture() {
      return Promise.resolve(new THREE.Texture());
    },
  }));

  return new Promise((resolve, reject) => {
    loader.parse(arrayBuffer, path.dirname(absPath) + path.sep, resolve, reject);
  });
}

function computePerBoneLocalAABBs(root) {
  const stats = new Map(); // boneName -> { min: Vec3, max: Vec3, count: number, minWorldY: number }
  const tmpPos = new THREE.Vector3();
  const worldPos = new THREE.Vector3();
  const invBoneWorld = new THREE.Matrix4();
  const boneMap = new Map();

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj.isBone) boneMap.set(obj.name, obj);
  });

  root.traverse((obj) => {
    if (!obj.isSkinnedMesh || !obj.skeleton) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    const skinIdx = geo.attributes.skinIndex;
    const skinWt = geo.attributes.skinWeight;
    if (!pos || !skinIdx || !skinWt) return;

    const bones = obj.skeleton.bones;
    const invMatrices = bones.map((b) => new THREE.Matrix4().copy(b.matrixWorld).invert());

    for (let i = 0; i < pos.count; i++) {
      // Find dominant bone with weight >= 0.5
      let bestBoneIdx = -1;
      let bestWeight = 0;
      for (let c = 0; c < 4; c++) {
        const w = skinWt.getComponent(i, c);
        if (w > bestWeight) {
          bestWeight = w;
          bestBoneIdx = skinIdx.getComponent(i, c);
        }
      }
      if (bestWeight < 0.5 || bestBoneIdx < 0 || bestBoneIdx >= bones.length) continue;

      const bone = bones[bestBoneIdx];
      tmpPos.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      worldPos.copy(tmpPos);
      invBoneWorld.copy(invMatrices[bestBoneIdx]);
      tmpPos.applyMatrix4(invBoneWorld);

      let entry = stats.get(bone.name);
      if (!entry) {
        entry = {
          name: bone.name,
          min: tmpPos.clone(),
          max: tmpPos.clone(),
          count: 0,
          minWorldY: worldPos.y,
        };
        stats.set(bone.name, entry);
      } else {
        entry.min.min(tmpPos);
        entry.max.max(tmpPos);
        if (worldPos.y < entry.minWorldY) entry.minWorldY = worldPos.y;
      }
      entry.count++;
    }
  });

  return Array.from(stats.values()).sort((a, b) => a.minWorldY - b.minWorldY);
}

function measureClipStrides(root, animations, bones) {
  const mixer = new THREE.AnimationMixer(root);
  const footRe = /(foot|toe|ankle|leg|calf|shin|hip|pelvis|root)/i;
  const candidateBones = bones.filter((b) => footRe.test(b.name));
  const trackedBones = candidateBones.length > 0 ? candidateBones.slice(0, 8) : bones.slice(0, 4);
  const samples = 24;
  const tmp = new THREE.Vector3();

  const report = [];
  for (const clip of animations) {
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.enabled = true;
    action.paused = false;
    action.weight = 1;
    action.play();

    const boneRanges = new Map();
    for (const b of trackedBones) {
      boneRanges.set(b.name, {
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
        minZ: Infinity,
        maxZ: -Infinity,
      });
    }

    const dur = Math.max(0.01, clip.duration);
    for (let i = 0; i <= samples; i++) {
      action.time = (i / samples) * dur;
      mixer.time = 0;
      mixer.update(0);
      root.updateMatrixWorld(true);
      for (const b of trackedBones) {
        b.getWorldPosition(tmp);
        const r = boneRanges.get(b.name);
        if (tmp.x < r.minX) r.minX = tmp.x;
        if (tmp.x > r.maxX) r.maxX = tmp.x;
        if (tmp.y < r.minY) r.minY = tmp.y;
        if (tmp.y > r.maxY) r.maxY = tmp.y;
        if (tmp.z < r.minZ) r.minZ = tmp.z;
        if (tmp.z > r.maxZ) r.maxZ = tmp.z;
      }
    }

    let maxZTravel = 0;
    let maxXTravel = 0;
    let primaryBone = null;
    for (const [name, r] of boneRanges.entries()) {
      const dz = r.maxZ - r.minZ;
      const dx = r.maxX - r.minX;
      if (dz > maxZTravel) {
        maxZTravel = dz;
        primaryBone = name;
      }
      if (dx > maxXTravel) {
        maxXTravel = dx;
      }
    }

    report.push({
      name: clip.name,
      duration: Number(clip.duration.toFixed(4)),
      tracks: clip.tracks.length,
      primaryBone,
      estimatedStrideZ: Number(maxZTravel.toFixed(4)),
      estimatedStrideX: Number(maxXTravel.toFixed(4)),
    });
  }

  mixer.stopAllAction();
  return report;
}

export async function runInspectGlb(argv) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.filePath) {
    printHelp();
    if (!opts.help && !opts.filePath) process.exit(1);
    return;
  }

  const absPath = path.resolve(opts.filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`File not found: ${absPath}`);
  }

  const gltf = await parseGlbInNode(absPath);
  const root = gltf.scene;
  root.scale.setScalar(opts.scale);
  root.updateMatrixWorld(true);

  const bbox = new THREE.Box3().setFromObject(root);
  const size = bbox.getSize(new THREE.Vector3());

  let meshCount = 0;
  let skinnedMeshCount = 0;
  let triangleCount = 0;
  const bones = [];

  root.traverse((obj) => {
    if (obj.isMesh) {
      meshCount++;
      if (obj.isSkinnedMesh) skinnedMeshCount++;
      const geo = obj.geometry;
      if (geo) {
        triangleCount += geo.index
          ? geo.index.count / 3
          : (geo.attributes.position?.count || 0) / 3;
      }
    }
    if (obj.isBone) bones.push(obj);
  });

  const boneAxes = bones.map((b) => {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    b.getWorldPosition(pos);
    b.getWorldQuaternion(quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
    const flags = [];
    if (b.parent && !b.parent.isBone) {
      if (Math.abs(fwd.z) < 0.7 || fwd.z < 0) {
        flags.push(`non-standard +Z facing (${fmtVec(fwd)})`);
      }
      if (up.y < 0.7) {
        flags.push(`tilted +Y up (${fmtVec(up)})`);
      }
    }
    return {
      name: b.name,
      parent: b.parent?.name || null,
      worldPos: [Number(pos.x.toFixed(4)), Number(pos.y.toFixed(4)), Number(pos.z.toFixed(4))],
      up: [Number(up.x.toFixed(3)), Number(up.y.toFixed(3)), Number(up.z.toFixed(3))],
      fwd: [Number(fwd.x.toFixed(3)), Number(fwd.y.toFixed(3)), Number(fwd.z.toFixed(3))],
      flags,
    };
  });

  const boneAABBs = computePerBoneLocalAABBs(root);
  const clipReport = measureClipStrides(root, gltf.animations || [], bones);

  const suggestedProbes = boneAABBs.slice(0, 6).map((b) => {
    const cx = (b.min.x + b.max.x) * 0.5;
    const cz = (b.min.z + b.max.z) * 0.5;
    return [b.name, Number(cx.toFixed(3)), Number(b.min.y.toFixed(3)), Number(cz.toFixed(3)), 0];
  });

  const payload = {
    file: absPath,
    scale: opts.scale,
    meshCount,
    skinnedMeshCount,
    triangleCount: Math.round(triangleCount),
    bbox: {
      min: [Number(bbox.min.x.toFixed(4)), Number(bbox.min.y.toFixed(4)), Number(bbox.min.z.toFixed(4))],
      max: [Number(bbox.max.x.toFixed(4)), Number(bbox.max.y.toFixed(4)), Number(bbox.max.z.toFixed(4))],
      size: [Number(size.x.toFixed(4)), Number(size.y.toFixed(4)), Number(size.z.toFixed(4))],
    },
    bones: boneAxes,
    boneLocalAABBs: boneAABBs.map((b) => ({
      name: b.name,
      vertexCount: b.count,
      minWorldY: Number(b.minWorldY.toFixed(4)),
      min: [Number(b.min.x.toFixed(4)), Number(b.min.y.toFixed(4)), Number(b.min.z.toFixed(4))],
      max: [Number(b.max.x.toFixed(4)), Number(b.max.y.toFixed(4)), Number(b.max.z.toFixed(4))],
    })),
    suggestedClampProbes: suggestedProbes,
    clips: clipReport,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(`GLB Report: ${absPath} (scale=${opts.scale})`);
  console.log(`  Meshes: ${meshCount} (${skinnedMeshCount} skinned), Triangles: ${payload.triangleCount}`);
  console.log(`  BBox min: ${fmtVec(bbox.min)}  max: ${fmtVec(bbox.max)}  size: ${fmtVec(size)}`);
  console.log('');

  console.log(`Bones (${bones.length}):`);
  for (const b of boneAxes) {
    const flagStr = b.flags.length ? `  [WARN: ${b.flags.join('; ')}]` : '';
    console.log(
      `  - ${b.name} (parent: ${b.parent ?? 'none'}) pos=[${b.worldPos.join(', ')}] up=[${b.up.join(', ')}] fwd=[${b.fwd.join(', ')}]${flagStr}`
    );
  }
  console.log('');

  console.log(`Skinned Bone Local AABBs (weight >= 0.5, sorted lowest world Y):`);
  for (const b of boneAABBs.slice(0, 14)) {
    console.log(
      `  - ${b.name} (${b.count} verts, minWorldY=${fmt(b.minWorldY)}): x[${fmt(b.min.x)}..${fmt(b.max.x)}] y[${fmt(b.min.y)}..${fmt(b.max.y)}] z[${fmt(b.min.z)}..${fmt(b.max.z)}]`
    );
  }
  if (boneAABBs.length > 14) {
    console.log(`  ... (${boneAABBs.length - 14} more bones)`);
  }
  if (suggestedProbes.length > 0) {
    console.log('  Suggested clampToFloor probes:');
    console.log(`    ${JSON.stringify(suggestedProbes)}`);
  }
  console.log('');

  console.log(`Animation Clips (${clipReport.length}):`);
  for (const c of clipReport) {
    console.log(
      `  - ${c.name}: ${c.duration.toFixed(3)}s, ${c.tracks} tracks, strideZ=${c.estimatedStrideZ.toFixed(3)}m, strideX=${c.estimatedStrideX.toFixed(3)}m (bone: ${c.primaryBone ?? 'n/a'})`
    );
  }
}
