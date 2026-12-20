/**
 * Isomorphic PCM WAV decoder, Web Audio API AudioBuffer adapter, and linear mono resampler.
 * Supports 16-bit int, 24-bit int, 32-bit int, 32-bit IEEE float, and WAVE_FORMAT_EXTENSIBLE (0xFFFE).
 */

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected ArrayBuffer or Uint8Array');
}

function readAscii(bytes, offset, len) {
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

/**
 * Decodes a PCM/IEEE-float WAV buffer into a random-access audio source.
 * @param {ArrayBuffer | Uint8Array} input
 */
export function decodeWav(input) {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 44) {
    throw new Error('Invalid WAV data: buffer too short.');
  }
  const riff = readAscii(bytes, 0, 4);
  const wave = readAscii(bytes, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Invalid WAV header: expected RIFF/WAVE, got ${riff}/${wave}.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadOffset + 16 <= bytes.byteLength) {
      let audioFormat = view.getUint16(payloadOffset, true);
      const numChannels = view.getUint16(payloadOffset + 2, true);
      const sampleRate = view.getUint32(payloadOffset + 4, true);
      const bitsPerSample = view.getUint16(payloadOffset + 14, true);

      // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE): read first 2 bytes of SubFormat GUID
      if (audioFormat === 0xfffe && chunkSize >= 40 && payloadOffset + 26 <= bytes.byteLength) {
        audioFormat = view.getUint16(payloadOffset + 24, true);
      }
      fmt = { audioFormat, numChannels, sampleRate, bitsPerSample };
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, bytes.byteLength - payloadOffset);
    }

    offset = payloadOffset + chunkSize + (chunkSize & 1);
  }

  if (!fmt || dataOffset === -1) {
    throw new Error('Invalid WAV file: missing fmt or data chunk.');
  }
  if (fmt.audioFormat !== 1 && fmt.audioFormat !== 3) {
    throw new Error(`Unsupported WAV format tag: ${fmt.audioFormat} (expected PCM=1 or IEEE float=3).`);
  }
  if (fmt.bitsPerSample !== 16 && fmt.bitsPerSample !== 24 && fmt.bitsPerSample !== 32) {
    throw new Error(`Unsupported WAV bit depth: ${fmt.bitsPerSample} (expected 16, 24, or 32).`);
  }

  const bytesPerSample = fmt.bitsPerSample / 8;
  const frameStride = fmt.numChannels * bytesPerSample;
  const totalFrames = frameStride > 0 ? Math.floor(dataSize / frameStride) : 0;
  const isFloat = fmt.audioFormat === 3;

  function readSampleAtByte(p) {
    if (fmt.bitsPerSample === 16) {
      return view.getInt16(p, true) / 32768;
    }
    if (fmt.bitsPerSample === 24) {
      let v = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
      if (v & 0x800000) v |= 0xff000000;
      return v / 8388608;
    }
    if (isFloat) {
      return view.getFloat32(p, true);
    }
    return view.getInt32(p, true) / 2147483648;
  }

  function readMonoSample(frameIdx) {
    if (frameIdx < 0 || frameIdx >= totalFrames) return 0;
    const base = dataOffset + frameIdx * frameStride;
    if (fmt.numChannels === 1) return readSampleAtByte(base);
    let sum = 0;
    for (let c = 0; c < fmt.numChannels; c++) {
      sum += readSampleAtByte(base + c * bytesPerSample);
    }
    return sum / fmt.numChannels;
  }

  function toMonoFloat32() {
    const out = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i++) {
      out[i] = readMonoSample(i);
    }
    return out;
  }

  function getChannelFloat32(ch) {
    const c = Math.max(0, Math.min(fmt.numChannels - 1, ch));
    const out = new Float32Array(totalFrames);
    const chOffset = c * bytesPerSample;
    for (let i = 0; i < totalFrames; i++) {
      out[i] = readSampleAtByte(dataOffset + i * frameStride + chOffset);
    }
    return out;
  }

  return {
    sampleRate: fmt.sampleRate,
    numChannels: fmt.numChannels,
    bitsPerSample: fmt.bitsPerSample,
    totalFrames,
    duration: fmt.sampleRate > 0 ? totalFrames / fmt.sampleRate : 0,
    readMonoSample,
    toMonoFloat32,
    getChannelFloat32,
  };
}

/**
 * Adapts a browser Web Audio API `AudioBuffer` (e.g. from `audioCtx.decodeAudioData`)
 * to the same audio source interface returned by `decodeWav`.
 */
export function fromAudioBuffer(audioBuffer) {
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const totalFrames = audioBuffer.length;
  const channels = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  function readMonoSample(frameIdx) {
    if (frameIdx < 0 || frameIdx >= totalFrames) return 0;
    if (numChannels === 1) return channels[0][frameIdx];
    let sum = 0;
    for (let c = 0; c < numChannels; c++) sum += channels[c][frameIdx];
    return sum / numChannels;
  }

  function toMonoFloat32() {
    if (numChannels === 1) return new Float32Array(channels[0]);
    const out = new Float32Array(totalFrames);
    const inv = 1 / numChannels;
    for (let i = 0; i < totalFrames; i++) {
      let sum = 0;
      for (let c = 0; c < numChannels; c++) sum += channels[c][i];
      out[i] = sum * inv;
    }
    return out;
  }

  function getChannelFloat32(ch) {
    const c = Math.max(0, Math.min(numChannels - 1, ch));
    return new Float32Array(channels[c]);
  }

  return {
    sampleRate,
    numChannels,
    bitsPerSample: 32,
    totalFrames,
    duration: audioBuffer.duration,
    readMonoSample,
    toMonoFloat32,
    getChannelFloat32,
  };
}

/**
 * Normalizes an audio source (`decodeWav`, `fromAudioBuffer`, or `{ samples, sampleRate }`).
 */
export function normalizeAudioSource(input) {
  if (!input) return null;
  if (typeof input.readMonoSample === 'function' && typeof input.toMonoFloat32 === 'function') {
    return input;
  }
  if (input.samples instanceof Float32Array && typeof input.sampleRate === 'number') {
    const samples = input.samples;
    const totalFrames = samples.length;
    return {
      sampleRate: input.sampleRate,
      numChannels: 1,
      bitsPerSample: 32,
      totalFrames,
      duration: totalFrames / input.sampleRate,
      readMonoSample: (i) => (i >= 0 && i < totalFrames ? samples[i] : 0),
      toMonoFloat32: () => samples,
      getChannelFloat32: () => samples,
    };
  }
  if (input instanceof ArrayBuffer || input instanceof Uint8Array || ArrayBuffer.isView(input)) {
    return decodeWav(input);
  }
  if (typeof input.getChannelData === 'function' && typeof input.numberOfChannels === 'number') {
    return fromAudioBuffer(input);
  }
  throw new TypeError('Unsupported audio source input');
}

/**
 * Fast linear mono resampler returning a new Float32Array at `dstRate`.
 */
export function resampleMonoLinear(samples, srcRate, dstRate) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (srcRate === dstRate) return samples instanceof Float32Array ? samples : new Float32Array(samples);
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  const maxIdx = samples.length - 1;

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = i0 < maxIdx ? i0 + 1 : maxIdx;
    const frac = pos - i0;
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * frac;
  }
  return out;
}
