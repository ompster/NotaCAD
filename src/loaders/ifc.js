// IFC building models: the open export format Revit and other BIM tools write.
import * as THREE from 'three';
import { runJob } from '../worker-job.js';
import { byType, typeName } from '../ifc-types.js';
import { UserError, asText, nextPaint } from '../util.js';

// Turns what the IFC engine read into a scene. Revit files are drawn through this too.
export function buildIfc(geometries, elements) {
  const shapes = new Map(geometries.map(([key, g]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
    geometry.setIndex(new THREE.BufferAttribute(g.index, 1));
    return [key, geometry];
  }));
  const materials = new Map();
  const material = (color) => {
    const key = color.join(',');
    if (!materials.has(key)) {
      const [r, g, b, a] = color;
      const made = new THREE.MeshStandardMaterial({ metalness: 0.05, roughness: 0.65, side: THREE.DoubleSide, transparent: a < 1, opacity: a, depthWrite: a >= 1 });
      made.color.setRGB(r, g, b, THREE.SRGBColorSpace);
      materials.set(key, made);
    }
    return materials.get(key);
  };

  const group = new THREE.Group();
  let triangles = 0;
  const matrix = new THREE.Matrix4();
  for (const element of elements) {
    const meshes = element.parts.map((part) => {
      const mesh = new THREE.Mesh(shapes.get(part.geometry), material(part.color));
      mesh.applyMatrix4(matrix.fromArray(part.matrix));
      triangles += mesh.geometry.index.count / 3;
      return mesh;
    });
    const node = meshes.length === 1 ? meshes[0] : new THREE.Group().add(...meshes);
    node.name = element.name || typeName(element.type);
    node.userData.ifcType = element.type;
    node.userData.name = element.name;
    group.add(node);
  }
  return { group, triangles };
}

export async function loadIfc(file, report, onProgress) {
  const head = asText(file.bytes.subarray(0, 8192));
  if (!/^\uFEFF?\s*ISO-10303-21/.test(head) || !/FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test(head)) throw new UserError('This is not an IFC file: the ISO-10303-21 header naming an IFC version is missing.');
  if (!asText(file.bytes.subarray(-4096)).includes('END-ISO-10303-21')) report.issue('The file has no IFC end marker. It looks truncated, so parts may be missing.');

  const { info, geometries, elements } = await runJob({ job: 'ifc', bytes: file.bytes.slice() }, 'ifc-wasm', onProgress);
  onProgress('Drawing the model');
  await nextPaint();
  const { group, triangles } = buildIfc(geometries, elements);
  report.info('IFC version', info.schema);
  if (info.application) report.info('Written by', info.application);
  if (info.storeys.length) report.info('Storeys', `${info.storeys.length}: ${info.storeys.join(', ')}`);
  report.info('Elements drawn', elements.length.toLocaleString());
  report.info('Triangles', Math.round(triangles).toLocaleString());

  // Two classes can share a plain name, such as the two kinds of wall.
  const missing = new Map();
  for (const [type, n] of Object.entries(info.missing)) missing.set(typeName(type), (missing.get(typeName(type)) ?? 0) + n);
  if (missing.size) report.issue(`Elements with no shape that could be drawn: ${[...missing].map(([name, n]) => `${name} x ${n}`).join(', ')}.`);
  if (info.partial) report.issue(`Elements only partly drawn, because some of their shapes could not be built: ${info.partial.toLocaleString()}.`);
  if (info.rooms) report.issue(`Rooms are not drawn (${info.rooms}): they are empty volumes that would hide the building.`);
  if (info.annotations) report.issue(`Annotations are not drawn (${info.annotations}).`);
  if (info.grids) report.issue(`The file's own grid lines are not drawn (${info.grids}).`);
  const total = [...missing.values()].reduce((sum, n) => sum + n, 0);
  if (!triangles) report.banner('NO 3D GEOMETRY. Nothing in this IFC file could be drawn. Details are in the side panel.', true);
  else if (total || info.partial) {
    const gaps = [total && `${total.toLocaleString()} ${total === 1 ? 'element is' : 'elements are'} missing`, info.partial && `${info.partial.toLocaleString()} ${info.partial === 1 ? 'is' : 'are'} only partly drawn`].filter(Boolean);
    report.banner(`Some of this IFC file could not be drawn: ${gaps.join(', ')}. Details are in the side panel.`);
  }

  const object = triangles ? group : null;
  return { object, tree: object ? byType(object) : null, up: 'y', units: 'm', measureNote: '', unitsNote: 'IFC lengths are shown in metres. These are the extents of everything drawn.' };
}
