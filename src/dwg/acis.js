// Turns the binary ACIS data (SAB) inside a DWG 3DSOLID into triangles and edge lines.
// This is an approximation for viewing: planes, cylinders, cones, spheres, tori and the
// cached B-spline form of other surfaces.
import { ShapeUtils, Vector2 } from 'three';
import { curvePoint, surfacePoint } from '../nurbs.js';

const TAU = Math.PI * 2;
const STEP = TAU / 72;
const OPEN = Symbol('{');
const CLOSE = Symbol('}');

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a) => Math.hypot(...a);
const unit = (a) => mul(a, 1 / (length(a) || 1));
const wrap = (d) => d - TAU * Math.round(d / TAU);

// Newer files label the same layout "ASM".
export const isSab = (bytes) => /^(ACIS|ASM) BinaryFile/.test(new TextDecoder('latin1').decode(bytes.subarray(0, 15)));
export const isSat = (text) => /^\s*\d{3,5} \d+ \d+ \d+/.test(text);

// Values: pointers are {ref}, booleans true/false, positions arrays, enums {enumeration}.
function readRecords(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin = new TextDecoder('latin1');
  let p = 15 + 16;
  const need = (n) => { if (p + n > bytes.length) throw new Error('solid data ends early'); };
  const text = (n) => { need(n); const s = latin.decode(bytes.subarray(p, p + n)); p += n; return s; };
  const int = () => { need(4); const v = view.getInt32(p, true); p += 4; return v; };
  const real = () => { need(8); const v = view.getFloat64(p, true); p += 8; return v; };
  const records = [];
  let name = [];
  let fields = [];
  let naming = true;
  while (p < bytes.length) {
    const tag = bytes[p++];
    let value;
    if (tag === 13 || tag === 14) {
      const s = text(bytes[p++]);
      if (naming) {
        name.push(s);
        if (tag === 13) naming = false;
        if (name.length === 1 && s === 'End') break;
        continue;
      }
      value = s;
    } else if (tag === 17) {
      records.push({ name: name.join('-'), fields });
      name = []; fields = []; naming = true;
      continue;
    } else {
      if (tag === 4) value = int();
      else if (tag === 12) value = { ref: int() };
      else if (tag === 21) value = { enumeration: int() };
      else if (tag === 6) value = real();
      else if (tag === 2) value = bytes[p++];
      else if (tag === 3) { value = view.getInt16(p, true); p += 2; }
      else if (tag === 5) { value = view.getFloat32(p, true); p += 4; }
      else if (tag === 7) value = text(bytes[p++]);
      else if (tag === 8) { const n = view.getUint16(p, true); p += 2; value = text(n); }
      else if (tag === 9 || tag === 18) value = text(int());
      else if (tag === 10) value = true;
      else if (tag === 11) value = false;
      else if (tag === 15) value = OPEN;
      else if (tag === 16) value = CLOSE;
      else if (tag === 19 || tag === 20) value = [real(), real(), real()];
      else if (tag === 22) value = [real(), real()];
      else if (tag === 23) { value = Number(view.getBigInt64(p, true)); p += 8; }
      else throw new Error(`unknown ACIS tag ${tag}`);
      naming = false;
    }
    fields.push(value);
  }
  return records;
}

const VECTORS = { 'straight-curve': 'vv', 'ellipse-curve': 'vvv', 'plane-surface': 'vvv', 'cone-surface': 'vvv', 'torus-surface': 'vvnnv', 'sphere-surface': 'vnvv', point: 'v', transform: 'vvvv' };
const WORDS = { forward: false, reversed: true, '{': OPEN, '}': CLOSE };
const CLOSURES = ['open', 'closed', 'periodic', 'none', 'low', 'high', 'both'];

