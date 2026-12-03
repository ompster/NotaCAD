// The two looks. The page is themed by CSS; these are the colours drawn inside the 3D view.
export const THEMES = {
  studio: { name: 'Studio', gridFaint: 0xd7dde7, gridStrong: 0xaeb8c7, halo: '#f3f5f9', x: '#c63a31', y: '#23803a', z: '#2459c4', ink: 0x1f2937, solid: 0xdedbd4, edge: 0x3d4656, maxBrightness: 0.45, shadow: 0.32 },
  blueprint: { name: 'Blueprint', gridFaint: 0x1b4272, gridStrong: 0x35639c, halo: '#0b2c58', x: '#ffd166', y: '#7ef0c0', z: '#ff9ecb', ink: 0xe5f1ff, solid: 0x2f66a8, edge: 0xd9ecff, maxBrightness: 1, shadow: 0 },
};

let current = 'studio';
export const palette = () => THEMES[current];
export const themeName = () => current;
export function setThemeName(name) {
  current = THEMES[name] ? name : 'studio';
  document.documentElement.dataset.theme = current;
}
