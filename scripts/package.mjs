// Builds the viewer and the package to hand to other people:
//   dist/NotaCAD.zip = the viewer (page and Windows app), the licence, and the matching source code.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSources } from './fetch-sources.mjs';
import { writeZip } from './zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => join(root, ...p);

fetchSources();
execFileSync(process.execPath, [at('build.mjs')], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, [at('scripts', 'build-desktop.mjs')], { cwd: root, stdio: 'inherit' });

const entries = new Map();
function add(from, as, skip = () => false) {
  if (!existsSync(from)) throw new Error(`Missing from the source package: ${relative(root, from)}`);
  if (statSync(from).isDirectory()) {
    for (const item of readdirSync(from, { withFileTypes: true })) {
      if (item.name === '.git' || item.isSymbolicLink()) continue;
      const path = join(from, item.name);
      if (!skip(relative(root, path).replaceAll('\\', '/'), item)) add(path, `${as}/${item.name}`, skip);
    }
  } else entries.set(as, from);
}
const top = 'NotaCAD source';
const own = (path, skip) => add(at(path), `${top}/${path}`, skip);

// This project.
for (const path of ['src', 'assets', 'examples', 'scripts', 'third_party', 'build.mjs', 'package.json', 'package-lock.json', 'dwg-pin.json', 'ifc-pin.json', 'rvt-pin.json', 'source-pin.json', 'README.md', 'RVT-RS-REVIEW.md', 'PRODUCT.md', 'LICENSE', '.gitignore', 'SOURCE.md']) own(path);
own('test', (path) => path === 'test/results' || path.startsWith('test/.'));
own('vendor/rvt-pkg');
own('desktop', (path) => /^desktop\/(target|web|gen)$/.test(path));
// Upstream source, without sample drawings, test models, generated logs or manuals.
own('vendor/rvt-rs', (path) => /^vendor\/rvt-rs\/(target|corpus)$/.test(path));
own('vendor/upstream', (path) => /^vendor\/upstream\/(libredwg-web\/test\/test-data|web-ifc\/(tests|examples)|libredwg-web\/bindings\/javascript\/test|occt-import-js\/(test|occt\/(tests|data|dox)))$/.test(path) || /^vendor\/upstream\/libredwg-web\/examples\/.*\.(pi|log)$/.test(path) || /(^|\/)node_modules$/.test(path));
// JavaScript packages that are compiled into the viewer.
for (const name of ['three', 'dxf-parser', 'loglevel', '@tauri-apps/api']) add(at('node_modules', name), `${top}/linked/npm/${name}`);
// Rust crates compiled into the Revit WebAssembly and the Windows app, as listed in third_party/.
const crates = [...new Set(['rust-crates.txt', 'desktop-crates.txt'].flatMap((list) => [...readFileSync(at('third_party', list), 'utf8').matchAll(/^---- (\S+) (\S+) /gm)].map((m) => `${m[1]}-${m[2]}`)))];
const packaged = at('linked', 'rust-crates');
const registry = join(process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'registry', 'src');
for (const crate of crates) {
  const found = [join(packaged, crate), ...(existsSync(registry) ? readdirSync(registry).map((index) => join(registry, index, crate)) : [])].find((path) => existsSync(path));
  if (!found) throw new Error(`Source for the Rust crate ${crate} was not found. Run npm run build:revit first.`);
  add(found, `${top}/linked/rust-crates/${crate}`);
}

const dist = at('dist');
const sourceZip = 'NotaCAD-source.zip';
const source = join(dist, sourceZip);
writeZip(source, [...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, path]) => ({ name, path })));
const handOver = join(dist, 'NotaCAD.zip');
writeZip(handOver, [
  { name: 'NotaCAD.html', path: join(dist, 'NotaCAD.html') },
  { name: 'NotaCAD-setup.exe', path: join(dist, 'desktop', 'NotaCAD-setup.exe') },
  { name: 'NotaCAD-portable.exe', path: join(dist, 'desktop', 'NotaCAD-portable.exe') },
  { name: 'LICENSE.txt', path: at('LICENSE') },
  { name: sourceZip, path: source },
]);
const size = (path) => `${(statSync(path).size / 1048576).toFixed(1)} MB`;
console.log(`Source: ${source} (${entries.size} files, ${crates.length} Rust crates, ${size(source)})`);
console.log(`Hand this over: ${handOver} (${size(handOver)})`);
