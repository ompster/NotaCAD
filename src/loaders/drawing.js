// Draws a 2D/3D drawing model (shared by DXF and DWG): linework, faces, solids, blocks, text and hatches.
import * as THREE from 'three';
import { curvePoint } from '../nurbs.js';
import { UserError, countBy, listCounts } from '../util.js';

export const UNITS = { 1: 'in', 2: 'ft', 3: 'mi', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 8: 'microinch', 9: 'mil', 10: 'yd', 14: 'dm' };
const SEGMENTS = 72;
const TAU = Math.PI * 2;
const MAX_NUMBERS = 30e6;
const MAX_TEXTS = 4000;
const MAX_DEPTH = 16;
// Near black and near white mean "the default pen", which has to contrast with whichever theme is on.
const neutral = (c) => { const channels = [c >> 16, (c >> 8) & 255, c & 255]; return Math.max(...channels) < 0x40 || Math.min(...channels) > 0xd8; };
// Above this many solids and blocks in one drawing they are listed by kind, not one by one.
const MAX_ENTRIES = 600;
const OWN_ENTRY = /^(3DSOLID|BODY|REGION|SURFACE|MESH|INSERT)$/;
const KINDS = { LINE: 'Lines', LWPOLYLINE: 'Polylines', POLYLINE: 'Polylines', CIRCLE: 'Circles', ARC: 'Arcs', ELLIPSE: 'Ellipses', SPLINE: 'Splines', POINT: 'Points', '3DFACE': '3D faces', SOLID: 'Filled shapes', HATCH: 'Hatches', TEXT: 'Text', MTEXT: 'Text', ATTRIB: 'Text', DIMENSION: 'Dimensions', GROUP: 'Leaders and multilines' };
const SINGULAR = { '3DSOLID': '3D solid', BODY: 'Body', REGION: 'Region', SURFACE: 'Surface', MESH: 'Mesh' };

const V = (p, z = 0) => new THREE.Vector3(p.x ?? 0, p.y ?? 0, p.z ?? z);

// AutoCAD's "arbitrary axis algorithm" for object coordinate systems.
function ocs(normal) {
  if (!normal) return null;
  const n = new THREE.Vector3(...normal).normalize();
  if (!n.lengthSq() || n.z > 0.999999999) return null;
  const x = (Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).cross(n).normalize();
  return new THREE.Matrix4().makeBasis(x, n.clone().cross(x), n);
}

function arcPoints(cx, cy, cz, rx, ry, rotation, start, end) {
  let sweep = end - start;
  while (sweep <= 1e-9) sweep += TAU;
  const n = Math.max(2, Math.ceil((SEGMENTS * sweep) / TAU));
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = start + (sweep * i) / n;
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    return [cx + x * cos - y * sin, cy + x * sin + y * cos, cz];
  });
}

// A polyline segment with a bulge is a circular arc with included angle 4*atan(bulge).
function bulgePoints(a, b, bulge) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (!bulge || !chord) return [[b.x, b.y, b.z ?? 0]];
  const theta = 4 * Math.atan(bulge);
  const k = 1 / (2 * Math.tan(theta / 2));
  const cx = (a.x + b.x) / 2 - dy * k;
  const cy = (a.y + b.y) / 2 + dx * k;
  const r = Math.hypot(a.x - cx, a.y - cy);
  const start = Math.atan2(a.y - cy, a.x - cx);
  const n = Math.max(2, Math.ceil((SEGMENTS * Math.abs(theta)) / TAU));
  return Array.from({ length: n }, (_, i) => {
    const t = start + (theta * (i + 1)) / n;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t), a.z ?? 0];
  });
}

function polylinePoints(vertices, closed, elevation = 0) {
  const v = vertices.map((p) => ({ x: p.x, y: p.y, z: p.z || elevation, bulge: p.bulge }));
  const out = [[v[0].x, v[0].y, v[0].z]];
  const count = closed ? v.length : v.length - 1;
  for (let i = 0; i < count; i++) out.push(...bulgePoints(v[i], v[(i + 1) % v.length], v[i].bulge));
  return out;
}

