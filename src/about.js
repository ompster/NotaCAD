// The About box. The licences roll by like film credits; touching them hands control to the reader.
import { dataBytes } from './util.js';

const PIXELS_PER_SECOND = 28;

export function createAbout() {
  const $ = (id) => document.getElementById(id);
  const dialog = $('about-dialog');
  const text = $('about-text');
  const button = $('about-roll');
  let rolling = false;
  let hovering = false;
  let frame = 0;
  let last = 0;
  let position = 0;

  function setRolling(on) {
    rolling = on;
    position = text.scrollTop;
    button.textContent = on ? 'Pause' : 'Scroll';
    button.setAttribute('aria-pressed', on);
  }

  function step(now) {
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (rolling && !hovering) {
      position += elapsed * PIXELS_PER_SECOND;
      text.scrollTop = position;
      if (text.scrollTop + text.clientHeight >= text.scrollHeight - 1) setRolling(false);
    } else position = text.scrollTop;
    frame = requestAnimationFrame(step);
  }

  function open() {
    text.textContent ||= new TextDecoder().decode(dataBytes('licences'));
    dialog.showModal();
    text.scrollTop = 0;
    hovering = false;
    setRolling(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  text.addEventListener('pointerenter', () => { hovering = true; });
  text.addEventListener('pointerleave', () => { hovering = false; });
  // Scrolling or pressing inside the text means someone is reading it.
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) text.addEventListener(type, () => setRolling(false), { passive: true });
  button.addEventListener('click', () => {
    if (!rolling && text.scrollTop + text.clientHeight >= text.scrollHeight - 1) text.scrollTop = 0;
    setRolling(!rolling);
  });
  dialog.addEventListener('close', () => cancelAnimationFrame(frame));
  $('about-close').addEventListener('click', () => dialog.close());
  $('about').addEventListener('click', open);
}
