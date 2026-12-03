// Scroll effects for the website. The page reads fully without them.
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  document.documentElement.classList.add('js');

  // Fade and lift things as they arrive.
  const arrive = new IntersectionObserver((list) => {
    for (const e of list) if (e.isIntersecting) { e.target.classList.add('in'); arrive.unobserve(e.target); }
  }, { threshold: 0.12 });
  for (const el of document.querySelectorAll('.rise')) arrive.observe(el);

  // Looping clips play only while on screen. With reduced motion the visitor starts them.
  const watch = new IntersectionObserver((list) => {
    for (const e of list) { if (e.isIntersecting) e.target.play().catch(() => {}); else e.target.pause(); }
  }, { threshold: 0.2 });
  for (const v of document.querySelectorAll('video[data-loop]')) {
    v.muted = true;
    if (calm) v.controls = true; else watch.observe(v);
  }

  // The walk-through: scrolling picks the step and moves its clip. Clips are held in memory so any frame shows at once.
  const walk = document.querySelector('.walk');
  const clips = [...walk.querySelectorAll('video')];
  const steps = [...walk.querySelectorAll('.step')];
  const bar = walk.querySelector('.bar');
  for (const v of clips) {
    v.muted = true;
    const src = v.dataset.scrub;
    const direct = () => { v.preload = 'auto'; v.src = src; };
    if (location.protocol === 'file:') { direct(); continue; }
    fetch(src).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then((b) => { v.preload = 'auto'; v.src = URL.createObjectURL(b); }).catch(direct);
  }
  const tick = () => {
    const r = walk.getBoundingClientRect();
    const p = clamp(-r.top / Math.max(1, r.height - innerHeight));
    const at = Math.min(clips.length - 1, Math.floor(p * clips.length));
    clips.forEach((v, i) => v.classList.toggle('on', i === at));
    steps.forEach((s, i) => s.classList.toggle('on', i === at));
    const video = clips[at];
    if (video.duration && !video.seeking) {
      const t = clamp(p * clips.length - at) * (video.duration - 0.05);
      if (Math.abs(video.currentTime - t) > 0.02) video.currentTime = t;
    }
    bar.style.transform = `scaleX(${p})`;
    requestAnimationFrame(tick);
  };
  tick();
})();
