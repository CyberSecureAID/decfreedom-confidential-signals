// Ambient backdrop: a giant chain of links drifting slowly behind the interface.
// Rendered on a tiny canvas (1/6 of the viewport) and upscaled by CSS, so it is
// soft by construction and costs almost nothing. Pauses when the tab is hidden,
// disabled for users who ask for reduced motion.

const SCALE = 6;          // canvas pixels per screen pixel (lower = sharper, heavier)
const FPS = 14;           // perpetual motion does not need more
const LINKS = 16;         // links on the ring (pitch ≈ 0.66 of a link length)
const SPEED = 0.028;      // radians per second along the ring

type V3 = [number, number, number];

function linkOutline(w: number, h: number, r: number, n: number): [number, number][] {
  // rounded-rectangle outline in the local XY plane, n points per corner arc
  const pts: [number, number][] = [];
  const cx = w / 2 - r, cy = h / 2 - r;
  const corners: [number, number, number][] = [[cx, cy, 0], [-cx, cy, Math.PI / 2], [-cx, -cy, Math.PI], [cx, -cy, Math.PI * 1.5]];
  for (const [x, y, a0] of corners) for (let i = 0; i <= n; i++) {
    const a = a0 + (i / n) * (Math.PI / 2);
    pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  return pts;
}

export function mountBackdrop(): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (document.querySelector('.backdrop')) return;
  const c = document.createElement('canvas');
  c.className = 'backdrop';
  c.setAttribute('aria-hidden', 'true');
  document.body.prepend(c);
  const ctx = c.getContext('2d', { alpha: true })!;

  let W = 0, H = 0;
  const resize = () => {
    W = Math.max(1, Math.round(innerWidth / SCALE));
    H = Math.max(1, Math.round(innerHeight / SCALE));
    c.width = W; c.height = H;
  };
  resize();
  addEventListener('resize', resize, { passive: true });

  const outline = linkOutline(1, 0.56, 0.22, 6);
  let t = 0, last = performance.now(), acc = 0;

  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now; acc += dt;
    if (acc < 1 / FPS) { requestAnimationFrame(frame); return; }
    t += acc * SPEED; acc = 0;

    ctx.clearRect(0, 0, W, H);
    const S = Math.max(W, H);
    const R = S * 0.62;                      // ring radius: bigger than the screen
    const L = S * 0.36;                      // link length
    const cx = W * 0.6, cy = H * 0.68;      // ring centre, low right
    const tiltX = 1.25, tiltZ = 0.28;        // ring orientation
    const f = S * 2.2;                       // focal length

    const proj = (p: V3): [number, number, number] => {
      // rotate around X (tilt) then Z, perspective-project
      let [x, y, z] = p;
      let y1 = y * Math.cos(tiltX) - z * Math.sin(tiltX), z1 = y * Math.sin(tiltX) + z * Math.cos(tiltX);
      let x2 = x * Math.cos(tiltZ) - y1 * Math.sin(tiltZ), y2 = x * Math.sin(tiltZ) + y1 * Math.cos(tiltZ);
      const d = f / (f + z1 + S * 0.6);
      return [cx + x2 * d, cy + y2 * d, d];
    };

    const items: { pts: [number, number][]; d: number }[] = [];
    for (let i = 0; i < LINKS; i++) {
      const a = t + (i / LINKS) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const twist = (i % 2) * Math.PI / 2;    // alternate links are turned 90°
      const pts: [number, number][] = []; let dsum = 0;
      for (const [u, v] of outline) {
        // local frame: tangent along the ring, normal (radial) and binormal (axis)
        const along = u * L, across = v * L;
        const nr = Math.cos(twist) * across, nz = Math.sin(twist) * across;
        const px = (R + nr) * ca - along * sa;
        const py = (R + nr) * sa + along * ca;
        const [sx, sy, d] = proj([px, py, nz]);
        pts.push([sx, sy]); dsum += d;
      }
      items.push({ pts, d: dsum / outline.length });
    }
    items.sort((p, q) => p.d - q.d);       // far links first

    for (const { pts, d } of items) {
      const depth = Math.min(1, Math.max(0, (d - 0.45) / 0.6));
      ctx.beginPath();
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1.2, S * 0.07 * d);
      ctx.strokeStyle = `rgba(232,184,75,${0.025 + depth * 0.095})`;
      ctx.stroke();
      ctx.lineWidth = Math.max(0.6, S * 0.022 * d);
      ctx.strokeStyle = `rgba(255,236,190,${0.012 + depth * 0.05})`;
      ctx.stroke();
    }
    requestAnimationFrame(frame);
  };

  let raf = requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
}
