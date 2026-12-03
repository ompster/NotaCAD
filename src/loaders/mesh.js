// STL, OBJ, glTF and GLB through the three.js loaders.
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { UserError, asText, countBy, listCounts, extensionOf, dataBytes } from '../util.js';

const plain = () => new THREE.MeshStandardMaterial({ metalness: 0.05, roughness: 0.6, side: THREE.DoubleSide, userData: { plain: true } });
const NO_UNITS = 'This format does not state units. Values are in the file\'s own units.';

export function loadStl(file, report) {
  const { bytes } = file;
  const head = asText(bytes.subarray(0, 2048)).trimStart();
  const declared = bytes.length >= 84 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true) : -1;
  const binarySize = declared >= 0 && 84 + declared * 50 === bytes.length;
  const ascii = !binarySize && head.startsWith('solid') && /\bfacet\b/.test(asText(bytes));
  if (!ascii && !binarySize) {
    if (declared > 0 && 84 + declared * 50 > bytes.length && !head.startsWith('solid')) {
      throw new UserError(`This binary STL is truncated or not an STL: it declares ${declared.toLocaleString()} triangles but is too short to hold them.`);
    }
    throw new UserError('This is not a readable STL file.');
  }
  if (ascii && !/endsolid/.test(asText(bytes.subarray(Math.max(0, bytes.length - 2048))))) report.issue('The ASCII STL has no "endsolid" line. It looks truncated.');
  const geometry = new STLLoader().parse(ascii ? asText(bytes) : bytes.slice().buffer);
  const position = geometry.getAttribute('position');
  if (!position?.count) throw new UserError('The STL file contains no triangles.');
  if (!position.array.every(Number.isFinite)) throw new UserError('The STL file contains invalid coordinates.');
  const material = plain();
  if (geometry.hasAttribute('color')) { material.vertexColors = true; material.color.set(0xffffff); }
  report.info('Triangles', (position.count / 3).toLocaleString());
  return { object: new THREE.Mesh(geometry, material), up: 'z', units: '', unitsNote: NO_UNITS };
}

const OBJ_DRAWN = new Set(['v', 'vt', 'vn', 'f', 'l', 'p', 'o', 'g', 's', 'usemtl', 'mtllib']);

export function loadObj(file, companions, report) {
  const text = asText(file.bytes);
  const keywords = [];
  const libraries = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const key = trimmed.split(/\s+/, 1)[0];
    keywords.push(key);
    if (key === 'mtllib') libraries.push(trimmed.slice(6).trim());
  }
  if (!keywords.includes('v')) throw new UserError('This is not a readable OBJ file: it has no vertices.');
  if (!keywords.some((k) => k === 'f' || k === 'l' || k === 'p')) throw new UserError('The OBJ file has vertices but no faces, lines or points to draw.');
  const skipped = countBy(keywords.filter((k) => !OBJ_DRAWN.has(k)));
  if (skipped.size) report.issue(`OBJ statements that are not displayed: ${listCounts(skipped)}.`);

  const loader = new OBJLoader();
  let materials = null;
  for (const name of libraries) {
    const lib = companions.get(name.split(/[\\/]/).pop().toLowerCase());
    if (!lib) { report.issue(`Material file "${name}" was not supplied, so default colours are used. Drop it together with the OBJ to apply it.`); continue; }
    const mtl = asText(lib.bytes);
    const textures = [...mtl.matchAll(/^\s*(map_\S+|bump|disp)\s+(.+)$/gm)].map((m) => m[2].trim());
    if (textures.length) report.issue(`Textures from "${name}" are not displayed: ${[...new Set(textures)].join(', ')}.`);
    materials = new MTLLoader().parse(mtl.replace(/^\s*(map_\S+|bump|disp)\s.*$/gm, ''), '');
    materials.preload();
    loader.setMaterials(materials);
  }
  const object = loader.parse(text);
  let triangles = 0;
  object.traverse((node) => {
    if (node.isMesh) {
      triangles += node.geometry.getAttribute('position').count / 3;
      if (!materials) node.material = plain();
      else for (const m of [node.material].flat()) m.side = THREE.DoubleSide;
    } else if ((node.isLine || node.isPoints) && !materials) {
      node.material.userData.ink = true;
    }
  });
  report.info('Triangles', Math.round(triangles).toLocaleString());
  return { object, up: 'y', units: '', unitsNote: `${NO_UNITS} The Y axis is treated as up.` };
}

