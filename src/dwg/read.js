// Reads a DWG with LibreDWG (WebAssembly) and converts it to the viewer's drawing model.
import { LibreDwg } from '@mlightcad/libredwg-web';
import { LibreEntityConverter } from '../../node_modules/@mlightcad/libredwg-web/lib/converter/entityConverter.js';
import createModule from '../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.js';
import { aciColor } from '../aci.js';
import { isSab, isSat, tessellateSab, tessellateSat } from './acis.js';

const DEG = 180 / Math.PI;
const CRITICAL = 128;
// Surface entities hold ACIS data like solids, but the converter leaves them out.
const SURFACES = /^(PLANE|EXTRUDED|REVOLVED|LOFTED|SWEPT|NURB)SURFACE$|^SURFACE$/;
const ENTITY_CLASS = 498;
// Entity classes that do reach the converter.
const KNOWN_CLASSES = /^(HATCH|IMAGE|LWPOLYLINE|MESH|MULTILEADER|MLINE|ACAD_TABLE|WIPEOUT|OLE2FRAME|HELIX|ARC_DIMENSION|LARGE_RADIAL_DIMENSION|ACAD_PROXY_ENTITY)$/;
// Bit 4 (unhandled object classes) is reported by name instead, from the class table.
const WARNINGS = { 1: 'checksum mismatch', 2: 'some features are not supported', 8: 'invalid object type', 16: 'invalid handle', 32: 'invalid extended data', 64: 'value out of range' };

const xyz = (p, z = 0) => ({ x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? z });
const normalOf = (e) => { const n = e.extrusionDirection; return n && (n.x || n.y || n.z) ? [n.x, n.y, n.z] : undefined; };

function common(e, extra) {
  const index = e.colorIndex;
  let color = typeof e.color === 'number' && index !== 256 && index !== 0 ? e.color : undefined;
  if (color === undefined && index > 0 && index < 256) color = aciColor(index);
  return { type: e.type, layer: e.layer, color, byBlock: index === 0, visible: e.isVisible !== false, inPaperSpace: !!e.isInPaperSpace, ...extra };
}

const text = (e, t) => common(e, {
  type: 'TEXT', text: t.text, textHeight: t.textHeight, rotation: (t.rotation ?? 0) * DEG, halign: t.halign, valign: t.valign,
  startPoint: xyz(t.startPoint, t.elevation), endPoint: xyz(t.endPoint, t.elevation), normal: normalOf(t),
});

function hatchLoops(path) {
  if (path.vertices) return [{ vertices: path.vertices.map((v) => ({ x: v.x, y: v.y, bulge: v.bulge })), closed: true }];
  return (path.edges ?? []).map((edge) => {
    if (edge.type === 1) return { vertices: [edge.start, edge.end] };
    if (edge.type === 2) return { arc: { center: edge.center, rx: edge.radius, ry: edge.radius, rotation: 0, start: edge.startAngle, end: edge.endAngle, ccw: edge.isCCW !== false } };
    if (edge.type === 3) { const r = Math.hypot(edge.end.x, edge.end.y); return { arc: { center: edge.center, rx: r, ry: r * edge.lengthOfMinorAxis, rotation: Math.atan2(edge.end.y, edge.end.x), start: edge.startAngle, end: edge.endAngle, ccw: edge.isCCW !== false } }; }
    return { spline: { degree: edge.degree, knots: edge.knots, control: edge.controlPoints ?? [], fit: edge.fitDatum ?? [] } };
  });
}

