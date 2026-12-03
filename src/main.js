import { createViewport } from './viewport.js';
import { createAbout } from './about.js';
import { openLaunchFile } from './desktop.js';
import { createSamples } from './samples.js';
import { createPanel } from './panel.js';
import { themeName, setThemeName } from './theme.js';
import { createMeasure } from './measure.js';
import { createTree, hierarchy } from './tree.js';
import { loadOcct } from './loaders/occt.js';
import { loadStl, loadObj, loadGltf } from './loaders/mesh.js';
import { loadDxf } from './loaders/dxf.js';
import { loadRevit } from './loaders/revit.js';
import { loadIfc } from './loaders/ifc.js';
import { loadDwg } from './loaders/dwg.js';
import { cancelJob } from './worker-job.js';
import { createLoading } from './loading.js';
import { UserError, asText, extensionOf, nextPaint } from './util.js';

const $ = (id) => document.getElementById(id);
const loading = createLoading();
const FORMATS = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', stl: 'stl', obj: 'obj', gltf: 'gltf', glb: 'gltf', dxf: 'dxf', dwg: 'dwg', ifc: 'ifc', rvt: 'revit', rfa: 'revit', rte: 'revit', rft: 'revit' };
const SUPPORTED = 'Supported: STEP, IGES, STL, OBJ, glTF, GLB, DXF (ASCII), DWG, IFC, RVT and RFA.';
const REJECTED = {
  ifczip: 'Zipped IFC is not opened. Extract the .ifc file first.',
  ifcxml: 'The XML form of IFC is not supported. Export it as a plain .ifc file.',
  '3mf': '3MF is not supported. Export as STL, OBJ or GLB.',
  nwd: 'Navisworks files are not supported.',
  skp: 'SketchUp files are not supported.',
  zip: 'Zip archives are not opened. Extract the files first.',
};
const MAX_BYTES = 1024 * 1024 * 1024;

let viewport = null;
try { viewport = createViewport($('viewport')); } catch (err) {
  $('status').textContent = 'WebGL is not available in this browser, so models cannot be drawn.';
  console.error(err);
}

function applyTheme(name) {
  if (viewport) viewport.setTheme(name);
  else setThemeName(name);
  try { localStorage.setItem('notacad-theme', themeName()); } catch { /* storage can be blocked for local files */ }
}
const toggleTheme = () => applyTheme(themeName() === 'studio' ? 'blueprint' : 'studio');
$('theme').addEventListener('click', toggleTheme);
let saved = 'studio';
try { saved = localStorage.getItem('notacad-theme') ?? saved; } catch { /* as above */ }
applyTheme(saved);

const panel = createPanel();
const measure = viewport && createMeasure(viewport);
const tree = viewport && createTree(viewport);
let previewUrl = null;

function addRow(list, key, value) {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = key;
  dd.textContent = value;
  list.append(dt, dd);
}

function addItem(list, text) {
  const li = document.createElement('li');
  li.textContent = text;
  list.append(li);
}

// Each load writes into its own report, which is applied only if that load is still current.
function makeReport(isCurrent) {
  return {
    info: (k, v) => isCurrent() && addRow($('info'), k, v),
    issue: (text) => isCurrent() && addItem($('issues'), text),
    banner: (text, bad = false) => {
      if (!isCurrent()) return;
      $('banner-text').textContent = text;
      $('banner').classList.toggle('bad', bad);
      $('banner').hidden = false;
    },
    preview: (png) => {
      if (!isCurrent()) return;
      previewUrl = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
      $('preview-image').src = previewUrl;
      $('preview').hidden = false;
    },
    revit: (rows, lists) => {
      if (!isCurrent()) return;
      for (const [k, v] of rows) addRow($('revit-info'), k, v);
      for (const [title, items] of lists) {
        const h = document.createElement('h3');
        h.textContent = title;
        const ul = document.createElement('ul');
        for (const item of items) addItem(ul, item);
        $('revit-lists').append(h, ul);
      }
      $('revit').hidden = false;
    },
  };
}

function reset() {
  for (const id of ['info', 'dims', 'issues', 'revit-info', 'revit-lists']) $(id).replaceChildren();
  for (const id of ['banner', 'error', 'revit']) $(id).hidden = true;
  $('units-note').textContent = '';
  delete $('dims').dataset.up;
  viewport?.clear();
  measure?.setActive(false);
  measure?.reset();
  $('measure-toggle').setAttribute('aria-pressed', false);
  tree?.set(null);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('preview').hidden = true;
  $('preview-image').removeAttribute('src');
  $('section').hidden = true;
  $('section-toggle').setAttribute('aria-pressed', false);
  setViewButtons(false);
}

const setViewButtons = (enabled) => { for (const b of document.querySelectorAll('#fit, #ghost, #grid, #measure-toggle, #section-toggle, [data-view]')) b.disabled = !enabled; };

