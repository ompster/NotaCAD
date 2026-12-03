// Runs the WebAssembly decoders off the UI thread. One job per worker.
import occtimportjs from 'occt-import-js';
import * as rvt from 'rvt-wasm';
import { readDwg } from './dwg/read.js';
import { readIfc } from './ifc/read.js';

const post = (msg, transfer = []) => self.postMessage(msg, transfer);
const progress = (text, fraction) => post({ type: 'progress', text, fraction });

self.onmessage = async ({ data }) => {
  try {
    if (data.job === 'occt') await runOcct(data);
    else if (data.job === 'dwg') post({ type: 'done', drawing: await readDwg(data.wasm, data.bytes, progress) });
    else if (data.job === 'ifc') {
      const out = await readIfc(data.wasm, data.bytes, progress);
      post({ type: 'done', ...out }, out.geometries.flatMap(([, g]) => [g.position.buffer, g.normal.buffer, g.index.buffer]));
    } else await runRevit(data);
  } catch (err) {
    post({ type: 'error', message: String(err?.message ?? err) });
  }
};

async function runOcct({ wasm, bytes, format }) {
  progress('Starting the STEP/IGES engine');
  const occt = await occtimportjs({ wasmBinary: wasm });
  progress(`Reading ${format.toUpperCase()} and building triangles`);
  const params = { linearUnit: 'millimeter' };
  const result = format === 'step' ? occt.ReadStepFile(bytes, params) : occt.ReadIgesFile(bytes, params);
  if (!result?.success) throw new Error(`The ${format.toUpperCase()} reader could not parse this file. It may be damaged, truncated or not really ${format.toUpperCase()}.`);

  const transfer = [];
  let emptyFaces = 0;
  let totalFaces = 0;
  const meshes = result.meshes.map((m) => {
    const position = Float32Array.from(m.attributes.position.array);
    const normal = m.attributes.normal ? Float32Array.from(m.attributes.normal.array) : null;
    const index = Uint32Array.from(m.index.array);
    transfer.push(position.buffer, index.buffer);
    if (normal) transfer.push(normal.buffer);
    const faces = (m.brep_faces ?? []).map((f) => ({ first: f.first, last: f.last, color: f.color }));
    for (const f of faces) { totalFaces++; if (f.last < f.first) emptyFaces++; }
    return { name: m.name, color: m.color ?? null, faces, position, normal, index };
  });
  post({ type: 'done', meshes, root: result.root ?? null, totalFaces, emptyFaces }, transfer);
}

async function runRevit({ wasm, bytes }) {
  progress('Starting the Revit engine');
  await rvt.default({ module_or_path: wasm });

  const out = { type: 'done', summary: null, diagnostics: null, ifc: null, glb: null, failures: [] };
  progress('Step 1 of 3: reading Revit file details');
  try { out.summary = rvt.quickSummary(bytes); } catch (err) { out.failures.push(`File details could not be read: ${err}`); }

  progress('Step 2 of 3: decoding Revit elements (large files can take minutes)');
  let model = null;
  try {
    const result = rvt.openRvtBytesWithDiagnosticsMode(bytes, 'scaffold');
    model = result.model;
    out.diagnostics = result.diagnostics;
  } catch (err) {
    out.failures.push(`Element decode failed: ${err}`);
  }
  if (model) {
    progress('Step 3 of 3: building Revit geometry');
    try { out.glb = rvt.modelToGlb(model); } catch (err) { out.failures.push(`Geometry export failed: ${err}`); }
    // The reader's IFC export cuts door and window openings out of walls; its glTF export does not. It comes second,
    // so the plain view is already safe if this one runs out of memory.
    try { out.ifc = new TextEncoder().encode(rvt.modelToIfcStep(model)); } catch (err) { out.failures.push(`IFC export failed, so openings may not be cut: ${err}`); }
  }
  if (!out.summary && !out.diagnostics) throw new Error(out.failures.join(' '));
  post(out, [out.ifc, out.glb].filter(Boolean).map((b) => b.buffer));
}
