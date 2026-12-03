// Cuts the master logo (assets/notacad-logo.png) into the pieces the viewer uses.
// Run again only when the logo changes: node scripts/make-logo.mjs  (uses installed Chrome)
import { chromium } from 'playwright-core';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const pieces = await page.evaluate(async (data) => {
  const image = new Image();
  image.src = `data:image/png;base64,${data}`;
  await image.decode();
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const full = canvas(image.width, image.height);
  const g = full.getContext('2d');
  g.drawImage(image, 0, 0);
  const pixels = g.getImageData(0, 0, full.width, full.height);
  const p = pixels.data;
  // White to transparency, taking the white back out of the soft edges.
  for (let i = 0; i < p.length; i += 4) {
    const a = Math.min(1, Math.max(0, (250 - Math.min(p[i], p[i + 1], p[i + 2])) / 80)) * (p[i + 3] / 255);
    if (a > 0) for (let k = 0; k < 3; k++) p[i + k] = Math.max(0, Math.min(255, (p[i + k] - 255 * (1 - a)) / a));
    p[i + 3] = a < 0.04 ? 0 : Math.round(a * 255);
  }
  g.putImageData(pixels, 0, 0);

  const bounds = (fromX, toX) => {
    let [x0, y0, x1, y1] = [1e9, 1e9, -1, -1];
    for (let y = 0; y < full.height; y++) for (let x = fromX; x < toX; x++) {
      if (p[(y * full.width + x) * 4 + 3] > 128) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
    return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  };
  const all = bounds(0, full.width);
  // The mark ends where the first clear gap between columns begins.
  const used = (x) => { for (let y = all[1]; y < all[1] + all[3]; y++) if (p[(y * full.width + x) * 4 + 3] > 128) return true; return false; };
  let end = all[0];
  for (let x = all[0] + 100; x < full.width; x++) if (!used(x) && !used(x + 1) && !used(x + 2) && !used(x + 3)) { end = x; break; }
  const mark = bounds(all[0], end);

  const cut = ([x, y, w, h], height) => {
    const out = canvas(Math.round((w / h) * height), height);
    const o = out.getContext('2d');
    o.imageSmoothingQuality = 'high';
    o.drawImage(full, x, y, w, h, 0, 0, out.width, out.height);
    return out;
  };
  // On the dark theme the navy lettering turns to the theme's ink; the blues are left alone.
  const forDark = (source) => {
    const out = canvas(source.width, source.height);
    const o = out.getContext('2d');
    o.drawImage(source, 0, 0);
    const d = o.getImageData(0, 0, out.width, out.height);
    for (let i = 0; i < d.data.length; i += 4) if (d.data[i] < 90 && d.data[i + 1] < 100 && d.data[i + 2] < 130) d.data.set([0xe5, 0xf1, 0xff], i);
    o.putImageData(d, 0, 0);
    return out;
  };
  const square = ([x, y, w, h], size, margin) => {
    const out = canvas(size, size);
    const o = out.getContext('2d');
    o.imageSmoothingQuality = 'high';
    const scale = (size * (1 - 2 * margin)) / Math.max(w, h);
    o.drawImage(full, x, y, w, h, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
    return out;
  };
  // Small sizes keep only the N, without the fine dimension lines around it.
  const inner = [mark[0] + mark[2] * 0.17, mark[1], mark[2] * 0.78, mark[3] * 0.8];
  const logo = cut(all, 150);
  const out = {
    'logo.png': logo, 'logo-dark.png': forDark(logo),
    'favicon.png': square(inner, 64, 0.02), 'app-icon.png': square(mark, 1024, 0.08), 'icon-512.png': square(mark, 512, 0.06),
  };
  // Windows icon sizes: the fine dimension lines turn to mush when small, so those show just the N.
  for (const n of [16, 20, 24, 32, 40, 48]) out[`ico-${n}`] = square(inner, n, 0.02);
  for (const n of [64, 128, 256]) out[`ico-${n}`] = square(mark, n, 0.04);
  return Object.fromEntries(Object.entries(out).map(([name, c]) => [name, [c.toDataURL('image/png').split(',')[1], c.width, c.height]]));
}, readFileSync(join(assets, 'notacad-logo.png')).toString('base64'));
const icons = [];
for (const [name, [data, w, h]] of Object.entries(pieces)) {
  if (name.startsWith('ico-')) { icons.push([w, Buffer.from(data, 'base64')]); continue; }
  writeFileSync(join(assets, name), Buffer.from(data, 'base64'));
  console.log(`${name} ${w}x${h} ${Math.round((data.length * 0.75) / 1024)} KB`);
}
// An .ico file is a small directory followed by the PNG images.
const header = Buffer.alloc(6 + icons.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icons.length, 4);
let offset = header.length;
icons.forEach(([size, image], i) => {
  const at = 6 + i * 16;
  header.writeUInt8(size % 256, at);
  header.writeUInt8(size % 256, at + 1);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(32, at + 6);
  header.writeUInt32LE(image.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += image.length;
});
const desktopIcons = join(assets, '..', 'desktop', 'icons');
mkdirSync(desktopIcons, { recursive: true });
writeFileSync(join(desktopIcons, 'icon.ico'), Buffer.concat([header, ...icons.map(([, image]) => image)]));
copyFileSync(join(assets, 'icon-512.png'), join(desktopIcons, 'icon.png'));
await browser.close();
