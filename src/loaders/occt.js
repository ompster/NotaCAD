// STEP and IGES through occt-import-js (OpenCascade).
import * as THREE from 'three';
import { runJob } from '../worker-job.js';
import { UserError, asText, countBy, listCounts, nextPaint } from '../util.js';

const STEP_NOT_DRAWN = {
  GEOMETRIC_CURVE_SET: 'curve sets',
  GEOMETRICALLY_BOUNDED_WIREFRAME_SHAPE_REPRESENTATION: 'wireframe representations',
  GEOMETRICALLY_BOUNDED_2D_WIREFRAME_REPRESENTATION: '2D wireframe representations',
  ANNOTATION_OCCURRENCE: 'annotations',
  ANNOTATION_CURVE_OCCURRENCE: 'annotation curves',
  DRAUGHTING_CALLOUT: 'drafting callouts (PMI)',
  TESSELLATED_ANNOTATION_OCCURRENCE: 'tessellated PMI annotations',
};

const IGES_NOT_DRAWN = {
  106: 'copious data', 116: 'points', 202: 'angular dimensions', 206: 'diameter dimensions',
  210: 'labels', 212: 'text notes', 214: 'leaders', 216: 'linear dimensions',
  218: 'ordinate dimensions', 220: 'point dimensions', 222: 'radius dimensions', 228: 'symbols', 230: 'hatched areas',
};

export async function loadOcct(file, format, report, onProgress) {
  const text = asText(file.bytes);
  if (format === 'step') {
    if (!/^\s*ISO-10303-21/.test(text.slice(0, 4096))) throw new UserError('This is not a STEP file: the ISO-10303-21 header is missing.');
    if (!text.slice(-4096).includes('END-ISO-10303-21')) report.issue('The file has no STEP end marker. It looks truncated, so parts may be missing.');
    const found = countBy([...text.matchAll(/=\s*([A-Z0-9_]+)\s*\(/g)].map((m) => m[1]).filter((n) => STEP_NOT_DRAWN[n]).map((n) => STEP_NOT_DRAWN[n]));
    if (found.size) report.issue(`Not drawn (only surfaces and solids are shown): ${listCounts(found)}.`);
  } else {
    const lines = text.split(/\r?\n/);
    if (!lines.some((l) => l[72] === 'S') || !lines.some((l) => l[72] === 'D')) throw new UserError('This is not a fixed-format IGES file: its start or directory section is missing.');
    if (!lines.some((l) => l[72] === 'T')) report.issue('The file has no IGES terminate section. It looks truncated, so parts may be missing.');
    // Each directory entry is two lines; the type number opens the first.
    const types = lines.filter((l) => l[72] === 'D').filter((_, i) => i % 2 === 0).map((l) => Number(l.slice(0, 8)));
    const found = countBy(types.filter((t) => IGES_NOT_DRAWN[t]).map((t) => IGES_NOT_DRAWN[t]));
    if (found.size) report.issue(`Entities that are not drawn: ${listCounts(found)}.`);
    report.issue('Free-standing IGES curves (not part of a surface) are not drawn.');
  }

  const result = await runJob({ job: 'occt', format, bytes: file.bytes.slice() }, 'occt-wasm', onProgress);

  onProgress('Drawing the model');
  await nextPaint();

  const group = new THREE.Group();
  let triangles = 0;
  let emptyMeshes = 0;
  const built = [];
  for (const [number, m] of result.meshes.entries()) {
    if (!m.index.length) { emptyMeshes++; continue; }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    if (m.normal) geometry.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
    geometry.setIndex(new THREE.BufferAttribute(m.index, 1));
    if (!m.normal) geometry.computeVertexNormals();

    const base = m.color ? new THREE.Color().setRGB(...m.color, THREE.SRGBColorSpace) : new THREE.Color(0x9fb0c4);
    const materials = [new THREE.MeshStandardMaterial({ color: base, metalness: 0.05, roughness: 0.6, side: THREE.DoubleSide })];
    materials[0].userData.plain = !m.color;
    // Per-face colours become geometry groups over the triangle ranges.
    if (m.faces.some((f) => f.color)) {
      const byColor = new Map();
      for (const f of m.faces) {
        if (f.last < f.first) continue;
        let slot = 0;
        if (f.color) {
          const key = f.color.join(',');
          if (!byColor.has(key)) {
            const mat = materials[0].clone();
            mat.userData = {};
            mat.color.setRGB(...f.color, THREE.SRGBColorSpace);
            byColor.set(key, materials.push(mat) - 1);
          }
          slot = byColor.get(key);
        }
        geometry.addGroup(f.first * 3, (f.last - f.first + 1) * 3, slot);
      }
    }
    const mesh = new THREE.Mesh(geometry, geometry.groups.length ? materials : materials[0]);
    mesh.name = m.name;
    built[number] = mesh;
    group.add(mesh);
    triangles += m.index.length / 3;
  }
  // Rebuild the assembly structure the reader reports, so parts can be listed under their names.
  const placed = new Set();
  const assemble = (node) => {
    const object = new THREE.Group();
    object.name = node.name ?? '';
    for (const i of node.meshes ?? []) if (built[i] && !placed.has(i)) { placed.add(i); object.add(built[i]); }
    for (const child of node.children ?? []) object.add(assemble(child));
    return object;
  };
  if (result.root) {
    const root = assemble(result.root);
    for (const mesh of built) if (mesh && mesh.parent === group) root.add(mesh);
    group.add(root);
  }
  if (!triangles) throw new UserError(`The ${format.toUpperCase()} file was read, but it holds no surfaces or solids that can be drawn (for example, it contains only curves or points).`);
  if (result.emptyFaces) report.issue(`${result.emptyFaces} of ${result.totalFaces} faces could not be triangulated and are missing.`);
  if (emptyMeshes) report.issue(`${emptyMeshes} bodies produced no triangles and are missing.`);
  report.info('Bodies', built.filter(Boolean).length);
  report.info('Triangles', triangles.toLocaleString());

  return { object: group, up: 'z', units: 'mm', unitsNote: 'Converted to millimetres by the STEP/IGES reader from the units the file declares.' };
}
