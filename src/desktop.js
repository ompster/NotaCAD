// Only does something inside the Windows app: opens the file NotaCAD was started with.
import { invoke } from '@tauri-apps/api/core';

export async function openLaunchFile(open) {
  if (!window.__TAURI_INTERNALS__) return;
  const name = await invoke('launch_name');
  if (!name) return;
  let bytes;
  try { bytes = await invoke('launch_bytes'); } catch (err) {
    console.error(err);
    // An unreadable path goes through the normal error screen.
    open([{ name, size: 0, stream: () => { throw new Error(String(err)); } }]);
    return;
  }
  open([new File([bytes], name)]);
}
