// Minimal reader for OLE compound files (the container Revit uses), enough to fetch one stream.
const END = 0xfffffffa; // sector numbers from here up are markers, not sectors

export function readStream(bytes, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at) => view.getUint32(at, true);
  const sectorSize = 1 << view.getUint16(30, true);
  const miniSize = 1 << view.getUint16(32, true);
  const offset = (n) => (n + 1) * sectorSize;
  const limit = Math.ceil(bytes.length / sectorSize) + 1;

  // The DIFAT lists the sectors that make up the allocation table.
  const tableSectors = [];
  for (let i = 0; i < 109; i++) if (u32(76 + i * 4) < END) tableSectors.push(u32(76 + i * 4));
  for (let next = u32(68), guard = 0; next < END && guard < limit; guard++) {
    for (let i = 0; i < sectorSize / 4 - 1; i++) if (u32(offset(next) + i * 4) < END) tableSectors.push(u32(offset(next) + i * 4));
    next = u32(offset(next) + sectorSize - 4);
  }
  const fat = (n) => u32(offset(tableSectors[Math.floor(n / (sectorSize / 4))]) + (n % (sectorSize / 4)) * 4);

  const chain = (start, next) => {
    const list = [];
    for (let n = start; n < END; n = next(n)) {
      if (list.length > limit * 8) throw new Error('sector chain does not end');
      list.push(n);
    }
    return list;
  };
  const join = (pieces, length) => {
    const out = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) {
      if (at >= length) break;
      out.set(piece.subarray(0, length - at), at);
      at += piece.length;
    }
    return out;
  };
  const sector = (n) => bytes.subarray(offset(n), offset(n) + sectorSize);

  const directory = chain(u32(48), fat).flatMap((n) => Array.from({ length: sectorSize / 128 }, (_, i) => offset(n) + i * 128));
  const entries = directory.map((at) => {
    const length = Math.max(0, Math.min(64, view.getUint16(at + 64, true)) - 2);
    return { name: new TextDecoder('utf-16le').decode(bytes.subarray(at, at + length)), type: bytes[at + 66], start: u32(at + 116), size: u32(at + 120) };
  });
  const entry = entries.find((e) => e.type === 2 && e.name === wanted);
  if (!entry || entry.size > bytes.length) return null;
  if (entry.size >= u32(56)) return join(chain(entry.start, fat).map(sector), entry.size);

  // Small streams live in 64-byte pieces inside the root entry's stream.
  const root = entries.find((e) => e.type === 5);
  const container = join(chain(root.start, fat).map(sector), root.size);
  const miniTable = chain(u32(60), fat);
  const miniFat = (n) => u32(offset(miniTable[Math.floor(n / (sectorSize / 4))]) + (n % (sectorSize / 4)) * 4);
  return join(chain(entry.start, miniFat).map((n) => container.subarray(n * miniSize, (n + 1) * miniSize)), entry.size);
}

// The picture Revit saves inside every project and family file.
export function revitPreview(bytes) {
  try {
    const stream = readStream(bytes, 'RevitPreview4.0');
    if (!stream) return null;
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const start = stream.findIndex((_, i) => signature.every((b, k) => stream[i + k] === b));
    if (start < 0) return null;
    // Walk the PNG chunks to its end.
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    for (let at = start + 8; at + 12 <= stream.length;) {
      const length = view.getUint32(at);
      const type = String.fromCharCode(...stream.subarray(at + 4, at + 8));
      at += 12 + length;
      if (type === 'IEND') return stream.subarray(start, at);
    }
    return null;
  } catch {
    return null;
  }
}
