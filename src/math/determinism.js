function cloneSnapshot(val, seen = new WeakMap()) {
  if (val === null || typeof val !== 'object') return val;
  if (seen.has(val)) return seen.get(val);

  if (ArrayBuffer.isView(val)) {
    return val.slice();
  }
  if (Array.isArray(val)) {
    const arr = new Array(val.length);
    seen.set(val, arr);
    for (let i = 0; i < val.length; i++) {
      arr[i] = cloneSnapshot(val[i], seen);
    }
    return arr;
  }

  // Three.js math value types (Vector2/3/4, Quaternion, Euler, Color, Matrix4)
  if (val.isVector2) return { __type: 'Vector2', x: val.x, y: val.y };
  if (val.isVector3) return { __type: 'Vector3', x: val.x, y: val.y, z: val.z };
  if (val.isVector4) return { __type: 'Vector4', x: val.x, y: val.y, z: val.z, w: val.w };
  if (val.isQuaternion) {
    return { __type: 'Quaternion', x: val.x, y: val.y, z: val.z, w: val.w };
  }
  if (val.isEuler) {
    return { __type: 'Euler', x: val.x, y: val.y, z: val.z, order: val.order };
  }
  if (val.isColor) return { __type: 'Color', r: val.r, g: val.g, b: val.b };
  if (val.isMatrix4) return { __type: 'Matrix4', elements: Array.from(val.elements) };

  const out = {};
  seen.set(val, out);
  for (const key of Object.keys(val)) {
    out[key] = cloneSnapshot(val[key], seen);
  }
  return out;
}

function diffValues(a, b, path, state) {
  if (a === b) return;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return;
    const d = Math.abs(a - b);
    if (d > state.maxDelta) {
      state.maxDelta = d;
      if (state.firstMismatchPath === null && d > state.epsilon) {
        state.firstMismatchPath = `${path} (direct=${a}, sequential=${b})`;
      }
    }
    return;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    state.maxDelta = Infinity;
    if (state.firstMismatchPath === null) {
      state.firstMismatchPath = `${path} (direct=${String(a)}, sequential=${String(b)})`;
    }
    return;
  }

  const isArrA = Array.isArray(a) || ArrayBuffer.isView(a);
  const isArrB = Array.isArray(b) || ArrayBuffer.isView(b);
  if (isArrA !== isArrB) {
    state.maxDelta = Infinity;
    if (state.firstMismatchPath === null) {
      state.firstMismatchPath = `${path} (type mismatch)`;
    }
    return;
  }

  if (isArrA) {
    if (a.length !== b.length) {
      state.maxDelta = Infinity;
      if (state.firstMismatchPath === null) {
        state.firstMismatchPath = `${path}.length (direct=${a.length}, sequential=${b.length})`;
      }
      return;
    }
    for (let i = 0; i < a.length; i++) {
      diffValues(a[i], b[i], `${path}[${i}]`, state);
    }
    return;
  }

  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!(key in a) || !(key in b)) {
      state.maxDelta = Infinity;
      if (state.firstMismatchPath === null) {
        state.firstMismatchPath = `${path}.${key} (missing key)`;
      }
      continue;
    }
    diffValues(a[key], b[key], path ? `${path}.${key}` : key, state);
  }
}

/**
 * Verifies that evalFn(t) is strictly deterministic by comparing direct
 * evaluation at targetT against sequential evaluation from startT -> targetT.
 * Throws a diagnostic Error if drift exceeds epsilon.
 */
export function assertDeterministic(
  evalFn,
  targetT,
  { startT = 0, step = 1 / 30, epsilon = 1e-5, compare = null, label = 'evalFn' } = {}
) {
  const direct = cloneSnapshot(evalFn(targetT));

  const dir = targetT >= startT ? 1 : -1;
  const absStep = Math.max(1e-6, Math.abs(step));
  if (dir > 0) {
    for (let t = startT; t < targetT; t += absStep) {
      evalFn(t);
    }
  } else {
    for (let t = startT; t > targetT; t -= absStep) {
      evalFn(t);
    }
  }
  const sequential = cloneSnapshot(evalFn(targetT));

  if (compare) {
    const custom = compare(direct, sequential);
    const maxDelta = typeof custom === 'number' ? custom : custom ? 0 : Infinity;
    if (maxDelta > epsilon) {
      throw new Error(
        `Determinism check failed for ${label} at t=${targetT}: custom compare delta=${maxDelta} > epsilon=${epsilon}`
      );
    }
    return { ok: true, maxDelta, direct, sequential };
  }

  const state = { maxDelta: 0, firstMismatchPath: null, epsilon };
  diffValues(direct, sequential, 'root', state);
  if (state.maxDelta > epsilon) {
    throw new Error(
      `Determinism check failed for ${label} at t=${targetT}: maxDelta=${state.maxDelta} (> ${epsilon}) at ${state.firstMismatchPath}`
    );
  }
  return { ok: true, maxDelta: state.maxDelta, direct, sequential };
}