const formatSize = (n) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const formatLength = (v, units) => `${v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 4 })}${units ? ` ${units}` : ''}`;

function formatFor(file) {
  const head = asText(file.bytes.subarray(0, 6));
  const ext = extensionOf(file.name);
  // DWG files are recognised by content too, whatever they are called.
  if (/^AC10\d\d/.test(head)) return 'dwg';
  if (REJECTED[ext]) throw new UserError(REJECTED[ext]);
  if (!FORMATS[ext]) throw new UserError(`".${ext}" files are not supported. ${SUPPORTED}`);
  if (!file.bytes.length) throw new UserError('The file is empty.');
  return FORMATS[ext];
}

let generation = 0;
let currentUnits = '';
let current = null;
// Loaders that run on their own callbacks can throw outside open()'s try. Show that too.
function strayError(reason) {
  if (document.body.dataset.state !== 'loading' || !current) return;
  current.fail(reason);
  generation++;
  cancelJob();
}
window.addEventListener('error', (e) => strayError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => strayError(e.reason));

async function open(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const id = ++generation;
  const isCurrent = () => id === generation;
  cancelJob();
  reset();
  $('empty').hidden = true;
  const report = makeReport(isCurrent);
  const status = (text) => { if (isCurrent()) $('status').textContent = text; };
  // A stage with a fraction fills the bar; without one the length is unknown and the bar just moves.
  const stage = (text, fraction) => { if (!isCurrent()) return; status(text); loading.update(text, fraction); };
  const primaries = files.filter((f) => FORMATS[extensionOf(f.name)]);
  const primary = primaries[0] ?? files[0];
  document.body.dataset.state = 'loading';
  const fail = (err) => {
    loading.stop();
    if (!(err instanceof UserError)) console.error(err);
    $('error-text').textContent = err instanceof UserError ? err.message : `The file could not be read. It may be damaged or use something this viewer does not support. Technical detail: ${err?.message ?? err}`;
    $('error').hidden = false;
    $('banner').hidden = true;
    panel.reveal();
    $('empty').hidden = false;
    status(`Failed to open ${primary.name}`);
    document.body.dataset.state = 'error';
  };
  current = { fail };
  try {
    loading.start(primary.name);
    stage('Reading the file', 0);
    report.info('Name', primary.name);
    report.info('Size', formatSize(primary.size));
    if (primary.size > MAX_BYTES) throw new UserError('The file is larger than 1 GB, which is more than a browser tab can handle.');
    const read = async (f, onFraction) => ({ name: f.name, bytes: await readBytes(f, onFraction) });
    const file = await read(primary, (done) => stage('Reading the file', done)).catch(() => { throw new UserError('The browser could not read the file. Check that it exists and is not locked or online-only.'); });
    const companions = new Map();
    for (const f of files) if (f !== primary && !FORMATS[extensionOf(f.name)]) companions.set(f.name.toLowerCase(), await read(f));
    if (!isCurrent()) return;
    if (primaries.length > 1) report.issue(`Only one model is opened at a time. Ignored: ${primaries.slice(1).map((f) => f.name).join(', ')}.`);

    const format = formatFor(file);
    report.info('Format', format === 'revit' ? 'Revit' : extensionOf(file.name).toUpperCase());
    stage(format === 'step' || format === 'iges' || format === 'dwg' || format === 'ifc' || format === 'revit' ? 'Starting the decoder' : `Parsing the ${extensionOf(file.name).toUpperCase()} model`);
    await nextPaint();
    if (!isCurrent()) return;
    let model;
    if (format === 'step' || format === 'iges') model = await loadOcct(file, format, report, stage);
    else if (format === 'stl') model = loadStl(file, report);
    else if (format === 'obj') model = loadObj(file, companions, report);
    else if (format === 'gltf') model = await loadGltf(file, companions, report, viewport?.renderer);
    else if (format === 'dxf') model = loadDxf(file, report);
    else if (format === 'dwg') model = await loadDwg(file, report, stage);
    else if (format === 'ifc') model = await loadIfc(file, report, stage);
    else model = await loadRevit(file, report, stage);
    if (!isCurrent()) return;
    stage('Preparing the 3D view');
    await nextPaint();
    if (!isCurrent()) return;

    currentUnits = model.units;
    const size = model.object && viewport?.show(model.object, model.up, model.view, model.units);
    if (size) {
      const labels = model.up === 'y' ? ['Width (X)', 'Height (Y)', 'Depth (Z)'] : ['X', 'Y', 'Z'];
      [size.x, size.y, size.z].forEach((v, i) => addRow($('dims'), labels[i], formatLength(v, model.units)));
      $('units-note').textContent = model.unitsNote;
      // Colours each dimension to match its ruler.
      $('dims').dataset.up = model.up;
      setViewButtons(true);
      measure.reset({ units: model.units, note: [model.measureNote, model.units ? '' : 'The file does not state units.'].filter(Boolean).join(' '), axes: ['X', 'Y', 'Z'] });
      tree.set(model.tree ?? hierarchy(model.object));
      // Cut across the up axis by default, which opens up rooms and buildings.
      $('section-axis').value = model.up === 'y' ? '1' : '2';
      $('section-position').value = 750;
      $('section-flip').checked = false;
      status(`Showing ${file.name}`);
    } else {
      addRow($('dims'), 'Size', 'no geometry to measure');
      status(`Opened ${file.name}: nothing to draw`);
      if (model.object) report.issue('The file produced no visible geometry.');
    }
    if (!$('issues').children.length) addItem($('issues'), 'Nothing reported.');
    loading.stop();
    document.body.dataset.state = size ? 'shown' : 'empty';
    // With nothing to draw, the panel is where the explanation is.
    if (!size) panel.reveal();
  } catch (err) {
    if (isCurrent()) fail(err);
  }
}