function splinePoints(e) {
  const control = e.controlPoints ?? [];
  const knots = e.knotValues ?? [];
  const degree = e.degreeOfSplineCurve;
  if (control.length && degree && knots.length === control.length + degree + 1) {
    const weights = e.weights?.length === control.length ? e.weights : null;
    const points = control.map((p, i) => [p.x, p.y, p.z ?? 0, weights?.[i] || 1]);
    const lo = knots[degree];
    const hi = knots[control.length];
    const n = Math.max(32, control.length * 12);
    return Array.from({ length: n + 1 }, (_, s) => curvePoint(degree, knots, points, lo + ((hi - lo) * s) / n));
  }
  if (e.fitPoints?.length > 1) {
    const curve = new THREE.CatmullRomCurve3(e.fitPoints.map((p) => V(p)), false, 'centripetal');
    return curve.getPoints(e.fitPoints.length * 12).map((p) => p.toArray());
  }
  return null;
}

function hatchOutline(loop) {
  const out = [];
  for (const part of loop) {
    let points;
    if (part.arc) {
      const { center, rx, ry, rotation, start, end, ccw } = part.arc;
      points = arcPoints(center.x, center.y, 0, rx, ry, rotation, ccw ? start : -end, ccw ? end : -start);
      if (!ccw) points.reverse();
    } else if (part.spline) {
      const { degree, knots, control, fit } = part.spline;
      points = splinePoints({ degreeOfSplineCurve: degree, knotValues: knots, controlPoints: control, fitPoints: fit }) ?? (control.length ? control : fit).map((p) => [p.x, p.y, 0]);
      points = points.map((p) => [p[0], p[1], 0]);
    } else if (part.vertices?.length) points = part.vertices.some((v) => v.bulge) ? polylinePoints(part.vertices, part.closed) : part.vertices.map((v) => [v.x, v.y, 0]);
    else continue;
    for (const p of points) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-9) out.push(p);
  }
  return out;
}

// Pattern hatches: parallel lines clipped to the boundary (dashes are drawn solid).
function patternLines(loops, lines) {
  const segments = [];
  for (const line of lines) {
    const angle = (line.angle > TAU ? (line.angle * Math.PI) / 180 : line.angle) || 0;
    const dir = [Math.cos(angle), Math.sin(angle)];
    const across = [-dir[1], dir[0]];
    const spacing = Math.abs(line.offset.x * across[0] + line.offset.y * across[1]);
    if (!(spacing > 0)) continue;
    const base = line.base.x * across[0] + line.base.y * across[1];
    const local = loops.map((l) => l.map((p) => [p[0] * dir[0] + p[1] * dir[1], p[0] * across[0] + p[1] * across[1], p[2]]));
    const heights = local.flat().map((p) => p[1]);
    const from = Math.ceil((Math.min(...heights) - base) / spacing);
    const to = Math.floor((Math.max(...heights) - base) / spacing);
    if (to - from > 2000) continue;
    for (let i = from; i <= to; i++) {
      const y = base + i * spacing + spacing * 1e-7;
      const hits = [];
      for (const loop of local) {
        for (let k = 0; k < loop.length; k++) {
          const a = loop[k];
          const b = loop[(k + 1) % loop.length];
          if ((a[1] > y) !== (b[1] > y)) hits.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
        }
      }
      hits.sort((a, b) => a - b);
      for (let k = 0; k + 1 < hits.length; k += 2) for (const x of [hits[k], hits[k + 1]]) segments.push([x * dir[0] + y * across[0], x * dir[1] + y * across[1], loops[0][0][2]]);
    }
  }
  return segments;
}

