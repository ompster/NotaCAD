// Revit projects and families through rvt-rs (WebAssembly), shown via its glTF export.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { revitPreview } from '../cfb.js';
import { runJob } from '../worker-job.js';
import { byType } from '../ifc-types.js';
import { buildIfc } from './ifc.js';
import { UserError, nextPaint } from '../util.js';

const readable = (key) => key.replace(/_/g, ' ');
const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const IFC_TIP = 'For a fuller view, ask for an IFC export (in Revit: File, Export, IFC) and open that.';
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
  if (result.ifc) {
    try {
      // Its own step numbers would read as starting over.
      const { info, geometries, elements } = await runJob({ job: 'ifc', bytes: result.ifc }, 'ifc-wasm', () => onProgress('Cutting door and window openings'));
      onProgress('Drawing the model');
      await nextPaint();
      const built = buildIfc(geometries, elements);
      // Only used when nothing was lost on the way. Otherwise the plain export below shows more.
      // Elements the reader has no shape for are absent from both, so they are not a loss.
      const lost = Object.values(info.missing).reduce((sum, n) => sum + n, 0) + info.partial;
      if (built.triangles && lost <= (d?.exported ? shapeless(d.exported) : 0)) {
        ({ group: object, triangles } = built);
        if (info.rooms) report.issue(roomsNote(info.rooms));
      }
    } catch (err) {
      if (err.message === 'Cancelled.') throw err;
    }
    if (!object && hasOpenings(d)) report.issue('Door and window openings may not be cut out of walls: not every element survived that step, so the plainer view is shown.');
  }
  if (!object && result.glb) {
    try {
      onProgress('Drawing the model');
      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url) => (url.startsWith('data:') || url.startsWith('blob:') ? url : 'data:,'));
      const gltf = await new GLTFLoader(manager).parseAsync(result.glb.buffer, '');
      object = gltf.scene;
      // A room is an empty volume. Drawn, it hazes over the building, so it is left out, as in an IFC view.
      const rooms = [];
      object.traverse((node) => { if (node.userData.ifcType === 'IFCSPACE') rooms.push(node); });
      for (const room of rooms) room.removeFromParent();
      const count = new Set(rooms.map((r) => r.userData.entityIndex ?? r.uuid)).size;
      if (count) report.issue(roomsNote(count));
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

  if (!object) {
    const family = /\.rfa$/i.test(file.name);
    report.banner(`NO 3D GEOMETRY. ${family ? 'The Revit reader generally cannot rebuild family (.rfa) geometry.' : `Nothing drawable was decoded from this file. ${IFC_TIP}`} Details are in the side panel.`, true);
  } else {
    report.banner(revitWarning(d));
  }
  if (!object) {
    const picture = revitPreview(file.bytes);
    if (picture) report.preview(picture);
  }
  return { object, tree: object ? byType(object) : null, up: 'y', units: 'm', measureNote: 'This Revit view may not match Revit. Do not rely on distances for design or coordination.', unitsNote: 'The Revit reader exports in metres. These are the extents of the decoded geometry only, which may not be the whole building.' };
}

const roomsNote = (n) => `Rooms are not drawn (${n}): they are empty volumes that would hide the building.`;

const hasOpenings = (d) => entries(d?.exported?.by_ifc_type).some(([type, n]) => n && /^IFC(DOOR|WINDOW|OPENINGELEMENT)$/.test(type));

// Elements the reader knows about but gives no shape.
const shapeless = (e) => Math.max(0, e.building_elements - e.building_elements_with_geometry - (e.building_elements_carried_by_parts ?? 0));

// Says what the reader knows is wrong. It cannot count what it never recognised. Its list of skipped
// records includes noise, so those are not counted here; the side panel lists them.
function revitWarning(d) {
  const e = d?.exported;
  const gaps = [];
  if (e && shapeless(e)) gaps.push(plural(shapeless(e), 'element has no shape', 'elements have no shape'));
  if (e?.bounding_box_bodies) gaps.push(plural(e.bounding_box_bodies, 'shape is a plain box', 'shapes are plain boxes'));
  const parts = ['Revit view: check anything important against the original.'];
  if (gaps.length) parts.push(`Known gaps: ${gaps.join(', ')}.`);
  if (d?.skipped?.length) parts.push('Some records in the file were not read; the side panel lists them.');
  else if (!gaps.length) parts.push('The reader reports no gaps, but cannot count what it did not recognise.');
  return `${parts.join(' ')} ${IFC_TIP}`;
}

function describe(d, report) {
  const c = d.confidence;
  const e = d.exported;
  const rows = [
    ['Reader confidence', c ? `${readable(c.level)} (score ${Math.round(c.score * 100)}%, not a measure of completeness)` : 'not reported'],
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
    const without = shapeless(e);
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
