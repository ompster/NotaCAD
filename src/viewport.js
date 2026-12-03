import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createGrid, sizeLabels } from './grid.js';
import { palette, setThemeName } from './theme.js';

const DIRECTIONS = { iso: [1, 0.8, 1], top: [0, 1, 0.0001], front: [0, 0, 1], side: [1, 0, 0] };
const SNAP_PIXELS = 10;
const MAX_EDGE_TRIANGLES = 1e6;

// Crisp outlines on solid models. Added under each mesh, so hiding and cutting carry them along.
function outline(object) {
  const meshes = [];
  object.traverse((node) => { if (node.isMesh && !node.isInstancedMesh && !node.isSkinnedMesh) meshes.push(node); });
  for (const mesh of meshes) {
    const { geometry } = mesh;
    const triangles = (geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0) / 3;
    // Glass and room volumes stay unoutlined, or their edges would bury what is behind them.
    if (!triangles || triangles > MAX_EDGE_TRIANGLES || [mesh.material].flat().every((m) => m.transparent && m.opacity < 0.5)) continue;
    for (const m of [mesh.material].flat()) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const material = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.75, userData: { edge: true } });
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), material));
  }
}

export function createViewport(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.localClippingEnabled = true;
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  // The backdrop is painted by the page, behind a transparent canvas.
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  // Soft studio reflections, generated here, plus a key light that follows the camera.
  renderer.toneMapping = THREE.NeutralToneMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6a7080, 0.5));
  const headlight = new THREE.DirectionalLight(0xfff6ea, 1.1);
  headlight.position.set(0.5, 0.8, 1);
  camera.add(headlight);
  scene.add(camera);

  // Measurements and the selection outline live here, apart from the model.
  const overlay = new THREE.Group();
  scene.add(overlay);

  let holder = null;
  let grid = null;
  let shadow = null;
  let bounds = null;
  let sphere = null;
  let view = 'iso';
  let zUp = false;
  let unitsShown = '';
  let gridOn = true;
  let ghost = false;
  let clip = null;
  let selection = null;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.zoomToCursor = true;
  const render = () => { grid?.userData.place(camera); renderer.render(scene, camera); };
  controls.addEventListener('change', render);

  // The caption under the view says what one grid square measures.
  function showGrid(on = gridOn) {
    gridOn = on;
    if (grid) grid.visible = on;
    const caption = document.getElementById('scale');
    caption.textContent = grid?.userData.caption ?? '';
    caption.hidden = !(on && grid);
    render();
  }

  function dispose(object) {
    object.traverse((node) => {
      node.geometry?.dispose();
      for (const m of [node.material].flat()) {
        if (!m) continue;
        for (const value of Object.values(m)) if (value?.isTexture) value.dispose();
        m.dispose();
      }
    });
    object.removeFromParent();
  }

  function fit(name = view) {
    if (!sphere) return;
    view = name;
    const radius = sphere.radius || 1;
    const vertical = THREE.MathUtils.degToRad(camera.fov) / 2;
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const distance = (radius / Math.sin(Math.min(vertical, horizontal))) * (gridOn ? 1.32 : 1.05);
    const direction = new THREE.Vector3(...DIRECTIONS[name]).normalize();
    camera.position.copy(sphere.center).addScaledVector(direction, distance);
    camera.near = radius / 1000;
    camera.far = distance + radius * 100;
    camera.updateProjectionMatrix();
    controls.target.copy(sphere.center);
    controls.maxDistance = distance * 20;
    controls.update();
    render();
  }

  function clear() {
    clearOverlay();
    if (holder) dispose(holder);
    if (grid) dispose(grid);
    if (shadow) dispose(shadow);
    shadow = null;
    holder = null;
    grid = null;
    bounds = null;
    sphere = null;
    clip = null;
    showGrid();
  }

  function clearOverlay() {
    for (const child of [...overlay.children]) dispose(child);
    selection = null;
  }

  const modelMaterials = () => {
    const list = new Set();
    holder?.traverse((node) => { for (const m of [node.material].flat()) if (m) list.add(m); });
    return list;
  };

  // Applies the theme to everything in the model that has no colour of its own.
  function paint() {
    const colors = palette();
    // Thin linework and text in pale layer colours is deepened where the backdrop is light.
    holder?.traverse((node) => {
      const m = node.material;
      if (!(node.isLine || node.isPoints || node.userData.isText) || !m?.color || m.userData.edge || m.userData.ink) return;
      m.userData.base ??= m.color.getHex();
      m.color.setHex(m.userData.base);
      const c = m.userData.base;
      const brightness = (0.299 * (c >> 16) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255;
      if (brightness > colors.maxBrightness) m.color.setHex(c).multiplyScalar((colors.maxBrightness / brightness) ** 2.2);
    });
    for (const m of modelMaterials()) {
      // Lines and flat fills show their file colour exactly.
      if (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial) m.toneMapped = false;
      if (m.userData.edge) m.color.setHex(colors.edge);
      else if (m.userData.ink) m.color.setHex(m.isMeshStandardMaterial ? colors.solid : colors.ink);
      else if (m.userData.plain) m.color.setHex(colors.solid);
      m.needsUpdate = true;
    }
  }

  // A soft patch under the model, so it sits on the floor.
  function buildShadow() {
    if (shadow) dispose(shadow);
    shadow = null;
    const opacity = palette().shadow;
    if (!bounds || !opacity) return;
    const size = bounds.getSize(new THREE.Vector3());
    const longest = Math.max(size.x, size.y, size.z);
    if (size.y < longest * 0.02) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d');
    g.shadowColor = '#1b2740';
    g.shadowBlur = 34;
    g.shadowOffsetX = 1000;
    g.fillRect(48 - 1000, 48, 160, 160);
    const material = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, opacity, depthWrite: false, toneMapped: false });
    shadow = new THREE.Mesh(new THREE.PlaneGeometry(size.x * 1.6, size.z * 1.6).rotateX(-Math.PI / 2), material);
    bounds.getCenter(shadow.position).y = bounds.min.y - longest * 0.003;
    shadow.renderOrder = -1;
    scene.add(shadow);
  }

  function buildGrid() {
    buildShadow();
    if (grid) dispose(grid);
    grid = bounds ? createGrid(bounds, zUp, unitsShown) : null;
    if (grid) { scene.add(grid); sizeLabels(grid, camera, container.clientHeight); }
  }

  function setTheme(name) {
    setThemeName(name);
    paint();
    buildGrid();
    showGrid();
  }

  // Makes surfaces translucent, so rooms and housings can be looked into.
  function seeThrough(on = ghost) {
    ghost = on;
    holder?.traverse((node) => {
      if (!node.isMesh) return;
      for (const m of [node.material].flat()) {
        // Text and hatch fills keep their own transparency.
        if (m.isMeshBasicMaterial) continue;
        m.userData.solid ??= { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
        Object.assign(m, ghost ? { transparent: true, opacity: m.userData.solid.opacity * 0.16, depthWrite: false } : m.userData.solid);
        m.needsUpdate = true;
      }
    });
    render();
  }

  // Bounds of what is switched on; hidden layers should not stretch the view.
  function visibleBounds(object) {
    const hidden = [];
    object.traverse((node) => { if (!node.visible && node.parent) hidden.push([node, node.parent]); });
    for (const [node, parent] of hidden) parent.remove(node);
    const box = new THREE.Box3().setFromObject(object, true);
    for (const [node, parent] of hidden) parent.add(node);
    return box;
  }

  // Returns the size along the file's own axes, or null when there is nothing with extent.
  function show(object, up, initialView = 'iso', units = '') {
    clear();
    object.updateMatrixWorld(true);
    let box = visibleBounds(object);
    if (box.isEmpty()) box = new THREE.Box3().setFromObject(object, true);
    if (box.isEmpty() || ![...box.min, ...box.max].every(Number.isFinite)) return null;
    const size = box.getSize(new THREE.Vector3());
    zUp = up === 'z';
    if (!object.userData.ownEdges) outline(object);
    holder = new THREE.Group();
    holder.add(object);
    if (zUp) holder.rotation.x = -Math.PI / 2;
    scene.add(holder);
    holder.updateMatrixWorld(true);
    bounds = visibleBounds(holder);
    if (bounds.isEmpty()) bounds = new THREE.Box3().setFromObject(holder, true);
    sphere = bounds.getBoundingSphere(new THREE.Sphere());
    unitsShown = units;
    paint();
    buildGrid();
    fit(initialView);
    seeThrough();
    showGrid();
    return size;
  }

  // File axes (as listed under dimensions) to view axes: [view component, sign].
  const axisMap = (axis) => (zUp ? [[0, 1], [2, -1], [1, 1]] : [[0, 1], [1, 1], [2, 1]])[axis];
  const toFile = (v) => (zUp ? [v.x, -v.z, v.y] : [v.x, v.y, v.z]);

  // options: { axis: 0|1|2, fraction: 0..1, flip } or null. Returns the cut position from the low end.
  function section(options) {
    clip = null;
    let distance = null;
    if (options && bounds) {
      const [a, sign] = axisMap(options.axis);
      const ends = [bounds.min.getComponent(a) * sign, bounds.max.getComponent(a) * sign];
      const low = Math.min(...ends);
      const high = Math.max(...ends);
      const margin = (high - low) * 1e-4;
      const at = low - margin + (high - low + 2 * margin) * options.fraction;
      const keep = options.flip ? 1 : -1;
      clip = new THREE.Plane(new THREE.Vector3().setComponent(a, sign * keep), -keep * at);
      distance = (high - low) * options.fraction;
    }
    for (const m of modelMaterials()) { m.clippingPlanes = clip ? [clip] : null; m.needsUpdate = true; }
    render();
    return distance;
  }

  const shown = (node) => { for (let n = node; n; n = n.parent) if (!n.visible) return false; return true; };

  function toScreen(point) {
    const p = point.clone().project(camera);
    const { width, height } = renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height);
  }

  // Corners of the thing that was hit, in view space.
  function corners(hit) {
    const { object, face, index, instanceId } = hit;
    const position = object.geometry.getAttribute('position');
    const lookup = (i) => (object.geometry.index ? object.geometry.index.getX(i) : i);
    let ids = [];
    if (face) ids = [face.a, face.b, face.c];
    else if (index !== undefined) ids = object.isPoints ? [index] : [lookup(index), lookup(index + 1)];
    const matrix = object.matrixWorld.clone();
    if (object.isInstancedMesh) { const m = new THREE.Matrix4(); object.getMatrixAt(instanceId, m); matrix.multiply(m); }
    return ids.filter((i) => i < position.count).map((i) => {
      const v = new THREE.Vector3().fromBufferAttribute(position, i);
      if (object.isMesh) object.getVertexPosition(i, v);
      return v.applyMatrix4(matrix);
    });
  }

  const raycaster = new THREE.Raycaster();

  // What is under the pointer: { point, object, snapped } or null. Coordinates are page coordinates.
  function pick(clientX, clientY) {
    if (!holder) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    const cursor = new THREE.Vector2(clientX - rect.left, clientY - rect.top);
    raycaster.setFromCamera(new THREE.Vector2((cursor.x / rect.width) * 2 - 1, 1 - (cursor.y / rect.height) * 2), camera);
    const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.position.distanceTo(controls.target)) / rect.height;
    raycaster.params.Line.threshold = perPixel * 6;
    raycaster.params.Points.threshold = perPixel * 8;
    // Of everything under the pointer down to the first surface, take whichever has the nearest corner.
    let result = null;
    let closest = Infinity;
    let limit = Infinity;
    for (const hit of raycaster.intersectObject(holder, true)) {
      if (hit.distance > limit) break;
      const { object } = hit;
      if (!object.geometry || object.isSprite || object.userData.isText || !shown(object)) continue;
      if (clip && clip.distanceToPoint(hit.point) < -perPixel) continue;
      const found = corners(hit);
      let point = hit.point.clone();
      // A line's reported point is on the pointer ray; bring it onto the line itself.
      if (object.isLine) {
        if (found.length < 2) continue;
        point = new THREE.Line3(found[0], found[1]).closestPointToPoint(hit.point, true, new THREE.Vector3());
        if (toScreen(point).distanceTo(cursor) > SNAP_PIXELS) continue;
      }
      let snapped = false;
      let score = SNAP_PIXELS + 1;
      for (const corner of found) {
        const d = toScreen(corner).distanceTo(cursor);
        if (d <= SNAP_PIXELS && d < score && (!clip || clip.distanceToPoint(corner) >= -perPixel)) { score = d; point = corner; snapped = true; }
      }
      if (object.isPoints && !snapped) continue;
      if (score < closest) { closest = score; result = { point, object, snapped }; }
      if (object.isMesh) limit = Math.min(limit, hit.distance + perPixel * 6);
    }
    return result;
  }

  // Outlines the given objects, or removes the outline.
  function select(objects) {
    if (selection) dispose(selection);
    selection = null;
    if (objects?.length) {
      const box = new THREE.Box3();
      for (const o of objects) box.union(new THREE.Box3().setFromObject(o, true));
      if (!box.isEmpty()) {
        selection = new THREE.Box3Helper(box, 0xff7a1a);
        selection.material.toneMapped = false;
        selection.material.depthTest = false;
        selection.renderOrder = 5;
        overlay.add(selection);
      }
    }
    render();
  }

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    sizeLabels(grid, camera, h);
    sizeLabels(overlay, camera, h);
    render();
  }).observe(container);

  return {
    show, fit, clear, setTheme, seeThrough, showGrid, section, pick, select, render, toFile, toScreen, renderer,
    addOverlay: (object) => { overlay.add(object); sizeLabels(overlay, camera, container.clientHeight); render(); },
    removeOverlay: (object) => { dispose(object); render(); },
  };
}
