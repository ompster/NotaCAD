// Point-to-point measuring. Click two points; corners under the pointer are snapped to.
import * as THREE from 'three';
import { label } from './grid.js';

const MARK = 0xff7a1a;

export function createMeasure(viewport) {
  const $ = (id) => document.getElementById(id);
  const canvas = viewport.renderer.domElement;
  let active = false;
  let model = { units: '', note: '', axes: ['X', 'Y', 'Z'] };
  let first = null;
  let hover = null;
  let drawn = [];
  let pending = null;

  const number = (v) => Number(v.toPrecision(7)).toLocaleString(undefined, { maximumFractionDigits: 4 });
  const length = (v) => `${number(v)}${model.units ? ` ${model.units}` : ''}`;

  function marker(point, color) {
    const geometry = new THREE.BufferGeometry().setFromPoints([point]);
    const dot = new THREE.Points(geometry, new THREE.PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false, toneMapped: false }));
    dot.renderOrder = 8;
    return dot;
  }

  const hint = () => {
    $('measure-hint').textContent = !active ? '' : first ? 'Click the second point. Esc cancels.' : 'Click the first point. An orange dot means it has snapped to a corner.';
  };

  function setHover(hit) {
    if (hover) viewport.removeOverlay(hover);
    hover = hit ? marker(hit.point, hit.snapped ? MARK : 0x8b95a7) : null;
    if (hover) viewport.addOverlay(hover);
  }

  function add(a, b) {
    const group = new THREE.Group();
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: MARK, depthTest: false, toneMapped: false }));
    line.renderOrder = 7;
    const distance = a.distanceTo(b);
    const text = label(length(distance), '#1b1206', '#ff9a3d');
    text.position.copy(a).add(b).multiplyScalar(0.5);
    text.center.set(0.5, -0.2);
    group.add(line, marker(a, MARK), marker(b, MARK), text);
    viewport.addOverlay(group);
    drawn.push(group);
    const delta = viewport.toFile(b.clone().sub(a)).map(Math.abs);
    const item = document.createElement('li');
    item.textContent = `${length(distance)} (${model.axes.map((name, i) => `Δ${name} ${number(delta[i])}`).join(', ')})`;
    $('measure-list').append(item);
    $('measure-clear').hidden = false;
  }

  function click(x, y) {
    const hit = viewport.pick(x, y);
    if (!hit) return;
    if (!first) {
      first = { point: hit.point, dot: marker(hit.point, MARK) };
      viewport.addOverlay(first.dot);
    } else {
      viewport.removeOverlay(first.dot);
      add(first.point, hit.point);
      first = null;
    }
    hint();
  }

  canvas.addEventListener('pointermove', (e) => {
    if (!active || e.buttons) return;
    const queued = pending;
    pending = [e.clientX, e.clientY];
    // One pick per frame is plenty, however fast the pointer moves.
    if (!queued) requestAnimationFrame(() => { const at = pending; pending = null; if (active && at) setHover(viewport.pick(...at)); });
  });

  function cancelPoint() {
    if (!first) return false;
    viewport.removeOverlay(first.dot);
    first = null;
    hint();
    return true;
  }

  function clearAll() {
    cancelPoint();
    for (const group of drawn) viewport.removeOverlay(group);
    drawn = [];
    $('measure-list').replaceChildren();
    $('measure-clear').hidden = true;
  }

  function setActive(on) {
    active = on;
    if (!on) { cancelPoint(); setHover(null); }
    canvas.style.cursor = on ? 'crosshair' : '';
    $('measure').hidden = !on && !drawn.length;
    hint();
  }

  $('measure-clear').addEventListener('click', () => { clearAll(); setActive(active); });

  return {
    click, setActive, cancelPoint,
    get active() { return active; },
    // Called for each new file. The viewport has already thrown away the old overlay objects.
    reset(next) {
      first = null;
      hover = null;
      drawn = [];
      $('measure-list').replaceChildren();
      $('measure-clear').hidden = true;
      if (next) model = next;
      $('measure-note').textContent = model.note;
      $('measure').hidden = !active;
      hint();
    },
  };
}
