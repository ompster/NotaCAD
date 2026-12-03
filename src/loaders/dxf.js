// ASCII DXF: parsed with dxf-parser, then drawn by drawing.js.
import DxfParser from 'dxf-parser';
import { buildDrawing } from './drawing.js';
import { aciColor } from '../aci.js';
import { isSat, tessellateSat } from '../dwg/acis.js';
import { UserError, asText, countBy, listCounts } from '../util.js';

// dxf-parser has no HATCH support, so one is registered with it.
class HatchHandler {
  ForEntityName = 'HATCH';

  parseEntity(scanner, first) {
    const entity = { type: first.value, layer: '0', loops: [], lines: [], elevation: 0 };
    const groups = [];
    let current = scanner.next();
    while (!scanner.isEOF()) {
      if (current.code === 0) break;
      groups.push(current);
      current = scanner.next();
    }
    let i = 0;
    const take = (code) => (groups[i]?.code === code ? Number(groups[i++].value) : undefined);
    const point = (cx = 10) => ({ x: take(cx) ?? 0, y: take(cx + 10) ?? 0 });
    const normal = [0, 0, 1];
    let line = null;
    while (i < groups.length) {
      const { code, value } = groups[i];
      if (code === 92) {
        const flags = Number(groups[i++].value);
        const loop = [];
        if (flags & 2) {
          const bulges = take(72);
          const closed = take(73);
          const count = take(93) ?? 0;
          const vertices = [];
          for (let n = 0; n < count && i < groups.length; n++) { const p = point(); if (bulges) p.bulge = take(42) ?? 0; vertices.push(p); }
          loop.push({ vertices, closed: closed !== 0 });
        } else {
          const count = take(93) ?? 0;
          for (let n = 0; n < count && i < groups.length; n++) {
            const type = take(72);
            if (type === 1) loop.push({ vertices: [point(10), point(11)] });
            else if (type === 2) { const center = point(); const r = take(40); const start = (take(50) * Math.PI) / 180; const end = (take(51) * Math.PI) / 180; loop.push({ arc: { center, rx: r, ry: r, rotation: 0, start, end, ccw: take(73) !== 0 } }); }
            else if (type === 3) { const center = point(); const axis = point(11); const ratio = take(40); const start = (take(50) * Math.PI) / 180; const end = (take(51) * Math.PI) / 180; const r = Math.hypot(axis.x, axis.y); loop.push({ arc: { center, rx: r, ry: r * ratio, rotation: Math.atan2(axis.y, axis.x), start, end, ccw: take(73) !== 0 } }); }
            else {
              const degree = take(94); take(73); take(74);
              const knotCount = take(95) ?? 0; const controlCount = take(96) ?? 0;
              const knots = [];
              for (let k = 0; k < knotCount; k++) knots.push(take(40));
              const control = [];
              for (let k = 0; k < controlCount && i < groups.length; k++) { control.push(point()); take(42); }
              const fitCount = take(97) ?? 0;
              const fit = [];
              for (let k = 0; k < fitCount && i < groups.length; k++) fit.push(point(11));
              if (groups[i]?.code === 12) { point(12); point(13); }
              loop.push({ spline: { degree, knots, control, fit } });
            }
          }
        }
        entity.loops.push(loop);
        continue;
      }
      i++;
      if (code === 8) entity.layer = value;
      else if (code === 62) { entity.colorIndex = Number(value); entity.color = aciColor(Number(value)); }
      else if (code === 67) entity.inPaperSpace = Number(value) === 1;
      else if (code === 60) entity.visible = Number(value) !== 1;
      else if (code === 70) entity.solid = Number(value) === 1;
      else if (code === 30 && !entity.loops.length) entity.elevation = Number(value);
      else if (code === 210) normal[0] = Number(value);
      else if (code === 220) normal[1] = Number(value);
      else if (code === 230) normal[2] = Number(value);
      else if (code === 53) { line = { angle: (Number(value) * Math.PI) / 180, base: { x: 0, y: 0 }, offset: { x: 0, y: 0 } }; entity.lines.push(line); }
      else if (line && code === 43) line.base.x = Number(value);
      else if (line && code === 44) line.base.y = Number(value);
      else if (line && code === 45) line.offset.x = Number(value);
      else if (line && code === 46) line.offset.y = Number(value);
    }
    entity.normal = normal;
    return entity;
  }
}

// ACIS data in DXF: text lines in groups 1 and 3, lightly obfuscated.
const solidHandler = (type) => class {
  ForEntityName = type;

  parseEntity(scanner, first) {
    const entity = { type: first.value, layer: '0' };
    const lines = [];
    let current = scanner.next();
    while (!scanner.isEOF() && current.code !== 0) {
      const { code, value } = current;
      if (code === 8) entity.layer = value;
      else if (code === 62) { entity.colorIndex = Number(value); entity.color = aciColor(Number(value)); }
      else if (code === 67) entity.inPaperSpace = Number(value) === 1;
      else if (code === 1 || code === 3) {
        const decoded = String(value).replace(/\^ /g, '^').replace(/[^ ]/g, (c) => String.fromCharCode(159 - c.charCodeAt(0)));
        if (code === 3 && lines.length) lines[lines.length - 1] += decoded;
        else lines.push(decoded);
      }
      current = scanner.next();
    }
    const text = lines.join('\n');
    if (isSat(text)) {
      try { entity.mesh = tessellateSat(text); } catch { entity.damaged = true; }
    }
    return entity;
  }
};

