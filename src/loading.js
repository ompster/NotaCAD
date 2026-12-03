// The progress panel shown over the 3D view while the page starts and while a file loads.
export function createLoading() {
  const $ = (id) => document.getElementById(id);
  let timer = null;
  let started = 0;
  let percent = null;

  const detail = () => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    const parts = [percent === null ? null : `${percent}%`, seconds ? `${seconds} s elapsed` : null];
    $('loading-detail').textContent = parts.filter(Boolean).join(', ');
  };

  function update(text, fraction) {
    $('loading-stage').textContent = text;
    const known = Number.isFinite(fraction);
    percent = known ? Math.round(Math.min(1, Math.max(0, fraction)) * 100) : null;
    $('loading-bar').classList.toggle('busy', !known);
    $('loading-fill').style.transform = known ? `scaleX(${percent / 100})` : '';
    if (known) $('loading-bar').setAttribute('aria-valuenow', percent);
    else $('loading-bar').removeAttribute('aria-valuenow');
    detail();
  }

  function start(name) {
    clearInterval(timer);
    started = performance.now();
    timer = setInterval(detail, 500);
    $('loading-name').textContent = name;
    $('loading').hidden = false;
  }

  function stop() {
    clearInterval(timer);
    $('loading').hidden = true;
  }

  return { start, update, stop };
}
