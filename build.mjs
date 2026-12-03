// Builds the single-file viewer: dist/NotaCAD.html
// With --desktop, writes the page for the Windows app instead: desktop/web/index.html
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const at = (...p) => join(root, ...p);
const read = (...p) => readFileSync(at(...p));
const text = (...p) => readFileSync(at(...p), 'utf8').replace(/\r\n/g, '\n');

const desktop = process.argv.includes('--desktop');
const rvtDir = at('vendor', 'rvt-pkg');
const withRevit = existsSync(join(rvtDir, 'rvt_bg.wasm'));

async function bundle(entry) {
  const result = await build({
    entryPoints: [at('src', entry)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['chrome110', 'edge110'],
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    // Node-only branches inside the Emscripten glue; never executed in a browser.
    external: ['fs', 'path', 'crypto', 'module', 'node:*'],
    alias: { 'rvt-wasm': resolve(withRevit ? join(rvtDir, 'rvt.js') : at('src', 'rvt-stub.js')) },
    // Default asset URLs (wasm-bindgen, Draco, KTX2) are unused because the bytes are always
    // passed in, but some are built at load time, so they need a base that parses.
    define: { 'import.meta.url': '"file:///embedded/"' },
    logLevel: 'warning',
  });
  return result.outputFiles[0].text;
}

// The DWG reader must be exactly the package that was reviewed.
const dwgPin = JSON.parse(text('dwg-pin.json'));
const ifcPin = JSON.parse(text('ifc-pin.json'));
const { packages } = JSON.parse(text('package-lock.json'));
for (const [pin, file] of [[dwgPin, 'dwg-pin.json'], [ifcPin, 'ifc-pin.json']]) {
  if (packages[`node_modules/${pin.package}`].integrity !== pin.integrity) throw new Error(`${pin.package} does not match ${file}`);
}

function licences() {
  const parts = [];
  const add = (title, ...path) => parts.push(`${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${text(...path).trim()}\n`);
  const version = (name) => JSON.parse(text('node_modules', name, 'package.json')).version;
  parts.push(`NotaCAD
Copyright (C) 2026 Nathan Ash.

This program is free software: you can redistribute it and modify it under the terms of the
GNU General Public License, version 3. It comes with NO WARRANTY. The full licence text is below
(under GNU LibreDWG).

The source code is in "NotaCAD-source.zip" and at github.com/ompster/NotaCAD. If you pass this viewer on, pass that
file on with it.
`);
  add(`three ${version('three')}`, 'node_modules', 'three', 'LICENSE');
  add(`dxf-parser ${version('dxf-parser')}`, 'node_modules', 'dxf-parser', 'LICENSE');
  add(`loglevel ${version('loglevel')} (used by dxf-parser)`, 'node_modules', 'loglevel', 'LICENSE-MIT');
  add(`@tauri-apps/api ${version('@tauri-apps/api')} (Apache-2.0 or MIT)`, 'node_modules', '@tauri-apps', 'api', 'LICENSE-MIT');
  add(`occt-import-js ${version('occt-import-js')} (LGPL-2.1), unmodified`, 'node_modules', 'occt-import-js', 'dist', 'license.occt-import-js.txt');
  add('Open CASCADE Technology, inside occt-import-js', 'node_modules', 'occt-import-js', 'dist', 'license.occt.txt');
  add(`@mlightcad/libredwg-web ${version('@mlightcad/libredwg-web')} and GNU LibreDWG (GPL-3.0), unmodified.
Source: https://github.com/mlightcad/libredwg-web/tree/${dwgPin.commit} (${dwgPin.tag}) and https://github.com/LibreDWG/libredwg
Because this component is built in, copies of this viewer are distributed under the GPL-3.0.`, 'third_party', 'libredwg', 'COPYING');
  add(`web-ifc ${version('web-ifc')} (MPL-2.0), unmodified.\nSource: ${ifcPin.repository}/tree/${ifcPin.commit}`, 'node_modules', 'web-ifc', 'LICENSE.md');
  for (const [title, file] of [['glm', 'glm'], ['earcut.hpp', 'earcut'], ['CDT', 'cdt'], ['robust geometric predicates, inside CDT', 'predicates'], ['spdlog', 'spdlog'], ['{fmt}, inside spdlog', 'fmt'], ['stduuid', 'stduuid'], ['unordered_dense', 'unordered_dense'], ['fast_float', 'fast_float'], ['tinynurbs', 'tinynurbs']]) {
    add(`${title}, compiled into web-ifc`, 'third_party', 'web-ifc', `${file}.txt`);
  }
  add('Draco decoder (Google) and Basis Universal transcoder (Binomial LLC), as shipped with three.js, Apache-2.0', 'third_party', 'draco-basis', 'LICENSE');
  if (withRevit) {
    const pin = JSON.parse(text('rvt-pin.json'));
    add(`rvt-rs ${pin.tag}, commit ${pin.commit}, ${pin.repository}: NOTICE`, 'third_party', 'rvt-rs', 'NOTICE');
    add('rvt-rs: LICENSE (Apache-2.0)', 'third_party', 'rvt-rs', 'LICENSE');
    add('Rust crates compiled into the Revit WebAssembly', 'third_party', 'rust-crates.txt');
  }
  if (desktop) add('Rust crates compiled into the Windows app (Tauri and its dependencies)', 'third_party', 'desktop-crates.txt');
  add('Sample files', 'examples', 'NOTICES.txt');
  return parts.join('\n');
}

const sha = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const data = (id, buffer) => `<script type="application/octet-stream" id="${id}">${buffer.toString('base64')}</script>`;

const app = (await bundle('main.js')).replace(/<\/script/gi, '<\\/script');
const worker = await bundle('worker.js');
const css = text('src', 'style.css');

const draco = ['node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'gltf'];
const basis = ['node_modules', 'three', 'examples', 'jsm', 'libs', 'basis'];
const samples = JSON.parse(text('examples', 'index.json'));
const blocks = [
  `<script type="application/json" id="sample-index">${JSON.stringify(samples).replace(/</g, '\\u003c')}</script>`,
  ...samples.flatMap((sample, n) => sample.files.map((name, i) => data(`sample-${n}-${i}`, gzipSync(read('examples', name), { level: 9 })))),
  data('worker-js', Buffer.from(worker)),
  data('occt-wasm', read('node_modules', 'occt-import-js', 'dist', 'occt-import-js.wasm')),
  data('draco-js', read(...draco, 'draco_wasm_wrapper.js')),
  data('draco-wasm', read(...draco, 'draco_decoder.wasm')),
  data('basis-js', read(...basis, 'basis_transcoder.js')),
  data('basis-wasm', read(...basis, 'basis_transcoder.wasm')),
  data('dwg-wasm', read('node_modules', '@mlightcad', 'libredwg-web', 'wasm', 'libredwg-web.wasm')),
  data('ifc-wasm', read('node_modules', 'web-ifc', 'web-ifc.wasm')),
  withRevit ? data('rvt-wasm', readFileSync(join(rvtDir, 'rvt_bg.wasm'))) : '',
  data('licences', Buffer.from(licences())),
].filter(Boolean).join('\n');

const csp = [
  "default-src 'none'",
  // 'unsafe-eval': occt-import-js (Emscripten embind) builds its bindings with new Function.
  `script-src ${sha(app)} 'wasm-unsafe-eval' 'unsafe-eval'`,
  'worker-src blob:',
  `style-src ${sha(css)}`,
  // blob: and data: are in-memory only; glTF textures and buffers are read through them.
  'img-src blob: data:',
  // The Windows app also talks to its own program part, which stays on this computer.
  desktop ? 'connect-src blob: data: ipc: http://ipc.localhost' : 'connect-src blob: data:',
  "font-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const { version } = JSON.parse(text('package.json'));
const picture = (name) => `data:image/png;base64,${read('assets', name).toString('base64')}`;
const parts = { __LOGO__: picture('logo.png'), __LOGO_DARK__: picture('logo-dark.png'), __FAVICON__: picture('favicon.png'), __VERSION__: version, __CSP__: csp, __CSS__: css, __DATA__: blocks, __APP__: app };
const html = text('src', 'index.html').replace(/__LOGO__|__LOGO_DARK__|__FAVICON__|__VERSION__|__CSP__|__CSS__|__DATA__|__APP__/g, (key) => parts[key]);

const out = desktop ? at('desktop', 'web', 'index.html') : at('dist', 'NotaCAD.html');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Wrote ${out}`);
console.log(`Size ${(Buffer.byteLength(html) / 1048576).toFixed(1)} MB. Revit support: ${withRevit ? 'included' : 'NOT included (run npm run build:revit first)'}`);