function convert(e, solid) {
  switch (e.type) {
    case 'LINE': return common(e, { vertices: [xyz(e.startPoint), xyz(e.endPoint)] });
    case 'LWPOLYLINE': return common(e, { vertices: e.vertices, shape: !!(e.flag & 513), elevation: e.elevation, normal: normalOf(e) });
    case 'POLYLINE2D':
    case 'POLYLINE3D':
      if (e.flag & 64) return common(e, { type: 'POLYLINE', isPolyfaceMesh: true, vertices: e.vertices.map((v) => (v.polyfaceIndex0 === undefined ? v : { faceA: v.polyfaceIndex0, faceB: v.polyfaceIndex1, faceC: v.polyfaceIndex2, faceD: v.polyfaceIndex3 })) });
      if (e.flag & 16) return common(e, { type: 'POLYLINE', is3dPolygonMesh: true });
      return common(e, { type: 'POLYLINE', vertices: e.vertices.filter((v) => !(v.flag & 16)), shape: !!(e.flag & 1), elevation: e.elevation ?? 0, normal: e.type === 'POLYLINE2D' ? normalOf(e) : undefined });
    case 'CIRCLE': return common(e, { center: xyz(e.center), radius: e.radius, normal: normalOf(e) });
    case 'ARC': return common(e, { center: xyz(e.center), radius: e.radius, startAngle: e.startAngle, endAngle: e.endAngle, normal: normalOf(e) });
    case 'ELLIPSE': return common(e, { center: xyz(e.center), majorAxisEndPoint: xyz(e.majorAxisEndPoint), axisRatio: e.axisRatio, startAngle: e.startAngle, endAngle: e.endAngle, normal: normalOf(e) });
    case 'SPLINE': return common(e, { controlPoints: e.controlPoints, knotValues: e.knots, degreeOfSplineCurve: e.degree, weights: e.weights, fitPoints: e.fitPoints });
    case 'POINT': return common(e, { position: xyz(e.position) });
    case '3DFACE':
    case 'TRACE':
    case 'SOLID': {
      const corners = [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean).map((p) => xyz(p));
      return common(e, { type: e.type === 'TRACE' ? 'SOLID' : e.type, vertices: corners, normal: e.type === '3DFACE' ? undefined : normalOf(e) });
    }
    case 'INSERT': return common(e, { name: e.name, position: xyz(e.insertionPoint), xScale: e.xScale, yScale: e.yScale, zScale: e.zScale, rotation: e.rotation * DEG, columnCount: e.columnCount, rowCount: e.rowCount, columnSpacing: e.columnSpacing, rowSpacing: e.rowSpacing, normal: normalOf(e), attributes: (e.attribs ?? []).filter((a) => !(a.flags & 1) && a.text?.text).map((a) => text({ ...a, type: 'ATTRIB' }, a.text)) });
    case 'DIMENSION': return common(e, { block: e.name });
    case 'TEXT': return text(e, e);
    case 'MTEXT': return common(e, { position: xyz(e.insertionPoint), height: e.textHeight, text: e.text, attachmentPoint: e.attachmentPoint, rotation: (e.rotation ?? 0) * DEG, directionVector: e.direction, width: e.rectWidth });
    case 'ATTDEF': return null;
    case 'HATCH': return common(e, { solid: !!e.solidFill, loops: e.boundaryPaths.map(hatchLoops), lines: (e.definitionLines ?? []).map((l) => ({ angle: l.angle, base: l.base, offset: l.offset })), elevation: 0, normal: normalOf(e) });
    case 'ATTRIB': return e.text && !(e.flags & 1) ? text(e, e.text) : null;
    case 'LEADER': return common(e, { type: 'POLYLINE', vertices: e.vertices ?? [] });
    case 'MESH': {
      const triangles = [];
      const v = (i) => [e.vertices[i * 3], e.vertices[i * 3 + 1], e.vertices[i * 3 + 2]];
      for (let i = 0; i < e.faces.length; i += e.faces[i] + 1) for (let k = 2; k < e.faces[i]; k++) triangles.push(...v(e.faces[i + 1]), ...v(e.faces[i + k]), ...v(e.faces[i + k + 1]));
      return common(e, { type: 'MESH', mesh: { triangles, edges: [] } });
    }
    case '3DSOLID':
    case 'REGION':
    case 'SURFACE':
    case 'BODY': return common(e, solid(e));
    case 'MLINE': {
      // Each element line is offset from the picked vertices along the mitre direction.
      const count = e.vertices?.[0]?.lines?.length ?? 0;
      const parts = Array.from({ length: count }, (_, line) => common(e, { type: 'POLYLINE', shape: !!(e.flags & 2), vertices: e.vertices.map((v) => { const d = v.lines[line]?.segmentParams?.[0] ?? 0; return { x: v.vertex.x + v.miterDirection.x * d, y: v.vertex.y + v.miterDirection.y * d, z: v.vertex.z + v.miterDirection.z * d }; }) }));
      return common(e, parts.length ? { type: 'GROUP', parts } : {});
    }
    case 'MULTILEADER': {
      const parts = [];
      for (const section of e.leaderSections ?? []) {
        for (const line of section.leaderLines ?? []) parts.push(common(e, { type: 'POLYLINE', vertices: [...line.vertices, ...(section.lastLeaderLinePointSet === false ? [] : [section.lastLeaderLinePoint].filter(Boolean))] }));
      }
      if (e.textContent && e.textAnchor) parts.push(common(e, { type: 'MTEXT', position: xyz(e.textAnchor), height: e.textHeight, text: e.textContent, attachmentPoint: 1, directionVector: e.textDirection }));
      return common(e, parts.length ? { type: 'GROUP', parts } : {});
    }
    case 'ACAD_TABLE': return common(e, e.name ? { type: 'INSERT', name: e.name, position: xyz(e.startPoint), rotation: Math.atan2(e.directionVector?.y ?? 0, e.directionVector?.x || 1) * DEG } : {});
    default: return common(e, {});
  }
}

