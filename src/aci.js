// AutoCAD colour index to RGB.
const BASE = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
const GREYS = [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff];
const VALUE = [1, 1, 0.65, 0.65, 0.5, 0.5, 0.3, 0.3, 0.15, 0.15];

export function aciColor(index) {
  const i = Math.abs(index);
  if (i >= 1 && i <= 9) return BASE[i];
  if (i >= 250 && i <= 255) return GREYS[i - 250];
  if (i < 10 || i > 249) return undefined;
  const hue = Math.floor((i - 10) / 10) * 15;
  const v = VALUE[i % 10];
  const s = i % 2 ? 0.5 : 1;
  const channel = (n) => { const k = (n + hue / 60) % 6; return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return (channel(5) << 16) | (channel(3) << 8) | channel(1);
}
