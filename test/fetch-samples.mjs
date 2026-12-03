// Downloads public sample files into samples/ for testing. A few with licences that allow sharing
// are copied into examples/ and built into the viewer (scripts/make-examples.mjs).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');
const cad = (name) => ({ dir: 'cadprops', name, url: `https://www.cadprops.com/samples/${name}` });
const khronos = (model, variant, name) => ({ dir: `khronos/${model}-${variant}`, name, url: `https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/${model}/${variant}/${name}` });
const magnetar = 'https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets';
const dynamo = 'https://raw.githubusercontent.com/DynamoDS/DynamoRevit/a8d3f454793ddf3bab3dcdf2587bf10f0e90efd8/test/System';

// GPL-licensed test drawings from LibreDWG itself, pinned to one commit.
const libredwg = (path) => ({ dir: 'libredwg', name: path.replace('/', '-'), url: `https://raw.githubusercontent.com/LibreDWG/libredwg/10b7458c1c17fba77abf55e6b04466af2bd62b28/test/test-data/${path}` });

// IFC test models from the web-ifc repository, at the pinned commit. Used for testing only.
const webIfc = 'https://raw.githubusercontent.com/ThatOpen/engine_web-ifc/43189a7d65cd6e471d3fb674939dd1844ee46ac6/tests/ifcfiles/public';

