// Collects the sample files that are built into the viewer, from samples/ into examples/.
// Only files whose licence allows redistribution belong here. Run: node scripts/make-examples.mjs
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'examples');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const sample = (...p) => join(root, 'samples', ...p);
const lamp = 'khronos/StainedGlassLamp-glTF-KTX-BasisU';

const list = [];
const add = (format, title, note, sources) => {
  const files = sources.map(([from, name]) => {
    copyFileSync(from, join(out, name));
    return name;
  });
  list.push({ format, title, note, files });
};

add('DWG', 'Cone', '3D solid', [[sample('libredwg', '2000-Cone.dwg'), 'cone.dwg']]);
add('DWG', 'Road surface', '3D surfaces', [[sample('libredwg', '2004-Surface.dwg'), 'surface.dwg']]);
add('DXF', 'Hatch patterns', '2D drawing', [[sample('libredwg', '2000-HatchEdges.dxf'), 'hatches.dxf']]);
add('IFC', 'Apartment, as IFC', "Revit's own export", [[sample('revit-ref', 'RE1-Architecture.ifc'), 'apartment.ifc']]);
add('RVT', 'Apartment, architecture', 'Revit, partial', [[sample('revit', 'RE1-Architecture.rvt'), 'apartment.rvt']]);
add('RVT', 'Apartment, ductwork', 'Revit, partial', [[sample('revit', 'RE1-Mechanical.rvt'), 'ductwork.rvt']]);
add('RFA', 'Desk family', 'Stored picture only', [[sample('revit', 'familyDocumentTests.rfa'), 'desk.rfa']]);
add('STEP', 'Bearing housing', 'Machine part', [[sample('cadprops', 'bearing-housing.step'), 'bearing-housing.step']]);
add('STEP', 'Two part assembly', 'With parts list', [[sample('cadprops', 'assembly.step'), 'assembly.step']]);
writeFileSync(join(out, 'vase.igs'), vase());
list.push({ format: 'IGES', title: 'Vase', note: 'Curved surfaces', files: ['vase.igs'] });

// STL and OBJ copies of the bearing housing, made here.
const occt = await createRequire(import.meta.url)('occt-import-js')();
const read = occt.ReadStepFile(new Uint8Array(readFileSync(sample('cadprops', 'bearing-housing.step'))), null);
if (!read.success) throw new Error('The bearing housing could not be read.');
const triangles = [];
let obj = '# Bearing housing, converted from a CC0 STEP sample by cadprops.com\n';
let base = 1;
for (const mesh of read.meshes) {
  const p = mesh.attributes.position.array;
  const index = mesh.index.array;
  for (let i = 0; i < p.length; i += 3) obj += `v ${+p[i].toFixed(4)} ${+p[i + 2].toFixed(4)} ${+(-p[i + 1]).toFixed(4)}\n`;
  obj += `o ${mesh.name || 'part'}\n`;
  for (let i = 0; i < index.length; i += 3) {
    obj += `f ${index[i] + base} ${index[i + 1] + base} ${index[i + 2] + base}\n`;
    triangles.push([0, 1, 2].map((k) => [0, 1, 2].map((a) => p[index[i + k] * 3 + a])));
  }
  base += p.length / 3;
}
const stl = Buffer.alloc(84 + triangles.length * 50);
stl.write('Bearing housing (CC0, cadprops.com)');
stl.writeUInt32LE(triangles.length, 80);
triangles.forEach(([a, b, c], n) => {
  const u = b.map((v, i) => v - a[i]);
  const v = c.map((x, i) => x - a[i]);
  const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.hypot(...normal) || 1;
  [normal.map((x) => x / length), a, b, c].flat().forEach((x, i) => stl.writeFloatLE(x, 84 + n * 50 + i * 4));
});
writeFileSync(join(out, 'bearing-housing.stl'), stl);
writeFileSync(join(out, 'bearing-housing.obj'), obj);
list.push({ format: 'STL', title: 'Bearing housing', note: 'Triangle mesh', files: ['bearing-housing.stl'] });
list.push({ format: 'OBJ', title: 'Bearing housing', note: 'Triangle mesh', files: ['bearing-housing.obj'] });
add('glTF', 'Stained glass lamp', 'Textured model', readdirSync(sample(...lamp.split('/'))).sort().map((f) => [sample(...lamp.split('/'), f), f]));

