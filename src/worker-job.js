// Starts a throwaway worker for one decode job, so memory is released afterwards.
import { dataBytes, UserError } from './util.js';

let active = null;

export function cancelJob() {
  if (!active) return;
  active.worker.terminate();
  active.reject(new UserError('Cancelled.'));
  active = null;
}

export function runJob(message, wasmId, onProgress) {
  cancelJob();
  const source = new TextDecoder().decode(dataBytes('worker-js'));
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  return new Promise((resolve, reject) => {
    active = { worker, reject };
    const finish = (fn, value) => {
      worker.terminate();
      URL.revokeObjectURL(url);
      active = null;
      fn(value);
    };
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.text, data.fraction);
      else if (data.type === 'done') finish(resolve, data);
      else finish(reject, new UserError(data.message));
    };
    worker.onerror = (event) => finish(reject, new UserError(`The decoder stopped unexpectedly, possibly out of memory. ${event.message ?? ''}`));
    const wasm = dataBytes(wasmId).buffer;
    worker.postMessage({ ...message, wasm }, [wasm, message.bytes.buffer]);
  });
}
