// Lets the browser draw the current progress before a long stretch of work.
export const nextPaint = () => new Promise((resolve) => setTimeout(resolve, 40));

export class UserError extends Error {}

export function dataBytes(id) {
  const el = document.getElementById(id);
  if (!el) throw new UserError('This build does not include the component needed for this file.');
  const binary = atob(el.textContent.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export const extensionOf = (name) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

export const asText = (bytes) => new TextDecoder('utf-8', { fatal: false }).decode(bytes);

export const countBy = (items) => items.reduce((acc, k) => acc.set(k, (acc.get(k) ?? 0) + 1), new Map());

export const listCounts = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x ${n}`).join(', ');
