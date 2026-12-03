// Prints what a DWG file contains. Usage: node test/inspect-dwg.mjs <file.dwg>
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@mlightcad', 'libredwg-web');
const { LibreDwg } = await import(pathToFileURL(join(pkg, 'dist', 'libredwg-web.js')).href);
const createModule = (await import(pathToFileURL(join(pkg, 'wasm', 'libredwg-web.js')).href)).default;
const wasm = await createModule({ wasmBinary: readFileSync(join(pkg, 'wasm', 'libredwg-web.wasm')) });
const lib = LibreDwg.createByWasmInstance(wasm);
const bytes = readFileSync(resolve(process.argv[2]));
const data = lib.dwg_read_data(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), 0);
const db = lib.convert(data);
lib.dwg_free(data);

const count = (list) => Object.entries(list.reduce((a, e) => ((a[e.type] = (a[e.type] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
console.log('INSUNITS', db.header.INSUNITS, '| model space entities', db.entities.length);
console.log('model space:', count(db.entities));
const blocks = new Map(db.tables.BLOCK_RECORD.entries.map((b) => [b.name, b]));
console.log('blocks', blocks.size);
const memo = new Map();
function expand(entities, depth, total) {
  for (const e of entities) {
    total.types[e.type] = (total.types[e.type] ?? 0) + 1;
    total.depth = Math.max(total.depth, depth);
    if ((e.type === 'INSERT' || e.type === 'DIMENSION') && depth < 12) {
      const b = blocks.get(e.name);
      if (b) expand(b.entities, depth + 1, total); else total.missing++;
    }
  }
  return total;
}
const total = expand(db.entities, 0, { types: {}, depth: 0, missing: 0 });
console.log('fully expanded:', Object.entries(total.types).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
console.log('max nesting', total.depth, '| missing blocks', total.missing);
const sample = {};
for (const e of [...db.entities, ...[...blocks.values()].flatMap((b) => b.entities)]) sample[e.type] ??= e;
if (process.argv[3]) console.log(JSON.stringify(sample[process.argv[3]], (k, v) => (typeof v === 'bigint' ? String(v) : v)).slice(0, 2500));
console.log('layouts/blocks sizes:', [...blocks.values()].sort((a, b) => b.entities.length - a.entities.length).slice(0, 12).map((b) => `${b.name}:${b.entities.length}`).join(', '));