export async function readDwg(wasmBytes, fileBytes, progress) {
  let memory = null;
  const log = [];
  const wasm = await createModule({
    print: (s) => log.push(s),
    printErr: (s) => log.push(s),
    // Instantiate from the embedded bytes, and keep hold of the memory to read solid data from it.
    instantiateWasm: (imports, done) => {
      WebAssembly.instantiate(wasmBytes, imports).then(({ instance, module }) => {
        memory = [...Object.values(instance.exports), ...Object.values(imports).flatMap(Object.values)].find((x) => x instanceof WebAssembly.Memory);
        done(instance, module);
      });
      return {};
    },
  });
  const lib = LibreDwg.createByWasmInstance(wasm);

  progress('Reading the DWG');
  wasm.FS.writeFile('input.dwg', fileBytes);
  const read = wasm.dwg_read_file('input.dwg');
  wasm.FS.unlink('input.dwg');
  if (!read.data || read.error >= CRITICAL) throw new Error(`The DWG reader could not read this file (error code ${read.error}). It may be damaged, truncated or a DWG version that is not supported.`);
  const db = lib.convert(read.data);
  const notes = Object.entries(WARNINGS).filter(([bit]) => read.error & bit).map(([, label]) => label);

  const solids = { total: 0, faces: 0, approximate: 0, unreadable: 0, failed: {} };
  const cache = new Map();
  let expected = 0;
  function solid(e) {
    if (cache.has(e.handle)) return cache.get(e.handle);
    let result = {};
    solids.total++;
    if (expected) progress(`Building 3D solid ${Math.min(solids.total, expected)} of ${expected}`, Math.min(solids.total, expected) / expected);
    try {
      const start = typeof e.data === 'number' ? e.data : 0;
      const heap = new Uint8Array(memory.buffer);
      if (!start) throw new Error('no solid data');
      let mesh;
      if (isSab(heap.subarray(start, start + 15))) mesh = tessellateSab(heap.slice(start, findEnd(heap, start)));
      else {
        // Older files hold text, ending in a zero byte.
        const text = new TextDecoder('latin1').decode(heap.slice(start, heap.indexOf(0, start)));
        if (!isSat(text)) throw new Error('unrecognised solid data');
        mesh = tessellateSat(text);
      }
      solids.faces += mesh.faceCount;
      solids.approximate += mesh.approximate;
      for (const [kind, n] of mesh.failed) solids.failed[kind] = (solids.failed[kind] ?? 0) + n;
      result = { mesh: { triangles: mesh.triangles, edges: mesh.edges } };
      if (!mesh.triangles.length && !mesh.edges.length) throw new Error('empty solid');
    } catch {
      solids.unreadable++;
    }
    cache.set(e.handle, result);
    return result;
  }

  progress('Building 3D solids and blocks');
  const everything = db.tables.BLOCK_RECORD.entries.filter((b) => !/^\*(model|paper)_space/i.test(b.name)).flatMap((b) => b.entities).concat(db.entities);
  expected = new Set(everything.filter((e) => /^(3DSOLID|REGION|BODY)$/.test(e.type)).map((e) => e.handle)).size;
  const byHandle = new Map(db.tables.BLOCK_RECORD.entries.map((b) => [String(b.handle).toUpperCase(), b.name]));
  // Block attributes appear both on their INSERT and as entities of their own.
  const attached = new Set(db.tables.BLOCK_RECORD.entries.flatMap((b) => b.entities).concat(db.entities).flatMap((e) => (e.attribs ?? []).map((a) => a.handle)));
  const list = (entities) => entities
    .filter((e) => !(e.type === 'ATTRIB' && attached.has(e.handle)))
    .map((e) => convert(e.type === 'ACAD_TABLE' && !e.name ? { ...e, name: byHandle.get(String(e.blockRecordHandle).toUpperCase()) } : e, solid))
    .filter(Boolean);
  const blocks = {};
  for (const b of db.tables.BLOCK_RECORD.entries) {
    if (/^\*(model|paper)_space/i.test(b.name)) continue;
    blocks[b.name] = { position: xyz(b.basePoint), entities: list(b.entities) };
  }
  const layers = {};
  for (const l of db.tables.LAYER.entries) layers[l.name] = { color: aciColor(l.colorIndex) ?? 0xffffff, visible: !l.off, frozen: !!l.frozen };
  const entities = list(db.entities);
  // Entity classes the converter skipped: draw the surfaces, name the rest.
  const converter = new LibreEntityConverter(lib);
  const owners = new Map(db.tables.BLOCK_RECORD.entries.map((b) => [String(b.handle), /^\*model_space$/i.test(b.name) ? entities : blocks[b.name]?.entities]));
  const missing = {};
  const objects = wasm.dwg_get_num_objects(read.data);
  for (let i = 0; i < objects; i++) {
    const object = wasm.dwg_get_object(read.data, i);
    const name = wasm.dwg_object_get_dxfname(object);
    if (!SURFACES.test(name)) continue;
    try {
      const entity = lib.dwg_object_to_entity(object);
      const tio = lib.dwg_object_to_entity_tio(object);
      const attributes = converter.getCommonAttrs(entity);
      const surface = convert({ ...attributes, type: 'SURFACE', version: lib.dwg_dynapi_entity_data(tio, 'version'), data: lib.dwg_dynapi_entity_data(tio, 'acis_data') }, solid);
      (owners.get(String(attributes.ownerBlockRecordSoftId)) ?? entities).push(surface);
    } catch {
      missing[name] = (missing[name] ?? 0) + 1;
    }
  }
  const scene = {};
  const classes = lib.dwg_get_num_classes(read.data);
  for (let i = 0; i < classes; i++) {
    const c = lib.dwg_get_class(read.data, i);
    // Entity classes only: other objects (materials, styles, history) draw nothing.
    if (/^(LIGHT|CAMERA|SUN)$/.test(c.dxfname) && c.num_instances) scene[c.dxfname.toLowerCase()] = c.num_instances;
    else if (c.item_class_id !== ENTITY_CLASS || !c.num_instances || SURFACES.test(c.dxfname)) continue;
    else if (!KNOWN_CLASSES.test(c.dxfname)) missing[c.dxfname] = (missing[c.dxfname] ?? 0) + c.num_instances;
  }
  lib.dwg_free(read.data);
  return { entities, blocks, layers, units: db.header.INSUNITS, solids, notes, missing, scene };
}

function findEnd(heap, start) {
  // The stream finishes with the tagged words "End of ACIS data" (or "ASM").
  const tails = ['ACIS', 'ASM'].map((word) => [...word].map((c) => c.charCodeAt(0)).concat(13, 4, 100, 97, 116, 97));
  const limit = Math.min(heap.length - 16, start + 64 * 1024 * 1024);
  for (let i = start + 40; i < limit; i++) {
    if (heap[i] !== 65) continue;
    const tail = tails.find((t) => t.every((b, k) => heap[i + k] === b));
    if (tail) return i + tail.length;
  }
  throw new Error('solid data has no end marker');
}
