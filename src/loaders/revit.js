// Revit projects and families through rvt-rs (WebAssembly), shown via its glTF export.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { revitPreview } from '../cfb.js';
import { runJob } from '../worker-job.js';
import { UserError, nextPaint } from '../util.js';

const readable = (key) => key.replace(/_/g, ' ');
const LARGE_BYTES = 150 * 1024 * 1024;
// Rust maps arrive from the decoder as JavaScript Maps; accept plain objects too.
const entries = (m) => (m instanceof Map ? [...m] : Object.entries(m ?? {}));

export async function loadRevit(file, report, onProgress) {
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (!magic.every((b, i) => file.bytes[i] === b)) throw new UserError('This is not a Revit file: it does not start with the compound-file signature Revit uses. It may be damaged or renamed.');
  if (!document.getElementById('rvt-wasm')) throw new UserError('This build of the viewer does not include Revit support. Run "npm run build:revit" and then "npm run build".');
  if (file.bytes.length > LARGE_BYTES) report.issue('This is a very large file. The browser may run out of memory.');

  const result = await runJob({ job: 'revit', bytes: file.bytes.slice() }, 'rvt-wasm', onProgress);
  onProgress('Drawing the model');
  await nextPaint();
  const { summary, diagnostics: d } = result;
  for (const failure of result.failures) report.issue(failure);

  if (summary) {
    report.info('Revit release', summary.version || 'unknown');
    if (summary.build) report.info('Revit build', summary.build);
    const atom = summary.partatom;
    if (atom?.title) report.info('Title', atom.title);
  }
  if (d) describe(d, report);

  let object = null;
  let triangles = 0;
  if (result.glb) {
    try {
      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url) => (url.startsWith('data:') || url.startsWith('blob:') ? url : 'data:,'));
      const gltf = await new GLTFLoader(manager).parseAsync(result.glb.buffer, '');
      object = gltf.scene;
      object.traverse((node) => {
        if (!node.isMesh) return;
        const g = node.geometry;
        triangles += (g.index?.count ?? g.getAttribute('position')?.count ?? 0) / 3;
        for (const m of [node.material].flat()) m.side = THREE.DoubleSide;
        if (!g.hasAttribute('normal')) g.computeVertexNormals();
      });
    } catch (err) {
      report.issue(`The decoded geometry could not be drawn: ${err.message ?? err}`);
    }
  }
  if (!triangles) object = null;
  report.info('Triangles', Math.round(triangles).toLocaleString());

  const exported = d?.exported;
  const boxes = exported?.bounding_box_bodies ?? 0;
  if (!object) {
    const family = /\.rfa$/i.test(file.name);
    report.banner(`NO 3D GEOMETRY. ${family ? 'The Revit reader generally cannot rebuild family (.rfa) geometry.' : 'Nothing drawable was decoded from this file.'} Details are in the side panel.`, true);
  } else {
    const parts = ['PARTIAL RECONSTRUCTION. Do not rely on this view for measurement or coordination.'];
    if (boxes) parts.push(`${boxes.toLocaleString()} bodies are only bounding boxes.`);
    if (d?.confidence) parts.push(`The reader rates its confidence "${readable(d.confidence.level)}" (${Math.round(d.confidence.score * 100)}%). That score does not measure how complete the model is.`);
    report.banner(parts.join(' '));
  }
  if (!object) {
    const picture = revitPreview(file.bytes);
    if (picture) report.preview(picture);
  }
  return { object, tree: object ? byType(object) : null, up: 'y', units: 'm', measureNote: 'This Revit view is a partial reconstruction. Do not rely on distances for design or coordination.', unitsNote: 'The Revit reader exports in metres. These are the extents of the decoded geometry only, which may not be the whole building.' };
}

// IFC class names that do not read well when only lower-cased.
const TYPE_NAMES = { IFCBUILDINGELEMENTPROXY: 'Other building element', IFCCURTAINWALL: 'Curtain wall', IFCSANITARYTERMINAL: 'Sanitary fixture', IFCBUILDINGSTOREY: 'Storey', IFCWALLSTANDARDCASE: 'Wall', IFCFURNISHINGELEMENT: 'Furnishing', IFCOPENINGELEMENT: 'Opening', IFCSTAIRFLIGHT: 'Stair flight', IFCLIGHTFIXTURE: 'Light fixture', IFCFLOWTERMINAL: 'Flow terminal', IFCDUCTSEGMENT: 'Duct', IFCPIPESEGMENT: 'Pipe', IFCDUCTFITTING: 'Duct fitting', IFCPIPEFITTING: 'Pipe fitting' };

// Elements grouped by their IFC class, for example "Wall (24)".
function byType(object) {
  const groups = new Map();
  object.traverse((node) => {
    const type = node.userData.ifcType;
    if (!type) return;
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push(node);
  });
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([type, nodes]) => {
    const plain = type.replace(/^IFC/, '').toLowerCase();
    return { label: `${TYPE_NAMES[type] ?? `${plain[0].toUpperCase()}${plain.slice(1)}`} (${nodes.length})`, objects: nodes, children: nodes.map((n) => ({ label: n.userData.name || n.name, objects: [n] })) };
  });
}

function describe(d, report) {
  const c = d.confidence;
  const e = d.exported;
  const rows = [
    ['Reader confidence', c ? `${readable(c.level)} (score ${Math.round(c.score * 100)}%)` : 'not reported'],
    ['Typed elements', c?.has_typed_elements ? 'yes' : 'no'],
    ['Geometry decoded', c?.has_geometry ? 'yes' : 'no'],
    ['Export mode', 'scaffold (shows whatever can be decoded)'],
  ];
  if (e) {
    rows.push(['Building elements', e.building_elements.toLocaleString()]);
    rows.push(['With geometry', e.building_elements_with_geometry.toLocaleString()]);
    rows.push(['Bounding-box bodies', (e.bounding_box_bodies ?? 0).toLocaleString()]);
    if (e.bounding_box_spaces) rows.push(['Bounding-box spaces', e.bounding_box_spaces.toLocaleString()]);
    rows.push(['Storeys', e.storey_count]);
    const without = e.building_elements - e.building_elements_with_geometry - (e.building_elements_carried_by_parts ?? 0);
    if (without > 0) report.issue(`${without.toLocaleString()} building elements have no geometry and are not displayed.`);
    if (e.bounding_box_bodies) report.issue(`${e.bounding_box_bodies.toLocaleString()} bodies are shown as bounding boxes, not their real shape.`);
  }
  const lists = [];
  if (d.warnings?.length) lists.push(['Decoder warnings', d.warnings]);
  for (const s of d.skipped ?? []) {
    const classes = entries(s.classes).map(([k, n]) => `${k} x ${n}`).join(', ');
    report.issue(`Skipped by the decoder: ${readable(s.reason)} (${s.count})${classes ? `: ${classes}` : ''}`);
  }
  for (const f of d.unsupported_features ?? []) report.issue(`Unsupported: ${f}`);
  if (e?.body_sources) lists.push(['Where bodies came from', [
    ...entries(e.body_sources).map(([k, n]) => `${readable(k)}: ${n.toLocaleString()}`),
    ...(entries(e.body_sources).some(([k]) => k.includes('bbox')) ? ['"bbox" bodies start from the stored element box. Only those counted as bounding-box bodies above are left as a plain box.'] : []),
  ]]);
  if (e?.by_ifc_type) lists.push(['Decoded entities by type', entries(e.by_ifc_type).map(([k, n]) => `${k}: ${n.toLocaleString()}`)]);
  report.revit(rows, lists);
}