// The text form (SAT), used by DWGs up to R2000 and by DXF. It is brought into the same
// field layout as the binary form.
function readTextRecords(text) {
  const lines = text.split('\n');
  const version = parseInt(lines[0], 10);
  // From version 2.0 two more header lines follow: product strings and tolerances.
  const body = lines.slice(version >= 200 ? 3 : 1).join('\n');
  const records = [];
  for (const chunk of body.split('#')) {
    const tokens = chunk.replace(/^\s*-\d+\s/, '').trim().split(/\s+/);
    const name = tokens.shift();
    if (!name || /^End-of/.test(name)) continue;
    let fields = tokens.map((t) => {
      if (t[0] === '$') return { ref: Number(t.slice(1)) };
      if (t in WORDS) return WORDS[t];
      if (CLOSURES.includes(t)) return { enumeration: CLOSURES.indexOf(t) };
      const n = Number(t);
      return Number.isNaN(n) ? t : n;
    });
    const layout = VECTORS[name];
    if (layout) {
      // Skip the attribute pointer (and, in newer files, two id fields) to reach the numbers.
      let i = fields.findIndex((v) => typeof v === 'number');
      if (version >= 700) i = 3;
      const grouped = fields.slice(0, i);
      for (const kind of layout) {
        if (kind === 'v') { grouped.push(fields.slice(i, i + 3)); i += 3; } else grouped.push(fields[i++]);
      }
      fields = [...grouped, ...fields.slice(i)];
    }
    if (version < 700) fields.splice(1, 0, null, null);
    if (name === 'vertex' && fields.length === 5) fields.splice(4, 0, null);
    // Before version 5 edges carry no parameter range.
    if (name === 'edge' && fields[4]?.ref !== undefined) { fields.splice(4, 0, null); fields.splice(6, 0, null); }
    if (name === 'edge' && typeof fields[9] === 'number') fields[9] = fields[9] === 1;
    if (name === 'coedge' && typeof fields[7] === 'number') fields[7] = fields[7] === 1;
    records.push({ name, fields });
  }
  return records;
}

// Every { } block is numbered in order of opening; "ref n" points back at block n.
function subtypeTable(records) {
  const table = [];
  for (const { fields } of records) {
    for (let i = 0; i < fields.length; i++) {
      if (fields[i] !== OPEN || fields[i + 1] === 'ref') continue;
      let depth = 0;
      let j = i;
      for (; j < fields.length; j++) {
        if (fields[j] === OPEN) depth++;
        else if (fields[j] === CLOSE && --depth === 0) break;
      }
      table.push(fields.slice(i, j + 1));
    }
  }
  return table;
}

function subtypeOf(fields, table) {
  const start = fields.indexOf(OPEN);
  if (start < 0) return null;
  if (fields[start + 1] === 'ref') return table[fields[start + 2]] ?? null;
  return fields.slice(start);
}

function readKnots(f, i, count) {
  const knots = [];
  let sum = 0;
  for (let k = 0; k < count; k++, i += 2) {
    const [value, multiplicity] = [f[i], f[i + 1]];
    if (typeof value !== 'number' || !(multiplicity > 0 && multiplicity < 100)) throw new Error('bad knot data');
    for (let m = 0; m < multiplicity; m++) knots.push(value);
    sum += multiplicity;
  }
  // ACIS leaves one repeat off each end.
  knots.unshift(knots[0]);
  knots.push(knots[knots.length - 1]);
  return { knots, sum, next: i };
}

function readPoint(f, i, rational) {
  const p = [f[i], f[i + 1], f[i + 2], rational ? f[i + 3] : 1];
  if (!p.every(Number.isFinite)) throw new Error('bad control point');
  return p;
}

function splineCurve(block) {
  for (let i = 0; i < block.length; i++) {
    if ((block[i] !== 'nubs' && block[i] !== 'nurbs') || block[i + 2]?.enumeration === undefined) continue;
    const rational = block[i] === 'nurbs';
    const degree = block[i + 1];
    const { knots, sum, next } = readKnots(block, i + 4, block[i + 3]);
    const count = sum - degree + 1;
    const size = rational ? 4 : 3;
    const control = Array.from({ length: count }, (_, n) => readPoint(block, next + n * size, rational));
    return { degree, knots, control };
  }
  return null;
}

function splineSurface(block) {
  let depth = 0;
  for (let i = 0; i < block.length; i++) {
    if (block[i] === OPEN) depth++;
    if (block[i] === CLOSE) depth--;
    if (depth !== 1 || (block[i] !== 'nubs' && block[i] !== 'nurbs') || typeof block[i + 1] !== 'number' || typeof block[i + 2] !== 'number') continue;
    const rational = block[i] === 'nurbs';
    const [du, dv] = [block[i + 1], block[i + 2]];
    const u = readKnots(block, i + 9, block[i + 7]);
    const v = readKnots(block, u.next, block[i + 8]);
    const nu = u.sum - du + 1;
    const nv = v.sum - dv + 1;
    const size = rational ? 4 : 3;
    const control = Array.from({ length: nu }, (_, a) => Array.from({ length: nv }, (_, b) => readPoint(block, v.next + (b * nu + a) * size, rational)));
    return { du, dv, ku: u.knots, kv: v.knots, control };
  }
  return null;
}

