// A floor grid with labelled rulers. Distances are measured from the model's lowest corner.
import * as THREE from 'three';
import { palette } from './theme.js';

const LABEL_PIXELS = 15;

// 1, 2 or 5 times a power of ten, giving roughly ten squares across the model.
export function niceStep(length) {
  const raw = length / 10;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * power).find((v) => v >= raw);
}

const format = (v) => Number(v.toPrecision(12)).toLocaleString(undefined, { maximumFractionDigits: 6 });

// background draws the text on a solid pill; otherwise it gets a halo in the backdrop colour.
export function label(text, color, background) {
  const ratio = 3;
  const canvas = document.createElement('canvas');
  const font = `600 ${LABEL_PIXELS * 0.82 * ratio}px "Segoe UI", Arial, sans-serif`;
  let g = canvas.getContext('2d');
  g.font = font;
  canvas.width = Math.ceil(g.measureText(text).width) + 6 * ratio;
  canvas.height = LABEL_PIXELS * ratio;
  g = canvas.getContext('2d');
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (background) {
    g.fillStyle = background;
    g.beginPath();
    g.roundRect(0, 0, canvas.width, canvas.height, canvas.height / 2);
    g.fill();
  } else {
    g.lineWidth = 2.5 * ratio;
    g.strokeStyle = palette().halo;
    g.strokeText(text, canvas.width / 2, canvas.height / 2);
  }
  g.fillStyle = color;
  g.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }));
  sprite.userData.pixels = [canvas.width / ratio, canvas.height / ratio];
  sprite.renderOrder = 10;
  return sprite;
}

function lines(points, color) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, toneMapped: false }));
}

// box is in view space (Y up). zUp tells which way the file's second axis runs.
export function createGrid(box, zUp, units) {
  const size = box.getSize(new THREE.Vector3());
  const longest = Math.max(size.x, size.y, size.z);
  if (!(longest > 0)) return null;
  const step = niceStep(longest);
  const minor = step / 5;
  const count = (length) => Math.max(1, Math.ceil(length / step - 1e-6));
  const [nx, nz, ny] = [count(size.x), count(size.z), count(size.y)];
  const [width, depth] = [nx * step, nz * step];
  const x0 = box.min.x;
  // The depth ruler starts at the file's low end: the front for Z-up files, the back for Y-up.
  const z0 = zUp ? box.max.z : box.min.z;
  const towards = zUp ? -1 : 1;
  const y = box.min.y - longest * 0.0015;
  const at = (u, v, h = y) => new THREE.Vector3(x0 + u, h, z0 + towards * v);

  const faint = [];
  const strong = [];
  for (let i = -5; i <= nx * 5 + 5; i++) (i % 5 ? faint : strong).push(at(i * minor, -step), at(i * minor, depth + step));
  for (let i = -5; i <= nz * 5 + 5; i++) (i % 5 ? faint : strong).push(at(-step, i * minor), at(width + step, i * minor));

  const group = new THREE.Group();
  const colors = palette();
  group.add(lines(faint, colors.gridFaint), lines(strong, colors.gridStrong));

  const add = (parent, text, position, color, anchor) => {
    const sprite = label(text, color);
    sprite.position.copy(position);
    sprite.center.set(...anchor);
    parent.add(sprite);
    return sprite;
  };
  const names = zUp ? ['X', 'Y', 'Z'] : ['X', 'Z', 'Y'];
  const unit = units ? ` (${units})` : '';
  const along = [];
  for (let i = 0; i <= nx; i++) along.push(add(group, format(i * step), at(i * step, 0), colors.x, [0.5, 1]));
  along.push(add(group, `${names[0]}${unit}`, at(width + step, 0), colors.x, [0, 1]));
  const across = [];
  for (let i = 0; i <= nz; i++) across.push(add(group, format(i * step), at(0, i * step), colors.y, [1, 0.5]));
  const acrossName = add(group, `${names[1]}${unit}`, at(0, zUp ? depth + step : -step), colors.y, [1, 0]);
  across.push(acrossName);

  // A height ruler, for anything that is not flat. Built at the origin and moved to a corner.
  let height = null;
  if (size.y > step * 0.05) {
    height = new THREE.Group();
    const ticks = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, ny * step, 0)];
    for (let i = 0; i <= ny * 5; i++) ticks.push(new THREE.Vector3(0, i * minor, 0), new THREE.Vector3(-step * (i % 5 ? 0.08 : 0.18), i * minor, 0));
    height.add(lines(ticks, colors.z));
    for (let i = 1; i <= ny; i++) add(height, format(i * step), new THREE.Vector3(-step * 0.22, i * step, 0), colors.z, [1, 0.5]);
    add(height, `${names[2]}${unit}`, new THREE.Vector3(0, ny * step, 0), colors.z, [0.5, -0.3]);
    group.add(height);
  }

  // Rulers move to the edges facing the camera, so the model does not sit on top of them.
  const centre = box.getCenter(new THREE.Vector3());
  const zs = [z0, z0 + towards * depth];
  const [back, front] = [Math.min(...zs), Math.max(...zs)];
  group.userData.place = (camera) => {
    const slack = longest * 1e-3;
    const fromBack = camera.position.z < centre.z - slack;
    const fromRight = camera.position.x > centre.x + slack;
    const rowZ = fromBack ? back - step : front + step;
    const columnX = fromRight ? x0 + width + step : x0 - step;
    for (const s of along) s.position.z = rowZ;
    for (const s of across) { s.position.x = columnX; s.center.x = fromRight ? 0 : 1; }
    if (!height) return;
    // Seen from straight above or below, a height ruler is only clutter.
    const view = camera.position.clone().sub(centre).normalize();
    height.visible = Math.abs(view.y) < 0.97;
    // The height ruler stands on a corner at the side of the outline.
    const onRight = camera.position.x < centre.x - slack;
    height.position.set(onRight ? x0 + width : x0, box.min.y, fromBack ? box.min.z : box.max.z);
    height.children.forEach((child) => {
      if (child.isSprite) { child.position.x = Math.abs(child.position.x) * (onRight ? 1 : -1); if (child.position.x) child.center.x = onRight ? 0 : 1; }
      else child.scale.x = onRight ? -1 : 1;
    });
  };

  group.userData.caption = `Grid squares: ${format(step)}${units ? ` ${units}` : ' units'}, small squares: ${format(minor)}`;
  return group;
}

// Keeps labels the same size on screen whatever the zoom.
export function sizeLabels(group, camera, viewportHeight) {
  const unit = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / (viewportHeight || 1);
  group?.traverse((node) => {
    if (node.isSprite) node.scale.set(node.userData.pixels[0] * unit, node.userData.pixels[1] * unit, 1);
  });
}
