/**
 * Zero-dependency isomorphic ZIP reader (STORE & DEFLATE via Web DecompressionStream)
 * plus a STORE-mode ZIP writer for deterministic in-memory test fixtures.
 * Works identically in Node.js 20+ and modern browsers.
 */

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

// Precomputed CRC-32 table (IEEE 802.3 polynomial)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected ArrayBuffer or Uint8Array');
}

async function inflateRaw(compressed) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('DecompressionStream is not available in this runtime (requires Node 20+ or modern browser).');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  // Write chunk & close without holding up reader in streaming environments
  const writePromise = writer.write(compressed).then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

function findEocdOffset(view, length) {
  // Minimum EOCD size is 22 bytes; max comment length is 65535 bytes
  const minOffset = Math.max(0, length - 22 - 65535);
  for (let pos = length - 22; pos >= minOffset; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      return pos;
    }
  }
  return -1;
}

/**
 * Opens a ZIP archive from an ArrayBuffer or Uint8Array.
 * Supports method 0 (STORE) and method 8 (DEFLATE).
 */
export function openZip(input) {
  const bytes = toUint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view, bytes.byteLength);
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset === 0xffffffff || totalEntries === 0xffff) {
    throw new Error('ZIP64 archives are not supported.');
  }

  const entries = new Map();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory header at offset ${pos}.`);
    }
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const name = textDecoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.set(name, {
      name,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  function list() {
    return Array.from(entries.keys());
  }

  function has(name) {
    return entries.has(name);
  }

  async function readBytes(name) {
    const entry = entries.get(name);
    if (!entry) {
      throw new Error(`ZIP entry not found: ${name}`);
    }
    const lh = entry.localHeaderOffset;
    if (lh + 30 > bytes.byteLength || view.getUint32(lh, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for ${name}.`);
    }
    const lhNameLen = view.getUint16(lh + 26, true);
    const lhExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`ZIP entry truncated: ${name}`);
    }
    const slice = bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) {
      // Return a copy so callers get an independent ArrayBuffer aligned at 0
      return slice.slice();
    }
    if (entry.method === 8) {
      return inflateRaw(slice);
    }
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}.`);
  }

  async function readText(name) {
    const data = await readBytes(name);
    return textDecoder.decode(data);
  }

  return { entries, list, has, readBytes, readText };
}

/**
 * Builds an uncompressed (STORE) ZIP archive in memory.
 * Useful for deterministic tests and packaging bundles.
 * @param {Array<{ name: string, data: string | Uint8Array | ArrayBuffer }>} files
 * @returns {Uint8Array}
 */
export function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = textEncoder.encode(file.name);
    const dataBytes =
      typeof file.data === 'string' ? textEncoder.encode(file.data) : toUint8Array(file.data);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, dataBytes);

    // Central directory header (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + dataBytes.length;
  }

  let cdSize = 0;
  for (const ch of centralParts) cdSize += ch.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let writePos = 0;
  for (const part of localParts) {
    out.set(part, writePos);
    writePos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, writePos);
    writePos += part.length;
  }
  out.set(eocd, writePos);
  return out;
}
