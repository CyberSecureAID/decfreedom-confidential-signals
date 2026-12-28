// Ambient backdrop: two of DecFreedom's own chain renders, far behind the interface,
// very faint and soft, in perpetual slow motion. Pure CSS transforms (compositor only),
// so it costs nothing. Disabled for users who ask for reduced motion.
export function mountBackdrop(): void {
  if (document.querySelector('.backdrop')) return;
  const base = import.meta.env.BASE_URL;
  const wrap = document.createElement('div');
  wrap.className = 'backdrop';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `
    <div class="bd-ring" style="background-image:url(${base}bg-ring.webp)"></div>
    <div class="bd-chain"><div class="bd-chain-in" style="background-image:url(${base}bg-chain.webp)"></div></div>`;
  document.body.prepend(wrap);
}