export const tessellateSab = (bytes) => tessellate(readRecords(bytes));
export const tessellateSat = (text) => tessellate(readTextRecords(text));

function tessellate(records) {
  const table = subtypeTable(records);
  const at = (value) => (value && value.ref >= 0 ? records[value.ref] : null);
  const triangles = [];
  const edges = [];
  const failed = new Map();
  const edgeCache = new Map();
  let faceCount = 0;
  let approximate = 0;

  // curve(t) for a curve record, with the curve's own parameterisation.
  function curveFunction(record) {
    const f = record.fields;
    if (record.name === 'straight-curve') return { at: (t) => add(f[3], mul(f[4], t)), segments: () => 1, range: (start, end, sign) => [start, end].map((p) => (dot(sub(p, f[3]), f[4]) / (dot(f[4], f[4]) || 1)) * sign) };
    if (record.name === 'ellipse-curve') {
      const [centre, normal, major, ratio] = [f[3], f[4], f[5], f[6]];
      const minor = mul(cross(unit(normal), major), ratio);
      return {
        at: (t) => add(centre, add(mul(major, Math.cos(t)), mul(minor, Math.sin(t)))),
        segments: (span) => Math.max(2, Math.ceil(span / STEP)),
        // Parameter range for an edge that does not store one.
        range: (start, end, sign) => {
          const angle = (p) => Math.atan2(dot(sub(p, centre), minor) / (dot(minor, minor) || 1), dot(sub(p, centre), major) / (dot(major, major) || 1));
          const from = angle(start);
          let sweep = (angle(end) - from) * sign;
          while (sweep <= 1e-6) sweep += TAU;
          return [from * sign, from * sign + sweep];
        },
      };
    }
    if (record.name === 'intcurve-curve') {
      const block = subtypeOf(f, table);
      const spline = block && splineCurve(block);
      if (!spline) return null;
      const reversed = f[3] === true;
      const [lo, hi] = [spline.knots[spline.degree], spline.knots[spline.control.length]];
      return { at: (t) => curvePoint(spline.degree, spline.knots, spline.control, reversed ? -t : t), segments: () => Math.min(96, Math.max(16, spline.control.length * 3)), range: (s, e, sign) => (sign * (reversed ? -1 : 1) > 0 ? [lo, hi] : [-hi, -lo]) };
    }
    return null;
  }

  const vertexPoint = (vertex) => at(at(vertex)?.fields[5])?.fields[3];

  function edgePoints(index) {
    if (edgeCache.has(index)) return edgeCache.get(index);
    const f = records[index].fields;
    const start = vertexPoint(f[3]);
    const end = vertexPoint(f[5]);
    const record = at(f[8]);
    let points = null;
    if (record) {
      const curve = curveFunction(record);
      if (curve) {
        const sign = f[9] === true ? -1 : 1;
        const [t0, t1] = typeof f[4] === 'number' ? [f[4], f[6]] : curve.range(start, end, sign);
        const n = curve.segments(Math.abs(t1 - t0));
        points = Array.from({ length: n + 1 }, (_, i) => curve.at(sign * (t0 + ((t1 - t0) * i) / n)));
        const tolerance = 0.01 + 0.002 * length(sub(points[0], points[Math.floor(n / 2)]));
        if (start && end && (length(sub(points[0], start)) > tolerance || length(sub(points[n], end)) > tolerance)) {
          approximate++;
          points = [start, ...points.slice(1, -1), end];
        }
      } else if (start && end) {
        approximate++;
        points = [start, end];
      }
      if (points) for (let i = 1; i < points.length; i++) edges.push(...points[i - 1], ...points[i]);
    } else points = start ? [start] : [];
    edgeCache.set(index, points ?? []);
    return points ?? [];
  }

  function loopPoints(loop) {
    const out = [];
    const first = loop.fields[4];
    let current = first;
    for (let guard = 0; current?.ref >= 0 && guard < 100000; guard++) {
      const coedge = records[current.ref];
      const edge = coedge.fields[6];
      if (edge?.ref >= 0) {
        const points = edgePoints(edge.ref);
        for (const p of coedge.fields[7] === true ? [...points].reverse() : points) {
          if (!out.length || length(sub(out[out.length - 1], p)) > 1e-7) out.push(p);
        }
      }
      current = coedge.fields[3];
      if (current?.ref === first.ref) break;
    }
    if (out.length > 1 && length(sub(out[0], out[out.length - 1])) < 1e-6) out.pop();
    return out;
  }

  const triangle = (a, b, c) => triangles.push(...a, ...b, ...c);
  function grid(n, m, point) {
    let previous = null;
    for (let i = 0; i <= n; i++) {
      const row = Array.from({ length: m + 1 }, (_, j) => point(i / n, j / m));
      if (previous) for (let j = 0; j < m; j++) { triangle(previous[j], row[j], row[j + 1]); triangle(previous[j], row[j + 1], previous[j + 1]); }
      previous = row;
    }
  }

  // Triangulates loops given in 2D; the loop enclosing the most area is the outline.
  function fill(loops2d) {
    const usable = loops2d.filter((l) => l.length >= 3);
    if (!usable.length) return null;
    const areas = usable.map((l) => Math.abs(ShapeUtils.area(l.map((q) => new Vector2(q.x, q.y)))));
    const outer = areas.indexOf(Math.max(...areas));
    const ordered = [usable[outer], ...usable.filter((_, i) => i !== outer)];
    const vectors = ordered.map((l) => l.map((q) => new Vector2(q.x, q.y)));
    const faces = ShapeUtils.triangulateShape(vectors[0], vectors.slice(1));
    // triangulateShape drops a repeated closing point from the arrays it is given.
    const flat = vectors.flatMap((v, i) => ordered[i].slice(0, v.length));
    return faces.length ? faces.map((t) => t.map((i) => flat[i])) : null;
  }

  function planeFace(surface, loops) {
    const normal = unit(surface.fields[4]);
    const e1 = unit(cross(Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], normal));
    const e2 = cross(normal, e1);
    const origin = surface.fields[3];
    const result = fill(loops.map((l) => l.map((p) => ({ x: dot(sub(p, origin), e1), y: dot(sub(p, origin), e2), p }))));
    if (!result) return false;
    for (const [a, b, c] of result) triangle(a.p, b.p, c.p);
    return true;
  }

  function parametric(surface) {
    const f = surface.fields;
    if (surface.name === 'cone-surface') {
      const [centre, axisRaw, major, ratio] = [f[3], f[4], f[5], f[6]];
      const [sine, cosine] = [f[9], f[10]];
      const axis = unit(axisRaw);
      const radius = length(major);
      const e1 = unit(major);
      const e2 = cross(axis, e1);
      const slope = cosine ? sine / cosine : 0;
      return {
        periodicV: false,
        point: (u, v) => { const r = radius + v * slope; return add(add(centre, mul(axis, v)), add(mul(e1, Math.cos(u) * r), mul(e2, Math.sin(u) * r * ratio))); },
        inverse: (p) => { const d = sub(p, centre); const x = dot(d, e1); const y = dot(d, e2) / (ratio || 1); return [Math.hypot(x, y) < 1e-6 ? NaN : Math.atan2(y, x), dot(d, axis)]; },
        scale: [radius || 1, 1],
        apex: slope ? -radius / slope : null,
        maxDv: Infinity,
      };
    }
    if (surface.name === 'torus-surface') {
      const [centre, axisRaw, major, minorRaw, start] = [f[3], f[4], f[5], f[6], f[7]];
      const minor = Math.abs(minorRaw);
      const axis = unit(axisRaw);
      const e1 = unit(start);
      const e2 = cross(axis, e1);
      return {
        periodicV: true,
        point: (u, v) => { const r = major + minor * Math.cos(v); return add(add(centre, mul(axis, minor * Math.sin(v))), add(mul(e1, Math.cos(u) * r), mul(e2, Math.sin(u) * r))); },
        inverse: (p) => {
          const d = sub(p, centre); const x = dot(d, e1); const y = dot(d, e2); const h = dot(d, axis);
          let u = Math.atan2(y, x); let rho = Math.hypot(x, y);
          // Spindle tori (negative major radius) reach points on the far side of the axis.
          const near = Math.abs(Math.hypot(rho - major, h) - minor);
          if (Math.abs(Math.hypot(-rho - major, h) - minor) < near) { rho = -rho; u += Math.PI; }
          return [u, Math.atan2(h, rho - major)];
        },
        scale: [Math.abs(major) + minor, minor],
        apex: null,
        maxDv: STEP * 2,
      };
    }
    if (surface.name === 'sphere-surface') {
      const [centre, radiusRaw, start, poleRaw] = [f[3], f[4], f[5], f[6]];
      const radius = Math.abs(radiusRaw);
      const axis = unit(poleRaw);
      const e1 = unit(start);
      const e2 = cross(axis, e1);
      return {
        periodicV: false,
        point: (u, v) => add(centre, add(mul(axis, radius * Math.sin(v)), add(mul(e1, radius * Math.cos(v) * Math.cos(u)), mul(e2, radius * Math.cos(v) * Math.sin(u))))),
        inverse: (p) => { const d = sub(p, centre); const x = dot(d, e1); const y = dot(d, e2); return [Math.hypot(x, y) < 1e-6 ? NaN : Math.atan2(y, x), Math.asin(Math.max(-1, Math.min(1, dot(d, axis) / radius)))]; },
        scale: [radius, radius],
        apex: null,
        sphere: true,
        maxDv: STEP * 2,
      };
    }
    return null;
  }

  // Boundary in (u, v), made continuous. winding counts full turns in each periodic direction.
  function unwrap(surface, points) {
    const uv = points.map((p) => surface.inverse(p));
    const known = uv.find((q) => !Number.isNaN(q[0]))?.[0] ?? 0;
    let last = known;
    for (const q of uv) { if (Number.isNaN(q[0])) q[0] = last; last = q[0]; }
    for (let i = 1; i < uv.length; i++) {
      uv[i][0] = uv[i - 1][0] + wrap(uv[i][0] - uv[i - 1][0]);
      if (surface.periodicV) uv[i][1] = uv[i - 1][1] + wrap(uv[i][1] - uv[i - 1][1]);
    }
    const turns = (axis) => { const end = uv[uv.length - 1][axis]; return Math.round((end + wrap(uv[0][axis] - end) - uv[0][axis]) / TAU); };
    return { uv, winding: [turns(0), surface.periodicV ? turns(1) : 0] };
  }

  // The other coordinate of a loop that goes all the way round, as a function of the angle.
  function profile(uv, around) {
    const samples = uv.map((q) => [((q[around] % TAU) + TAU) % TAU, q[1 - around]]).sort((a, b) => a[0] - b[0]);
    return (angle) => {
      let i = samples.findIndex((s) => s[0] >= angle);
      if (i < 0) i = samples.length;
      const a = i === 0 ? [samples[samples.length - 1][0] - TAU, samples[samples.length - 1][1]] : samples[i - 1];
      const b = i === samples.length ? [samples[0][0] + TAU, samples[0][1]] : samples[i];
      const k = b[0] - a[0] > 1e-12 ? (angle - a[0]) / (b[0] - a[0]) : 0;
      return a[1] + (b[1] - a[1]) * k;
    };
  }

  function curvedFace(surface, loops) {
    if (!loops.length) {
      if (!surface.periodicV && !surface.sphere) return false;
      grid(72, 36, (a, b) => surface.point(a * TAU, surface.sphere ? (b - 0.5) * Math.PI : b * TAU));
      return true;
    }
    const mapped = loops.filter((l) => l.length >= 2).map((l) => unwrap(surface, l));
    for (const around of [0, 1]) {
      const full = mapped.filter((m) => m.winding[around] !== 0);
      if (!full.length) continue;
      const first = profile(full[0].uv, around);
      let second;
      if (full.length > 1) second = profile(full[1].uv, around);
      else if (surface.apex !== null) second = () => surface.apex;
      else if (surface.sphere) { const mean = full[0].uv.reduce((s, q) => s + q[1], 0) / full[0].uv.length; second = () => (mean >= 0 ? 1 : -1) * Math.PI / 2; }
      else return false;
      const other = 1 - around;
      const periodicOther = other === 0 || surface.periodicV;
      const sweep = (angle) => { const a = first(angle); let d = second(angle) - a; if (periodicOther) d = wrap(d); return [a, d]; };
      const widest = Math.max(...Array.from({ length: 12 }, (_, i) => Math.abs(sweep((i / 12) * TAU)[1])));
      const maxStep = other === 0 ? STEP : surface.maxDv;
      const m = Math.max(1, Math.min(48, Math.ceil(widest / maxStep)));
      grid(72, m, (s, t) => { const angle = s * TAU; const [a, d] = sweep(angle % TAU); return around === 0 ? surface.point(angle, a + d * t) : surface.point(a + d * t, angle); });
      return true;
    }
    // Ordinary patch: triangulate in (u, v), then split until it follows the surface.
    const reference = mapped[0]?.uv;
    if (!reference) return false;
    const mean = (uv, axis) => uv.reduce((s, q) => s + q[axis], 0) / uv.length;
    const [sx, sy] = surface.scale;
    const loops2d = mapped.map(({ uv }) => {
      const du = TAU * Math.round((mean(reference, 0) - mean(uv, 0)) / TAU);
      const dv = surface.periodicV ? TAU * Math.round((mean(reference, 1) - mean(uv, 1)) / TAU) : 0;
      return uv.map((q) => ({ x: (q[0] + du) * sx, y: (q[1] + dv) * sy, u: q[0] + du, v: q[1] + dv }));
    });
    const result = fill(loops2d);
    if (!result) return false;
    const middle = (a, b) => ({ u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 });
    const long = (a, b) => Math.abs(a.u - b.u) > STEP * 1.5 || Math.abs(a.v - b.v) > surface.maxDv;
    const split = (a, b, c, depth) => {
      const [ab, bc, ca] = [long(a, b), long(b, c), long(c, a)];
      if (depth > 6 || !(ab || bc || ca)) { triangle(surface.point(a.u, a.v), surface.point(b.u, b.v), surface.point(c.u, c.v)); return; }
      // Bisect the longest offending edge.
      const size = (p, q) => Math.hypot((p.u - q.u) / (STEP * 1.5), (p.v - q.v) / (surface.maxDv === Infinity ? 1e9 : surface.maxDv));
      const options = [[a, b, c], [b, c, a], [c, a, b]].filter(([p, q]) => long(p, q)).sort((x, y) => size(y[0], y[1]) - size(x[0], x[1]));
      const [p, q, r] = options[0];
      const mid = middle(p, q);
      split(p, mid, r, depth + 1);
      split(mid, q, r, depth + 1);
    };
    for (const [a, b, c] of result) split(a, b, c, 0);
    return true;
  }

  function splineFace(surface) {
    const block = subtypeOf(surface.fields, table);
    const s = block && splineSurface(block);
    if (!s) return false;
    const range = (knots, degree, count) => [knots[degree], knots[count]];
    const [u0, u1] = range(s.ku, s.du, s.control.length);
    const [v0, v1] = range(s.kv, s.dv, s.control[0].length);
    const n = Math.min(64, Math.max(8, s.control.length * 2));
    const m = Math.min(48, Math.max(8, s.control[0].length * 2));
    grid(n, m, (a, b) => surfacePoint(s.du, s.dv, s.ku, s.kv, s.control, u0 + (u1 - u0) * a, v0 + (v1 - v0) * b));
    approximate++;
    return true;
  }

  const faces = records.map((r, i) => [r, i]).filter(([r]) => r.name === 'face');
  for (const [face] of faces) {
    faceCount++;
    const surface = at(face.fields[7]);
    const kind = surface?.name.replace('-surface', '') ?? 'missing';
    try {
      const loops = [];
      let loop = at(face.fields[4]);
      for (let guard = 0; loop && guard < 10000; guard++) {
        loops.push(loopPoints(loop));
        loop = at(loop.fields[3]);
      }
      let ok = false;
      if (kind === 'plane') ok = planeFace(surface, loops);
      else if (kind === 'spline') ok = splineFace(surface);
      else if (surface) { const p = parametric(surface); ok = p ? curvedFace(p, loops) : false; }
      if (!ok) failed.set(kind, (failed.get(kind) ?? 0) + 1);
    } catch {
      failed.set(kind, (failed.get(kind) ?? 0) + 1);
    }
  }
  // Edges that belong to no drawn face (wire bodies).
  records.forEach((r, i) => { if (r.name === 'edge') { try { edgePoints(i); } catch { /* counted by its face */ } } });

  // A body may carry a placement transform: three basis rows, a translation and a scale.
  const body = records.find((r) => r.name === 'body');
  const transform = body && at(body.fields[5]);
  if (transform) {
    const rows = transform.fields.filter(Array.isArray);
    const scale = transform.fields.find((v) => typeof v === 'number' && v > 0) ?? 1;
    if (rows.length >= 4) {
      const [a, b, c, t] = rows.slice(-4);
      for (const list of [triangles, edges]) {
        for (let i = 0; i < list.length; i += 3) {
          const [x, y, z] = [list[i], list[i + 1], list[i + 2]];
          for (let k = 0; k < 3; k++) list[i + k] = (x * a[k] + y * b[k] + z * c[k]) * scale + t[k];
        }
      }
    }
  }
  return { triangles, edges, faceCount, failed: [...failed], approximate };
}