class AttributeHandler {
  ForEntityName = 'ATTRIB';

  parseEntity(scanner, first) {
    const entity = { type: first.value, layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 0, y: 0, z: 0 }, rotation: 0, text: '' };
    const set = { 10: ['startPoint', 'x'], 20: ['startPoint', 'y'], 30: ['startPoint', 'z'], 11: ['endPoint', 'x'], 21: ['endPoint', 'y'], 31: ['endPoint', 'z'] };
    let current = scanner.next();
    while (!scanner.isEOF() && current.code !== 0) {
      const { code, value } = current;
      if (set[code]) entity[set[code][0]][set[code][1]] = Number(value);
      else if (code === 1) entity.text = String(value);
      else if (code === 8) entity.layer = value;
      else if (code === 40) entity.textHeight = Number(value);
      else if (code === 50) entity.rotation = Number(value);
      else if (code === 62) { entity.colorIndex = Number(value); entity.color = aciColor(Number(value)); }
      else if (code === 67) entity.inPaperSpace = Number(value) === 1;
      else if (code === 70 && Number(value) & 1) entity.visible = false;
      else if (code === 72) entity.halign = Number(value);
      else if (code === 74) entity.valign = Number(value);
      current = scanner.next();
    }
    return entity;
  }
}

// Count entity records straight from the file, so anything the parser drops is still reported.
function rawEntityTypes(text) {
  const lines = text.split(/\r?\n/);
  const types = [];
  let inEntities = false;
  let current = null;
  let paper = false;
  let inPolyline = false;
  const flush = () => { if (current) types.push({ type: current, paper }); current = null; paper = false; };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (code === 2 && value === 'ENTITIES' && lines[i - 1]?.trim() === 'SECTION') { inEntities = true; continue; }
    if (!inEntities) continue;
    if (code === 0) {
      flush();
      if (value === 'ENDSEC') break;
      if (value === 'SEQEND') inPolyline = false;
      else if (!(inPolyline && value === 'VERTEX')) current = value;
      if (value === 'POLYLINE') inPolyline = true;
    } else if (code === 67 && value === '1') paper = true;
  }
  return types;
}

function normalise(e) {
  const d = e.extrusionDirection;
  if (d) e.normal = [d.x ?? 0, d.y ?? 0, d.z ?? 1];
  else if (e.extrusionDirectionZ !== undefined) e.normal = [e.extrusionDirectionX ?? 0, e.extrusionDirectionY ?? 0, e.extrusionDirectionZ];
  e.byBlock = e.colorIndex === 0;
  if (e.byBlock) delete e.color;
  return e;
}

export function loadDxf(file, report) {
  if (asText(file.bytes.subarray(0, 22)).startsWith('AutoCAD Binary DXF')) throw new UserError('Binary DXF is not supported. Save the drawing as an ASCII DXF.');
  const text = asText(file.bytes);
  if (!/^\s*0\s*\r?\n\s*SECTION|\n\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 20000))) throw new UserError('This is not a readable DXF file: no sections were found.');
  if (!/\n\s*0\s*\r?\nEOF\s*$/.test(text.slice(-200))) report.issue('The DXF has no end-of-file marker. It looks truncated.');
  let dxf;
  try {
    const parser = new DxfParser();
    for (const handler of [HatchHandler, AttributeHandler, ...['3DSOLID', 'REGION', 'BODY'].map(solidHandler)]) parser.registerEntityHandler(handler);
    dxf = parser.parseSync(text);
  } catch (err) { throw new UserError(`The DXF could not be parsed: ${err.message}`); }

  const entities = (dxf.entities ?? []).map(normalise);
  const blocks = {};
  for (const [name, b] of Object.entries(dxf.blocks ?? {})) blocks[name] = { position: b.position, entities: (b.entities ?? []).map(normalise) };

  const raw = rawEntityTypes(text);
  const missing = countBy(raw.filter((r) => !r.paper).map((r) => r.type));
  for (const e of entities) if (missing.has(e.type)) missing.set(e.type, missing.get(e.type) - 1);
  for (const [type, n] of missing) if (n <= 0) missing.delete(type);
  if (missing.size) report.issue(`Entity types the DXF reader does not read: ${listCounts(missing)}.`);
  const solids = [...entities, ...Object.values(blocks).flatMap((b) => b.entities)].filter((e) => /^(3DSOLID|REGION|BODY)$/.test(e.type));
  if (solids.some((e) => e.mesh)) report.issue('3D solids are rebuilt by this viewer from their ACIS data. Shapes are approximate: check anything important in CAD.');
  if (solids.some((e) => !e.mesh)) {
    const separate = String(dxf.header?.$ACADVER ?? '') >= 'AC1027';
    report.issue(separate ? 'Some 3D solids or regions are not in this DXF in a readable form (R2013 and later store them separately). Opening the DWG original shows them.' : 'Some 3D solids or regions in this DXF could not be decoded.');
  }
  report.info('Entities in file', raw.length.toLocaleString());

  return buildDrawing({ entities, blocks, layers: dxf.tables?.layer?.layers ?? {}, units: dxf.header?.$INSUNITS }, report);
}
