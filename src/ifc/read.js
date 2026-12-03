// Reads an IFC file with web-ifc. Runs inside the decoder worker.
import * as WebIFC from 'web-ifc';

// Shapes that are never drawn as solid parts: holes, and the empty volume of a room.
const HIDDEN = new Set(['IFCOPENINGELEMENT', 'IFCOPENINGSTANDARDCASE', 'IFCVIRTUALELEMENT']);
// Places and connection points rather than parts: nothing is missing when they have no shape.
const PLACES = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCSPATIALZONE', 'IFCEXTERNALSPATIALELEMENT', 'IFCFACILITY', 'IFCFACILITYPART', 'IFCBRIDGE', 'IFCBRIDGEPART', 'IFCROAD', 'IFCROADPART', 'IFCRAILWAY', 'IFCRAILWAYPART', 'IFCMARINEFACILITY', 'IFCMARINEPART', 'IFCDISTRIBUTIONPORT']);
// Counted on their own, so they are not also reported as missing elements.
const NOTES = new Set(['IFCANNOTATION', 'IFCGRID']);
// Items that are lines or points, such as a wall's centre line. Only solid items are shapes.
const LINEWORK = /(LINE|CURVE|CURVESET|POINT|CIRCLE|ELLIPSE)$/;

// web-ifc downloads its engine by address. Hand it the built-in copy instead, so nothing is requested.
async function start(wasm) {
  const real = self.fetch;
  const address = 'embedded:web-ifc.wasm';
  self.fetch = (url, options) => (String(url) === address ? Promise.resolve(new Response(wasm, { headers: { 'content-type': 'application/wasm' } })) : real(url, options));
  const api = new WebIFC.IfcAPI();
  try {
    await api.Init(() => address, true);
  } finally {
    self.fetch = real;
  }
  api.SetLogLevel(WebIFC.LogLevel.LOG_LEVEL_OFF);
  return api;
}

const ids = (vector) => Array.from({ length: vector.size() }, (_, i) => vector.get(i));
const word = (value) => (typeof value?.value === 'string' ? value.value : '');

export async function readIfc(wasm, bytes, progress) {
  progress('Starting the IFC engine');
  const api = await start(wasm);
  progress('Step 1 of 3: reading the IFC file');
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
  if (model < 0) throw new Error('The IFC reader could not open this file. It may be damaged, or use an IFC version it does not support.');

  const typeOf = (id) => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
  const line = (id) => { try { return api.GetLine(model, id); } catch { return null; } };

  progress('Step 2 of 3: building the shapes');
  const geometries = new Map();
  const elements = new Map();
  let partial = 0;
  const failures = new Set();
  // The triangles of one shape, or null when it has none.
  const shapeOf = (key) => {
    const g = api.GetGeometry(model, key);
    const vertices = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
    const index = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
    g.delete?.();
    if (!index.length) {
      if (!LINEWORK.test(typeOf(key))) failures.add(key);
      return null;
    }
    // Six numbers per corner: position, then direction.
    const position = new Float32Array(vertices.length / 2);
    const normal = new Float32Array(vertices.length / 2);
    for (let v = 0, o = 0; v < vertices.length; v += 6, o += 3) {
      position.set(vertices.subarray(v, v + 3), o);
      normal.set(vertices.subarray(v + 3, v + 6), o);
    }
    return { position, normal, index };
  };
  const take = (flat) => {
    const id = flat.expressID;
    const type = typeOf(id);
    if (HIDDEN.has(type)) return;
    const parts = [];
    let failed = false;
    for (let i = 0; i < flat.geometries.size(); i++) {
      const placed = flat.geometries.get(i);
      const key = placed.geometryExpressID;
      if (!geometries.has(key)) geometries.set(key, shapeOf(key));
      if (!geometries.get(key)) { failed ||= failures.has(key); continue; }
      const { x, y, z, w } = placed.color;
      parts.push({ geometry: key, color: [x, y, z, w], matrix: Array.from(placed.flatTransformation) });
    }
    if (!parts.length) return;
    if (failed) partial++;
    elements.set(id, { type, name: word(line(id)?.Name), parts });
  };
  api.StreamAllMeshes(model, take);

  progress('Step 3 of 3: checking for anything left out');
  const aggregated = new Set(ids(api.GetLineIDsWithType(model, WebIFC.IFCRELAGGREGATES)).map((id) => line(id)?.RelatingObject?.value));
  const missing = {};
  for (const { typeID, typeName } of api.GetAllTypesOfModel(model)) {
    const type = typeName.toUpperCase();
    if (!api.IsIfcElement(typeID) || HIDDEN.has(type) || PLACES.has(type) || NOTES.has(type)) continue;
    for (const id of ids(api.GetLineIDsWithType(model, typeID))) {
      if (elements.has(id)) continue;
      // An element with no shape of its own is complete if its parts carry the shape.
      if (!line(id)?.Representation && aggregated.has(id)) continue;
      missing[type] = (missing[type] ?? 0) + 1;
    }
  }
  // How many of a kind the file holds that were not drawn.
  const count = (type) => ids(api.GetLineIDsWithType(model, type)).filter((id) => !elements.has(id)).length;
  const application = ids(api.GetLineIDsWithType(model, WebIFC.IFCAPPLICATION)).map((id) => word(line(id)?.ApplicationFullName)).find(Boolean) ?? '';
  const storeys = ids(api.GetLineIDsWithType(model, WebIFC.IFCBUILDINGSTOREY)).map((id) => word(line(id)?.Name) || 'unnamed');
  const info = {
    schema: api.GetModelSchema(model),
    application,
    storeys,
    rooms: count(WebIFC.IFCSPACE),
    annotations: count(WebIFC.IFCANNOTATION),
    grids: count(WebIFC.IFCGRID),
    missing,
    partial,
  };
  api.CloseModel(model);
  return { info, geometries: [...geometries].filter(([, g]) => g), elements: [...elements.values()] };
}