writeFileSync(join(out, 'index.json'), `${JSON.stringify(list, null, 1)}\n`);
writeFileSync(join(out, 'NOTICES.txt'), `Sample files built into NotaCAD. They are not part of the program and keep their own licences.

cone.dwg, surface.dwg, hatches.dxf: test drawings from GNU LibreDWG
(https://github.com/LibreDWG/libredwg, commit 10b7458c1c17fba77abf55e6b04466af2bd62b28), GPL-3.0.

apartment.ifc, apartment.rvt, ductwork.rvt: RE1-Architecture.ifc, RE1-Architecture.rvt and RE1-Mechanical.rvt from
https://github.com/Drshelden/IFC-ECS, MIT License, Copyright (c) 2026 Drshelden:
  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
  associated documentation files (the "Software"), to deal in the Software without restriction,
  including without limitation the rights to use, copy, modify, merge, publish, distribute,
  sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions: The above copyright notice and this
  permission notice shall be included in all copies or substantial portions of the Software.
  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
  NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
  NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
  DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

desk.rfa: familyDocumentTests.rfa from https://github.com/DynamoDS/DynamoRevit, Apache License 2.0
(the licence text is included in these notices under rvt-rs).

bearing-housing.step, assembly.step: samples from https://www.cadprops.com/examples/, dedicated to the
public domain (CC0 1.0). bearing-housing.stl and bearing-housing.obj were converted from the former.

vase.igs: made for NotaCAD by scripts/make-examples.mjs.

StainedGlassLamp: "Stained Glass Lamp", (c) 2021 Wayfair, model by Eric Chadwick, from
https://github.com/KhronosGroup/glTF-Sample-Assets, Creative Commons Attribution 4.0 International
(https://creativecommons.org/licenses/by/4.0/). Unchanged.
`);
console.log(`${list.length} samples written to examples/`);

// An IGES file of our own: a vase made of two surfaces of revolution (entity 128, millimetres).
function vase() {
  const w = Math.SQRT1_2;
  const circle = [[1, 0, 1], [1, 1, w], [0, 1, 1], [-1, 1, w], [-1, 0, 1], [-1, -1, w], [0, -1, 1], [1, -1, w], [1, 0, 1]];
  const num = (v) => (Number.isInteger(v) ? `${v}.` : v.toFixed(9));
  const surface = (profile, degree) => {
    const inner = profile.length - degree - 1;
    const knots = [...Array(degree + 1).fill(0), ...Array.from({ length: inner }, (_, i) => (i + 1) / (inner + 1)), ...Array(degree + 1).fill(1)];
    const around = [0, 0, 0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1, 1, 1];
    const weights = profile.flatMap(() => circle.map((c) => c[2]));
    const points = profile.flatMap(([r, z]) => circle.flatMap(([x, y]) => [r * x, r * y, z]));
    return [128, 8, profile.length - 1, 2, degree, 1, 0, 0, 0, 0, ...[...around, ...knots, ...weights, ...points, 0, 1, 0, 1].map(num)];
  };
  const surfaces = [
    surface([[22, 0], [34, 8], [41, 30], [24, 52], [12, 66], [15, 80], [25, 92]], 3),
    surface([[0, 0], [22, 0]], 1),
  ];
  const line = (body, section, n) => `${body.padEnd(72)}${section}${String(n).padStart(7)}`;
  const field = (v) => String(v).padStart(8);
  const text = (s) => `${s.length}H${s}`;
  const global = `1H,,1H;,${text('vase')},${text('vase.igs')},${text('NotaCAD')},${text('1.0')},32,38,6,308,15,${text('vase')},1.,2,${text('MM')},1,0.01,${text('20261204.000000')},0.001,100.,${text('NotaCAD')},${text('NotaCAD')},11,0,${text('20261204.000000')};`;
  const globals = global.match(/.{1,72}/g);
  const directory = [];
  const parameters = [];
  surfaces.forEach((values, i) => {
    const entry = i * 2 + 1;
    const rows = [''];
    values.forEach((v, k) => {
      const item = `${v}${k === values.length - 1 ? ';' : ','}`;
      if ((rows.at(-1) + item).length > 64) rows.push('');
      rows[rows.length - 1] += item;
    });
    directory.push(`${[128, parameters.length + 1, 0, 0, 0, 0, 0, 0].map(field).join('')}00000000`);
    directory.push(`${[128, 0, 0, rows.length, 0].map(field).join('')}${field('')}${field('')}${field('VASE')}${field(i + 1)}`);
    for (const row of rows) parameters.push(`${row.padEnd(64)}${field(entry)}`);
  });
  const out = [line('A vase, made for NotaCAD.', 'S', 1), ...globals.map((g, i) => line(g, 'G', i + 1)), ...directory.map((d, i) => line(d, 'D', i + 1)), ...parameters.map((p, i) => line(p, 'P', i + 1))];
  const count = (letter, n) => `${letter}${String(n).padStart(7)}`;
  out.push(line(count('S', 1) + count('G', globals.length) + count('D', directory.length) + count('P', parameters.length), 'T', 1));
  return `${out.join('\n')}\n`;
}
