// The sample files built into the viewer. They open through the same path as a person's own files.
import { dataBytes } from './util.js';

const unpack = async (id) => new Response(new Blob([dataBytes(id)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

export function createSamples(open) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('samples-dialog');
  const list = $('samples-list');
  const index = JSON.parse(document.getElementById('sample-index')?.textContent || '[]');
  const buttons = ['samples', 'empty-samples'].map($);
  if (!index.length) { for (const b of buttons) b.hidden = true; return; }

  index.forEach((sample, n) => {
    const button = document.createElement('button');
    button.type = 'button';
    for (const [className, text] of [['format', sample.format], ['title', sample.title], ['note', sample.note]]) {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = text;
      button.append(span);
    }
    button.addEventListener('click', async () => {
      dialog.close();
      const files = await Promise.all(sample.files.map(async (name, i) => new File([await unpack(`sample-${n}-${i}`)], name)));
      open(files);
    });
    list.append(button);
  });
  for (const b of buttons) b.addEventListener('click', () => dialog.showModal());
  $('samples-close').addEventListener('click', () => dialog.close());
}