// Reads in chunks, so large files show how far along they are.
async function readBytes(file, onFraction) {
  const bytes = new Uint8Array(file.size);
  const reader = file.stream().getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value, at);
    at += value.length;
    onFraction?.(at / (file.size || 1));
  }
  if (at !== file.size) throw new Error('short read');
  return bytes;
}

for (const id of ['open', 'empty-open']) $(id).addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { open(e.target.files); e.target.value = ''; });
$('fit').addEventListener('click', () => viewport.fit());
function toggleGrid() {
  if ($('grid').disabled) return;
  const on = $('grid').getAttribute('aria-pressed') !== 'true';
  $('grid').setAttribute('aria-pressed', on);
  viewport.showGrid(on);
}
$('grid').addEventListener('click', toggleGrid);

function toggleMeasure() {
  if ($('measure-toggle').disabled) return;
  const on = !measure.active;
  $('measure-toggle').setAttribute('aria-pressed', on);
  if (on) tree.clearSelection();
  measure.setActive(on);
  if (on) panel.reveal();
}
$('measure-toggle').addEventListener('click', toggleMeasure);

function applySection() {
  const on = $('section-toggle').getAttribute('aria-pressed') === 'true';
  $('section').hidden = !on;
  const axis = Number($('section-axis').value);
  const distance = viewport.section(on ? { axis, fraction: $('section-position').value / 1000, flip: $('section-flip').checked } : null);
  if (distance !== null) $('section-value').textContent = `Cut at ${['X', 'Y', 'Z'][axis]} = ${formatLength(distance, currentUnits)} from the low end. Cut faces are left open.`;
}
$('section-toggle').addEventListener('click', () => {
  $('section-toggle').setAttribute('aria-pressed', $('section-toggle').getAttribute('aria-pressed') !== 'true');
  applySection();
  if (!$('section').hidden) panel.reveal();
  if (!$('section').hidden) $('section').scrollIntoView({ block: 'nearest' });
});
for (const id of ['section-axis', 'section-position', 'section-flip']) $(id).addEventListener('input', applySection);

window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
  const key = e.key.toLowerCase();
  if (key === 'f') viewport?.fit();
  else if (key === 'g') toggleGrid();
  else if (key === 't') toggleTheme();
  else if (key === 'i' && document.body.dataset.state) panel.toggle();
  else if (key === 'm') toggleMeasure();
  else if (key === 'h') tree?.hideSelected();
  else if (key === 'escape') { if (measure?.active) { if (!measure.cancelPoint()) toggleMeasure(); } else tree?.clearSelection(); }
});

// A press that barely moves is a click; anything more is the camera being dragged.
if (viewport) {
  let down = null;
  const canvas = viewport.renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => { down = e.button === 0 ? [e.clientX, e.clientY] : null; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    if (measure.active) measure.click(e.clientX, e.clientY);
    else { const hit = viewport.pick(e.clientX, e.clientY); if (hit) tree.reveal(hit.object); else tree.clearSelection(); }
  });
}
$('ghost').addEventListener('click', () => {
  const on = $('ghost').getAttribute('aria-pressed') !== 'true';
  $('ghost').setAttribute('aria-pressed', on);
  viewport.seeThrough(on);
});
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => viewport.fit(b.dataset.view));


let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { e.preventDefault(); depth++; $('drop').hidden = false; } });
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
window.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('drop').hidden = true; if (e.dataTransfer?.files.length) open(e.dataTransfer.files); });

createAbout();
createSamples(open);
// A dismissed warning stays on record in the panel.
$('banner-close').addEventListener('click', () => {
  $('banner').hidden = true;
  if ($('issues').textContent === 'Nothing reported.') $('issues').replaceChildren();
  const li = document.createElement('li');
  li.textContent = $('banner-text').textContent;
  $('issues').prepend(li);
});

// The page is ready: replace the start-up bar with the drop prompt.
loading.stop();
openLaunchFile(open).catch((err) => console.error(err));
