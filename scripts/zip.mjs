// A small zip writer (no zip64), so packaging needs nothing beyond Node.
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';

// entries: [{ name, path } or { name, data }]. Dates are fixed, so equal input gives an equal zip.
export function writeZip(file, entries) {
  if (entries.length > 65535) throw new Error('Too many files for this zip writer.');
  const out = openSync(file, 'w');
  const directory = [];
  let offset = 0;
  const write = (buffer) => { writeSync(out, buffer); offset += buffer.length; };
  for (const entry of entries) {
    const data = entry.data ?? readFileSync(entry.path);
    const name = Buffer.from(entry.name, 'utf8');
    // Zips inside zips are stored as they are.
    const packed = entry.name.endsWith('.zip') ? data : deflateRawSync(data, { level: 9 });
    const method = packed === data ? 0 : 8;
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x800, 2);
    fields.writeUInt16LE(method, 4);
    fields.writeUInt32LE(0x00210000, 6);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    fields.copy(record, 6);
    record.writeUInt32LE(offset, 42);
    directory.push(record, name);
    write(Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), fields, name]));
    write(packed);
  }
  const start = offset;
  for (const part of directory) write(part);
  if (offset > 0xffffffff) throw new Error('Zip is too large for this writer.');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(offset - start, 12);
  end.writeUInt32LE(start, 16);
  write(end);
  closeSync(out);
}