function readGltfJson(file) {
  const { bytes } = file;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isGlb = bytes.length >= 20 && view.getUint32(0, true) === 0x46546c67;
  try {
    if (!isGlb) {
      if (extensionOf(file.name) === 'glb') throw new Error('missing glTF magic number');
      return JSON.parse(asText(bytes));
    }
    if (view.getUint32(4, true) !== 2) throw new Error(`unsupported GLB version ${view.getUint32(4, true)}`);
    if (view.getUint32(8, true) > bytes.length) throw new Error('the file is shorter than its header says (truncated)');
    return JSON.parse(asText(bytes.subarray(20, 20 + view.getUint32(12, true))));
  } catch (err) {
    throw new UserError(`This is not a readable glTF/GLB file: ${err.message}.`);
  }
}

// The Draco and Basis decoders are embedded in the page and handed to the loaders as blob URLs.
function embedded(urls, name, id, type) {
  const url = URL.createObjectURL(new Blob([dataBytes(id)], { type }));
  urls.set(name, url);
  return url;
}

export async function loadGltf(file, companions, report, renderer) {
  const json = readGltfJson(file);
  if (!json.asset?.version?.startsWith('2')) throw new UserError('Only glTF 2.0 files are supported.');
  const required = json.extensionsRequired ?? [];
  const used = [...required, ...(json.extensionsUsed ?? [])];

  const missingBuffers = [];
  const urls = new Map();
  for (const [kind, list] of [['buffer', json.buffers ?? []], ['image', json.images ?? []]]) {
    for (const { uri } of list) {
      if (!uri || uri.startsWith('data:')) continue;
      const remote = /^[a-z][a-z0-9+.-]*:|^\/\//i.test(uri);
      const companion = !remote && companions.get(decodeURIComponent(uri).split('/').pop().toLowerCase());
      if (companion) urls.set(uri, URL.createObjectURL(new Blob([companion.bytes])));
      else if (kind === 'buffer') missingBuffers.push(uri);
      else report.issue(remote ? `Texture at a web address was not loaded (this viewer never uses the network): ${uri}` : `Texture file not supplied: ${uri}. Drop it together with the model.`);
    }
  }
  if (missingBuffers.length) throw new UserError(`The model needs data files that were not supplied: ${missingBuffers.join(', ')}. Select or drop them together with the .gltf file. Web addresses are never fetched.`);

  const manager = new THREE.LoadingManager();
  // Anything not embedded or supplied resolves to an empty data URL, never to a path or address.
  manager.setURLModifier((url) => (url.startsWith('data:') || url.startsWith('blob:') ? url : urls.get(url) ?? 'data:,'));
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const decoders = [];
  if (used.includes('KHR_draco_mesh_compression')) {
    const draco = new DRACOLoader(manager).setDecoderPath({ js: embedded(urls, 'draco.js', 'draco-js', 'text/javascript'), wasm: embedded(urls, 'draco.wasm', 'draco-wasm', 'application/wasm') });
    loader.setDRACOLoader(draco);
    decoders.push(draco);
  }
  if (used.includes('KHR_texture_basisu') && renderer) {
    embedded(urls, 'basis:basis_transcoder.js', 'basis-js', 'text/javascript');
    embedded(urls, 'basis:basis_transcoder.wasm', 'basis-wasm', 'application/wasm');
    const ktx2 = new KTX2Loader(manager).setTranscoderPath('basis:').detectSupport(renderer);
    loader.setKTX2Loader(ktx2);
    decoders.push(ktx2);
  }
  let gltf;
  try {
    gltf = await loader.parseAsync(file.bytes.slice().buffer, '');
  } catch (err) {
    throw new UserError(`The glTF model could not be loaded: ${err?.message ?? err}`);
  } finally {
    // Textures are decoded by the time parseAsync settles.
    for (const u of urls.values()) URL.revokeObjectURL(u);
    for (const d of decoders) d.dispose();
  }
  const object = gltf.scene ?? gltf.scenes?.[0];
  if (!object) throw new UserError('The glTF file contains no scene.');
  let triangles = 0;
  object.traverse((node) => {
    if (!node.isMesh) return;
    const g = node.geometry;
    triangles += ((g.index?.count ?? g.getAttribute('position')?.count ?? 0) / 3) * (node.isInstancedMesh ? node.count : 1);
  });
  if (gltf.animations.length) report.issue(`${gltf.animations.length} animation(s) are not played; the rest pose is shown.`);
  if (gltf.cameras.length) report.issue(`${gltf.cameras.length} stored camera(s) are ignored.`);
  if ((gltf.scenes?.length ?? 0) > 1) report.issue(`The file has ${gltf.scenes.length} scenes; only the default one is shown.`);
  report.info('Triangles', Math.round(triangles).toLocaleString());
  return { object, up: 'y', units: 'm', unitsNote: 'glTF defines its unit as the metre. The Y axis is up.' };
}
