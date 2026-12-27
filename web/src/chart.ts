// 16:9 mini price chart per signal. Real pairs use Binance public klines (data-api.binance.vision,
// no key, no geo-block); the DEMO pair uses the prices recorded by pokes. Levels are drawn only when
// the viewer has decrypted them; nobody else can see where they are.
import { t } from './i18n';

const SYMBOLS: Record<string, string> = { 'BNB/USD': 'BNBUSDT', 'BTC/USD': 'BTCUSDT', 'ETH/USD': 'ETHUSDT', 'SOL/USD': 'SOLUSDT' };
const cache = new Map<string, { at: number; pts: [number, number][] }>();
const listeners = new Set<() => void>();
export const onChartData = (fn: () => void) => { listeners.add(fn); };

export type Levels = { entry: number; stop: number; target: number } | undefined;

export function pointsFor(pair: string, from: number, to: number, fallback: [number, number][]): [number, number][] | undefined {
  const sym = SYMBOLS[pair];
  if (!sym) return fallback.length ? fallback : undefined;
  const key = `${sym}:${Math.floor(from / 900)}`;
  const c = cache.get(key);
  if (c && Date.now() - c.at < 60_000) return c.pts;
  if (!c) {
    cache.set(key, { at: Date.now(), pts: [] });
    const span = Math.max(to, Math.floor(Date.now() / 1000)) - from;
    const iv = span <= 6 * 3600 ? '1m' : span <= 48 * 3600 ? '15m' : '1h';
    const start = (from - 3600) * 1000;
    fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${iv}&startTime=${start}&limit=500`)
      .then((r) => r.json())
      .then((rows: unknown[]) => {
        const pts = (rows as [number, string, string, string, string][]).map((k) => [Math.floor(k[0] / 1000), parseFloat(k[4])] as [number, number]);
        cache.set(key, { at: Date.now(), pts });
        listeners.forEach((f) => f());
      })
      .catch(() => cache.set(key, { at: Date.now(), pts: fallback }));
    return fallback.length ? fallback : undefined;
  }
  return c.pts.length ? c.pts : fallback.length ? fallback : undefined;
}

const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: v >= 1000 ? 0 : v >= 10 ? 2 : 4 });

export function chartSVG(pts: [number, number][] | undefined, levels: Levels, isLong: boolean, publishedAt: number, expiresAt: number, lastPrice: number): string {
  const W = 320, H = 180, L = 6, R = 58, T = 10, B = 18;
  if (!pts || pts.length < 2) {
    return `<svg class="mini" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="ch-note">${t('Current price')} ${fmt(lastPrice)}</text></svg>`;
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (levels) { lo = Math.min(lo, levels.stop, levels.target, levels.entry); hi = Math.max(hi, levels.stop, levels.target, levels.entry); }
  const pad = (hi - lo) * 0.08 || lo * 0.01; lo -= pad; hi += pad;
  const x0 = Math.min(xs[0], publishedAt), x1 = Math.max(xs[xs.length - 1], Math.min(expiresAt, Math.floor(Date.now() / 1000)));
  const X = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const Y = (y: number) => T + (1 - (y - lo) / (hi - lo || 1)) * (H - T - B);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ');
  const area = `${d} L${X(pts[pts.length - 1][0]).toFixed(1)},${H - B} L${X(pts[0][0]).toFixed(1)},${H - B} Z`;
  const px = X(publishedAt);
  const line = (v: number, cls: string, label: string) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="lv-${cls}"/><text x="${W - R + 4}" y="${(Y(v) + 3.5).toFixed(1)}" class="lv-t ${cls}">${label} ${fmt(v)}</text>`;
  const zone = levels
    ? `<rect x="${px.toFixed(1)}" width="${(W - R - px).toFixed(1)}" y="${Y(Math.max(levels.entry, levels.target)).toFixed(1)}" height="${Math.abs(Y(levels.entry) - Y(levels.target)).toFixed(1)}" class="z-win"/>
       <rect x="${px.toFixed(1)}" width="${(W - R - px).toFixed(1)}" y="${Y(Math.max(levels.entry, levels.stop)).toFixed(1)}" height="${Math.abs(Y(levels.entry) - Y(levels.stop)).toFixed(1)}" class="z-loss"/>`
    : '';
  const last = pts[pts.length - 1][1];
  return `<svg class="mini" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img">
    <defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#E8B84B" stop-opacity=".28"/><stop offset="1" stop-color="#E8B84B" stop-opacity="0"/></linearGradient></defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="${L}" x2="${W - R}" y1="${(T + f * (H - T - B)).toFixed(1)}" y2="${(T + f * (H - T - B)).toFixed(1)}" class="grid"/>`).join('')}
    ${zone}
    <path d="${area}" fill="url(#g)"/>
    <path d="${d}" class="px"/>
    <line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${T}" y2="${H - B}" class="pub"/>
    <text x="${(px + 3).toFixed(1)}" y="${H - 6}" class="pub-t">${t('Published')}</text>
    ${levels ? line(levels.target, 'tg', t('Target')) + line(levels.entry, 'en', t('Entry')) + line(levels.stop, 'st', t('Stop')) : `<text x="${W - R + 4}" y="${(Y(last) + 3.5).toFixed(1)}" class="lv-t now">${fmt(last)}</text>`}
    <circle cx="${X(pts[pts.length - 1][0]).toFixed(1)}" cy="${Y(last).toFixed(1)}" r="2.6" class="dot-now"/>
    ${levels ? '' : `<text x="${L + 4}" y="${T + 10}" class="ch-note">${t('FHE-encrypted')} · ${isLong ? t('LONG') : t('SHORT')}</text>`}
  </svg>`;
}