const files = [
  { dir: 'ifc', name: 'IfcOpenHouse_IFC4.ifc', url: `${webIfc}/IfcOpenHouse_IFC4.ifc`, sha256: '71c9466bf02306be' },
  { dir: 'ifc', name: 'AC20-FZK-Haus.ifc', url: `${webIfc}/AC20-FZK-Haus.ifc`, sha256: '70cc8ff245fc0894' },
  { dir: 'ifc', name: 'KIT-Simple-Road-Test-Web-IFC4x3_RC2.ifc', url: `${webIfc}/KIT-Simple-Road-Test-Web-IFC4x3_RC2.ifc`, sha256: '0d454882ab1a7d2a' },
  { dir: 'ifc', name: 'duplex.ifc', url: `${webIfc}/duplex.ifc`, sha256: 'b347a2c8aa8fff6d' },
  { dir: 'ifc', name: 'schependomlaan.ifc', url: `${webIfc}/schependomlaan.ifc`, sha256: '2c3565ca1904f2aa' },
  { dir: 'ifc', name: 'ISSUE_098_R8_F1_MAB_AR_M3_XX_XXX_MO_7000.ifc', url: `${webIfc}/ISSUE_098_R8_F1_MAB_AR_M3_XX_XXX_MO_7000.ifc`, sha256: '08ab44c7a0e68efe' },
  ...['example_r13.dwg', 'example_r14.dwg', 'example_2000.dwg', 'example_2004.dwg', 'example_2007.dwg', 'example_2010.dwg', 'example_2013.dwg', 'example_2018.dwg', '2000/Cone.dwg', '2000/TS1.dwg', '2004/HatchG.dwg', '2004/Surface.dwg', '2018/Dynblocks.dwg', 'example_2000.dxf', 'example_2004.dxf', 'example_2007.dxf', 'example_2010.dxf', 'example_2013.dxf', 'example_2018.dxf', 'example_r12.dxf', '2000/HatchEdges.dxf', '2000/Inserts.dxf', '2000/OcsEntities.dxf'].map(libredwg),
  ...['block.step', 'bearing-housing.step', 'assembly.step', 'inch-block.step', 'open-surface.step', 'box.iges', 'box.stl', 'box.obj', 'box.glb', 'fixture-plate.dxf'].map(cad),
  khronos('Box', 'glTF-Embedded', 'Box.gltf'),
  khronos('BoxTextured', 'glTF', 'BoxTextured.gltf'),
  khronos('BoxTextured', 'glTF', 'BoxTextured0.bin'),
  khronos('BoxTextured', 'glTF', 'CesiumLogoFlat.png'),
  khronos('Box', 'glTF-Draco', 'Box.gltf'),
  khronos('Box', 'glTF-Draco', 'Box.bin'),
  ...['StainedGlassLamp.gltf', 'StainedGlassLamp.bin', 'StainedGlassLamp_base_basecolor.ktx2', 'StainedGlassLamp_base_emissive.ktx2', 'StainedGlassLamp_base_normal.ktx2', 'StainedGlassLamp_base_occlusion-rough-metal.ktx2', 'StainedGlassLamp_bulbs_occlusion.ktx2', 'StainedGlassLamp_glass_basecolor-alpha.ktx2', 'StainedGlassLamp_glass_emissive.ktx2', 'StainedGlassLamp_glass_normal.ktx2', 'StainedGlassLamp_glass_occlusion-rough-metal.ktx2', 'StainedGlassLamp_glass_transmission-clearcoat.ktx2', 'StainedGlassLamp_grill_basecolor-alpha.ktx2', 'StainedGlassLamp_grill_emissive.ktx2', 'StainedGlassLamp_grill_normal.ktx2', 'StainedGlassLamp_grill_occlusion-rough-metal.ktx2', 'StainedGlassLamp_hardware_basecolor.ktx2', 'StainedGlassLamp_hardware_emissive.ktx2', 'StainedGlassLamp_hardware_normal.ktx2', 'StainedGlassLamp_hardware_occlusion-rough-metal.ktx2', 'StainedGlassLamp_steel_occlusion.ktx2'].map((f) => khronos('StainedGlassLamp', 'glTF-KTX-BasisU', f)),
  { dir: 'revit', name: 'Revit_IFC5_Einhoven.rvt', url: `${magnetar}/main/Revit/Revit_IFC5_Einhoven.rvt`, sha256: 'd3a0c6d37d3f47a1' },
  { dir: 'revit', name: '2024_Core_Interior.rvt', url: `${magnetar}/main/Revit/2024_Core_Interior.rvt`, sha256: 'c805df445d613b40' },
  { dir: 'revit', name: 'Column_Square_Tollerance.rfa', url: `${magnetar}/fd755e18cec40ed016d06b082f420d796571fef1/Revit/Families/Structural%20Columns/Column_Square_Tollerance.rfa`, sha256: '7fc2c31851d25c66' },
  { dir: 'revit', name: 'familyDocumentTests.rfa', url: `${dynamo}/FamilyDocument/familyDocumentTests.rfa`, sha256: '43396c7fd8678864' },
  { dir: 'revit', name: 'RE1-Architecture.rvt', url: 'https://raw.githubusercontent.com/Drshelden/IFC-ECS/main/data/RE1/RE1-Architecture.rvt', sha256: '4a78bdd68e7f4dd7' },
  { dir: 'revit-ref', name: 'RE1-Architecture.ifc', url: 'https://raw.githubusercontent.com/Drshelden/IFC-ECS/main/data/RE1/RE1-Architecture.ifc', sha256: 'a9b5d36677aa6a8b' },
  { dir: 'revit', name: 'RE1-Mechanical.rvt', url: 'https://raw.githubusercontent.com/Drshelden/IFC-ECS/main/data/RE1/RE1-Mechanical.rvt', sha256: 'd559720177aa0ec4' },
];

let failed = 0;
for (const f of files) {
  const dir = join(root, f.dir);
  const path = join(dir, f.name);
  mkdirSync(dir, { recursive: true });
  try {
    let bytes = existsSync(path) ? readFileSync(path) : null;
    if (!bytes) {
      const response = await fetch(f.url, { headers: { 'user-agent': 'sample-fetch' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (f.sha256 && !digest.startsWith(f.sha256)) throw new Error(`checksum mismatch (${digest.slice(0, 16)})`);
    writeFileSync(path, bytes);
    console.log(`ok   ${f.dir}/${f.name} ${bytes.length} bytes`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${f.dir}/${f.name}: ${err.message}`);
  }
}
process.exitCode = failed ? 1 : 0;