export function plainText(raw) {
  return String(raw ?? '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\/g, '\u0001')
    .replace(/\\P/g, '\n')
    .replace(/\\~/g, ' ')
    .replace(/\\S([^;^#/]*)[\^#/]([^;]*);/g, '$1/$2')
    .replace(/\\[ACcFfHQTWp][^;\\{}]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/(^|[^\\])[{}]/g, '$1')
    .replace(/\\([{}])/g, '$1')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[pP]/g, '±')
    .replace(/%%[uUoO]/g, '')
    .replace(/\u0001/g, '\\');
}

// Text is painted on a canvas with an installed system font and shown on a flat quad.
function textMesh({ lines, height, align, baseline, color }) {
  const size = 64;
  const font = `${size}px "Segoe UI", Arial, sans-serif`;
  const canvas = document.createElement('canvas');
  let g = canvas.getContext('2d');
  g.font = font;
  const width = Math.min(4096, Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + 8);
  const pitch = size * 1.2;
  canvas.width = Math.max(8, width);
  canvas.height = Math.min(4096, Math.ceil(pitch * lines.length + size * 0.15));
  g = canvas.getContext('2d');
  g.font = font;
  g.fillStyle = '#fff';
  lines.forEach((line, i) => g.fillText(line, 4, size * 0.9 + i * pitch));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const scale = height / (size * 0.72);
  const w = canvas.width * scale;
  const h = canvas.height * scale;
  const first = (size * 0.9) * scale;
  const last = first + (lines.length - 1) * pitch * scale;
  const x = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
  const top = baseline === 'top' ? 0 : baseline === 'middle' ? h / 2 : baseline === 'bottom' ? h : baseline === 'last' ? last : first;
  const geometry = new THREE.PlaneGeometry(w, h).translate(x + w / 2, top - h / 2, 0);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, color, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
}

function textItem(e) {
  const rotation = ((e.rotation ?? 0) * Math.PI) / 180;
  if (e.type === 'MTEXT') {
    const at = (e.attachmentPoint ?? 1) - 1;
    const d = e.directionVector;
    return { lines: plainText(e.text).split('\n'), height: e.height, position: V(e.position), rotation: d && (d.x || d.y) ? Math.atan2(d.y, d.x) : rotation, align: ['left', 'center', 'right'][at % 3], baseline: ['top', 'middle', 'bottom'][Math.floor(at / 3)], normal: null };
  }
  const h = e.halign ?? 0;
  const v = e.valign ?? 0;
  const aligned = (h || v) && e.endPoint;
  return {
    lines: [plainText(e.text)], height: e.textHeight, position: V(aligned ? e.endPoint : e.startPoint), rotation,
    align: h === 1 || h === 4 ? 'center' : h === 2 ? 'right' : 'left',
    baseline: h === 4 || v === 2 ? 'middle' : v === 3 ? 'top' : v === 1 ? 'bottom' : 'first', normal: e.normal,
  };
}

export function buildDrawing(drawing, report) {
  const { blocks, layers } = drawing;
  const buckets = new Map();
  const texts = [];
  const reasons = [];
  const unsupported = [];
  let hidden = 0;
  let paper = 0;
  let numbers = 0;
  let truncated = false;
  let inserts = 0;
  // Which list entry the current top-level entity belongs to.
  let entry = 'Other';
  const numbering = new Map();
  const individual = drawing.entities.filter((e) => OWN_ENTRY.test(e.type)).length <= MAX_ENTRIES;
  const entryFor = (e) => {
    if (!OWN_ENTRY.test(e.type)) return KINDS[e.type] ?? 'Other';
    const base = e.type === 'INSERT' ? `Block "${e.name}"` : SINGULAR[e.type];
    if (!individual) return e.type === 'INSERT' ? base : `${base}s`;
    numbering.set(base, (numbering.get(base) ?? 0) + 1);
    return `${base} ${numbering.get(base)}`;
  };
  let bodies = 0;

  const add = (layer, kind, color, points, matrix) => {
    if (numbers > MAX_NUMBERS) { truncated = true; return; }
    const key = JSON.stringify([layer, entry, kind, color]);
    if (!buckets.has(key)) buckets.set(key, { layer, entry, kind, color, data: [] });
    const { data } = buckets.get(key);
    const m = matrix.elements;
    const push = (x, y, z) => data.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
    if (typeof points[0] === 'number') { for (let i = 0; i < points.length; i += 3) push(points[i], points[i + 1], points[i + 2]); numbers += points.length; }
    else { for (const p of points) push(p[0], p[1], p[2]); numbers += points.length * 3; }
  };
  const strip = (layer, color, points, matrix) => {
    const segments = [];
    for (let i = 1; i < points.length; i++) segments.push(points[i - 1], points[i]);
    add(layer, 'lines', color, segments, matrix);
  };

  function addText(e, matrix, color, layer) {
    const item = textItem(e);
    if (!item.lines.join('').trim()) return;
    if (!(item.height > 0)) { reasons.push(`${e.type} (no height)`); return; }
    if (texts.length >= MAX_TEXTS) { reasons.push(`${e.type} (more than ${MAX_TEXTS} text items)`); return; }
    const local = new THREE.Matrix4().makeRotationZ(item.rotation).setPosition(item.position);
    const base = matrix.clone();
    const plane = ocs(item.normal);
    if (plane) base.multiply(plane);
    texts.push({ ...item, color, layer, entry, matrix: base.multiply(local) });
  }

  function draw(e, matrix, context, depth) {
    const named = depth && e.layer === '0' ? context.layer : e.layer ?? '0';
    const layer = layers[named];
    if (e.inPaperSpace && !depth) { paper++; return; }
    if (e.visible === false) { hidden++; return; }
    // A frozen block reference takes everything inside it along.
    const own = context.frozen ?? named;
    const color = (e.byBlock ? context.color : e.color) ?? layer?.color ?? 0xffffff;
    const plane = ocs(e.normal);
    const world = plane ? matrix.clone().multiply(plane) : matrix;
    const finite = (points) => points.every((p) => p.every(Number.isFinite));
    const lines = (points) => (finite(points) ? strip(own, color, points, world) : reasons.push(`${e.type} (invalid coordinates)`));
    const z = e.center?.z ?? 0;
    switch (e.type) {
      case 'LINE': return lines(e.vertices.map((v) => [v.x, v.y, v.z ?? 0]));
      case 'LWPOLYLINE':
      case 'POLYLINE':
        if (e.is3dPolygonMesh) return unsupported.push('polygon mesh');
        if (e.isPolyfaceMesh) {
          // Face records hold 1-based point numbers; a negative number only hides an edge.
          const points = e.vertices.filter((v) => !v.faceA).map((v) => [v.x, v.y, v.z ?? 0]);
          const triangles = [];
          for (const f of e.vertices.filter((v) => v.faceA)) {
            const corners = [f.faceA, f.faceB, f.faceC, f.faceD].filter(Boolean).map((i) => points[Math.abs(i) - 1]).filter(Boolean);
            for (let k = 2; k < corners.length; k++) triangles.push(corners[0], corners[k - 1], corners[k]);
          }
          return triangles.length && finite(triangles) ? add(own, 'solid', color, triangles.flat(), matrix) : reasons.push('polyface mesh (unusable data)');
        }
        if (!(e.vertices?.length > 1)) return undefined;
        return lines(polylinePoints(e.vertices, e.shape, e.elevation ?? 0));
      case 'CIRCLE': return lines(arcPoints(e.center.x, e.center.y, z, e.radius, e.radius, 0, 0, TAU));
      case 'ARC': return lines(arcPoints(e.center.x, e.center.y, z, e.radius, e.radius, 0, e.startAngle, e.endAngle));
      case 'ELLIPSE': {
        // Centre and major axis are world coordinates; only the normal orients the ellipse.
        const major = V(e.majorAxisEndPoint);
        const normal = new THREE.Vector3(...(e.normal ?? [0, 0, 1])).normalize();
        const minor = normal.cross(major).multiplyScalar(e.axisRatio);
        const sweep = (e.endAngle ?? TAU) - (e.startAngle ?? 0) || TAU;
        const span = sweep > 0 ? sweep : sweep + TAU;
        const c = V(e.center);
        return strip(own, color, Array.from({ length: SEGMENTS + 1 }, (_, i) => { const t = (e.startAngle ?? 0) + (span * i) / SEGMENTS; return c.clone().addScaledVector(major, Math.cos(t)).addScaledVector(minor, Math.sin(t)).toArray(); }), matrix);
      }
      case 'SPLINE': {
        const points = splinePoints(e);
        return points && finite(points) ? strip(own, color, points, matrix) : reasons.push('SPLINE (unusable data)');
      }
      case 'POINT': return add(own, 'points', color, [[e.position.x, e.position.y, e.position.z ?? 0]], matrix);
      case '3DFACE':
      case 'SOLID': {
        const v = (e.vertices ?? e.points ?? []).map((p) => [p.x, p.y, p.z ?? 0]);
        if (v.length < 3 || !finite(v)) return reasons.push(`${e.type} (unusable corners)`);
        // SOLID stores its last two corners crosswise.
        if (e.type === 'SOLID' && v.length === 4) [v[2], v[3]] = [v[3], v[2]];
        return add(own, 'triangles', color, v.length === 4 ? [v[0], v[1], v[2], v[0], v[2], v[3]] : v.slice(0, 3), world);
      }
      case 'HATCH': {
        const loops = (e.loops ?? []).map(hatchOutline).filter((l) => l.length > 2 && finite(l));
        if (!loops.length) return reasons.push('HATCH (no usable boundary)');
        for (const l of loops) for (const p of l) p[2] = e.elevation ?? 0;
        if (!e.solid) {
          const pattern = patternLines(loops, e.lines ?? []);
          if (pattern.length) return add(own, 'lines', color, pattern, world);
          reasons.push('HATCH (pattern not drawn, boundary only)');
          return loops.forEach((l) => strip(own, color, [...l, l[0]], world));
        }
        const vectors = loops.map((l) => l.map((p) => new THREE.Vector2(p[0], p[1])));
        const areas = vectors.map((v) => Math.abs(THREE.ShapeUtils.area(v)));
        const outer = areas.indexOf(Math.max(...areas));
        const ordered = [vectors[outer], ...vectors.filter((_, i) => i !== outer)];
        const faces = THREE.ShapeUtils.triangulateShape(ordered[0], ordered.slice(1));
        const flat = ordered.flat();
        return add(own, 'fill', color, faces.flatMap((f) => f.map((i) => [flat[i].x, flat[i].y, e.elevation ?? 0])), world);
      }
      case 'TEXT':
      case 'ATTRIB':
      case 'MTEXT': return addText(e, matrix, color, own);
      case 'GROUP': return e.parts.forEach((part) => draw(part, matrix, context, depth));
      case 'VIEWPORT': return undefined;
      case 'MESH':
      case 'SURFACE':
      case '3DSOLID':
      case 'REGION':
      case 'BODY':
        if (!e.mesh) return unsupported.push(e.type);
        if (e.type !== 'MESH') bodies++;
        if (e.mesh.triangles.length) add(own, 'solid', color, e.mesh.triangles, matrix);
        if (e.mesh.edges.length) add(own, 'edges', color, e.mesh.edges, matrix);
        return undefined;
      case 'INSERT':
      case 'DIMENSION': {
        const name = e.type === 'INSERT' ? e.name : e.block;
        const block = blocks[name];
        if (!block?.entities?.length) return e.type === 'DIMENSION' ? unsupported.push('DIMENSION without a drawn block') : block ? undefined : unsupported.push(`INSERT of missing or external block "${name}"`);
        if (depth >= MAX_DEPTH) return reasons.push('blocks nested too deeply');
        const inner = { layer: named, color, frozen: context.frozen ?? (layer?.frozen ? named : undefined) };
        if (e.type === 'DIMENSION') return block.entities.forEach((child) => draw(child, matrix, inner, depth + 1));
        const base = V(block.position ?? { x: 0, y: 0 });
        const scale = new THREE.Vector3(e.xScale || 1, e.yScale || 1, e.zScale || 1);
        const rows = Math.max(1, e.rowCount || 1);
        const columns = Math.max(1, e.columnCount || 1);
        if (rows * columns > 10000) return reasons.push('INSERT array too large');
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < columns; c++) {
            if (++inserts > 200000) { truncated = true; return undefined; }
            const placed = world.clone()
              .multiply(new THREE.Matrix4().makeTranslation(V(e.position)))
              .multiply(new THREE.Matrix4().makeRotationZ(((e.rotation ?? 0) * Math.PI) / 180))
              .multiply(new THREE.Matrix4().makeTranslation(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0), 0))
              .multiply(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z))
              .multiply(new THREE.Matrix4().makeTranslation(-base.x, -base.y, -base.z));
            for (const child of block.entities) if (child.type !== 'ATTDEF') draw(child, placed, inner, depth + 1);
          }
        }
        for (const attribute of e.attributes ?? []) draw(attribute, matrix, inner, depth);
        return undefined;
      }
      case 'ATTDEF': return undefined;
      default: return unsupported.push(e.type);
    }
  }

  const identity = new THREE.Matrix4();
  for (const e of drawing.entities) {
    entry = entryFor(e);
    try { draw(e, identity, { layer: '0', color: undefined }, 0); } catch { reasons.push(`${e.type} (damaged)`); }
  }

  if (unsupported.length) report.issue(`Not displayed: ${listCounts(countBy(unsupported))}.`);
  if (reasons.length) report.issue(`Skipped or approximated: ${listCounts(countBy(reasons))}.`);
  if (paper) report.issue(`${paper} paper space (layout) entities are not shown; only model space is displayed.`);
  if (hidden) report.issue(`${hidden} entities marked invisible in the drawing are not shown.`);
  if (truncated) report.issue('The drawing is too large to show completely; part of it was left out.');
  if (!buckets.size && !texts.length) throw new UserError(`The drawing was read, but none of its content can be displayed.${unsupported.length ? ` It contains: ${listCounts(countBy(unsupported))}.` : ''}`);

  // Shift to the origin while still in double precision, so survey-sized coordinates do not jitter.
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const grow = (x, a) => { if (x < min[a]) min[a] = x; if (x > max[a]) max[a] = x; };
  for (const { data } of buckets.values()) for (let i = 0; i < data.length; i++) grow(data[i], i % 3);
  for (const t of texts) for (let a = 0; a < 3; a++) grow(t.matrix.elements[12 + a], a);
  const centre = min.map((v, a) => (v + max[a]) / 2);

  // layer name -> entry name -> { object, box }
  const group = new THREE.Group();
  const byLayer = new Map();
  const place = (layer, name) => {
    if (!byLayer.has(layer)) {
      const object = new THREE.Group();
      group.add(object);
      byLayer.set(layer, { object, entries: new Map() });
    }
    const { object, entries } = byLayer.get(layer);
    if (!entries.has(name)) {
      const child = new THREE.Group();
      object.add(child);
      entries.set(name, { object: child, box: new THREE.Box3() });
    }
    return entries.get(name);
  };
  let solidTriangles = 0;
  const corner = new THREE.Vector3();
  for (const { layer, entry: name, kind, color, data } of buckets.values()) {
    const target = place(layer, name);
    for (let i = 0; i < data.length; i += 3) target.box.expandByPoint(corner.set(data[i], data[i + 1], data[i + 2]));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(data, (v, i) => v - centre[i % 3]), 3));
    const shown = color;
    let object;
    if (kind === 'lines') object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: shown }));
    else if (kind === 'edges') {
      object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: shown }));
      object.material.userData.edge = true;
    } else if (kind === 'points') object = new THREE.Points(geometry, new THREE.PointsMaterial({ color: shown, size: 4, sizeAttenuation: false }));
    else if (kind === 'solid') {
      geometry.computeVertexNormals();
      solidTriangles += data.length / 9;
      object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: shown, metalness: 0.05, roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    } else object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: shown, side: THREE.DoubleSide, transparent: kind === 'fill', opacity: kind === 'fill' ? 0.75 : 1 }));
    if (kind !== 'edges' && neutral(color)) object.material.userData.ink = true;
    target.object.add(object);
  }
  for (const t of texts) {
    const target = place(t.layer, t.entry);
    target.box.expandByPoint(corner.setFromMatrixPosition(t.matrix));
    const mesh = textMesh(t);
    if (neutral(t.color)) mesh.material.userData.ink = true;
    mesh.userData.isText = true;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(t.matrix);
    mesh.matrix.elements[12] -= centre[0];
    mesh.matrix.elements[13] -= centre[1];
    mesh.matrix.elements[14] -= centre[2];
    target.object.add(mesh);
  }

  const size = (box) => {
    const s = box.getSize(corner);
    return [s.x, s.y, s.z].map((v) => Number(v.toPrecision(3)).toLocaleString()).join(' x ');
  };
  const natural = new Intl.Collator(undefined, { numeric: true });
  let off = 0;
  const tree = [...byLayer].sort(([a], [b]) => natural.compare(a, b)).map(([name, { object, entries }]) => {
    const setting = layers[name];
    if (setting?.visible === false || setting?.frozen) { object.visible = false; off++; }
    return {
      label: `Layer ${name}`, color: setting?.color, objects: [object], open: byLayer.size === 1 && entries.size <= 15,
      detail: setting?.frozen ? 'frozen' : setting?.visible === false ? 'off' : '',
      children: [...entries].sort(([a], [b]) => natural.compare(a, b)).map(([label, e]) => ({ label, detail: /^(3D solid|Body|Region|Surface|Mesh|Block)\b/.test(label) && individual ? size(e.box) : '', objects: [e.object] })),
    };
  });
  if (off) report.issue(`${off} layer(s) are off or frozen in the drawing and start hidden. Tick them under Objects to show them.`);
  if (solidTriangles) report.info('Triangles', Math.round(solidTriangles).toLocaleString());
  if (bodies && drawing.solids) report.info('3D solids and surfaces', `${bodies} placed, ${drawing.solids.total} distinct (${drawing.solids.faces} faces)`);
  if (texts.length) report.info('Text items', texts.length.toLocaleString());
  const units = UNITS[drawing.units] ?? '';
  const flat = !(max[2] - min[2] > 1e-9);
  group.userData.ownEdges = true;
  return { object: group, tree, up: 'z', units, view: flat ? 'top' : 'iso', measureNote: bodies ? 'Distances on 3D solids are approximate: this viewer rebuilds their shapes.' : '', unitsNote: units ? 'Units taken from the drawing\'s $INSUNITS setting.' : 'The drawing does not state units ($INSUNITS). Values are in drawing units.' };
}
