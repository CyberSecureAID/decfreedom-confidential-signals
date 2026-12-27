// Candlestick mini chart per signal (16:9). Market candles come from Binance public market data
// (data-api.binance.vision, no key, no geo-block) for pairs that mirror a spot market; pairs without a
// market (DEMO) build candles from the prices recorded by pokes. Levels are drawn only when the viewer
// has decrypted them. Interactive: hover shows a crosshair and OHLC.
import { t } from './i18n';

export type Candle = { t: number; o: number; h: number; l: number; c: number };
export type Levels = { entry: number; stop: number; target: number } | undefined;

const SYMBOLS: Record<string, string> = { BNB: 'BNBUSDT', BTC: 'BTCUSDT', ETH: 'ETHUSDT', SOL: 'SOLUSDT' };
const GECKO: Record<string, string> = { BNB: 'binancecoin', BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana' };
export type Source = 'market' | 'gecko' | 'pokes' | 'none';
const sources = new Map<string, Source>();
export const sourceOfChart = (pair: string) => sources.get(pair.split('/')[0]) ?? 'none';
export let lastChartError = '';
const symOf = (pair: string) => SYMBOLS[pair.split('/')[0]];
const cache = new Map<string, { at: number; candles: Candle[]; loading: boolean }>();
const listeners = new Set<() => void>();
export const onChartData = (fn: () => void) => { listeners.add(fn); };
export const hasMarket = (pair: string) => !!symOf(pair);

function intervalFor(spanSec: number): [string, number] {
  if (spanSec <= 6 * 3600) return ['5m', 300];
  if (spanSec <= 30 * 3600) return ['15m', 900];
  if (spanSec <= 5 * 86400) return ['1h', 3600];
  return ['4h', 14400];
}

/** Candles for a pair over [from, to]; triggers a background fetch the first time. */
export function candlesFor(pair: string, from: number, to: number, fallback: [number, number][]): Candle[] {
  const sym = symOf(pair);
  if (!sym) return fromPoints(fallback);
  const now = Math.floor(Date.now() / 1000);
  const end = Math.min(to, now);
  const [iv, sec] = intervalFor(end - from);
  const key = `${sym}:${iv}:${Math.floor(from / sec)}`;
  const c = cache.get(key);
  if (c && (c.loading || Date.now() - c.at < 60_000)) return c.candles;
  cache.set(key, { at: Date.now(), candles: c?.candles ?? [], loading: true });
  const start = (from - 12 * sec) * 1000;
  const base = pair.split('/')[0];
  const done = (candles: Candle[], src: Source) => { cache.set(key, { at: Date.now(), candles, loading: false }); sources.set(base, src); listeners.forEach((f) => f()); };
  fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${iv}&startTime=${start}&endTime=${(end + sec) * 1000}&limit=500`)
    .then((r) => { if (!r.ok) throw new Error(`binance ${r.status}`); return r.json(); })
    .then((rows: unknown) => done((rows as [number, string, string, string, string][]).map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4] })), 'market'))
    .catch((e1) => {
      lastChartError = String(e1?.message ?? e1);
      // Fallback: CoinGecko OHLC (30-min candles over the last day, CORS-enabled)
      const days = (end - from) > 86400 ? 7 : 1;
      return fetch(`https://api.coingecko.com/api/v3/coins/${GECKO[base]}/ohlc?vs_currency=usd&days=${days}`)
        .then((r) => { if (!r.ok) throw new Error(`coingecko ${r.status}`); return r.json(); })
        .then((rows: unknown) => done((rows as [number, number, number, number, number][]).map((k) => ({ t: Math.floor(k[0] / 1000), o: k[1], h: k[2], l: k[3], c: k[4] })), 'gecko'))
        .catch((e2) => { lastChartError += ' · ' + String(e2?.message ?? e2); done(fromPoints(fallback), fallback.length >= 2 ? 'pokes' : 'none'); });
    });
  return c?.candles ?? fromPoints(fallback);
}

function fromPoints(pts: [number, number][]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = i ? pts[i - 1][1] : pts[i][1];
    out.push({ t: pts[i][0], o: prev, c: pts[i][1], h: Math.max(prev, pts[i][1]), l: Math.min(prev, pts[i][1]) });
  }
  return out;
}

export const fmtP = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v >= 1000 ? 0 : v >= 10 ? 2 : 4 });
const fmtT = (ts: number, long = false) => new Date(ts * 1000).toLocaleString('en-GB', long ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false } : { hour: '2-digit', minute: '2-digit', hour12: false });

// Geometry shared by the renderer and the hover handler.
export type Geo = { W: number; H: number; L: number; R: number; T: number; B: number; x0: number; x1: number; lo: number; hi: number; candles: Candle[]; levels: Levels };
const geos = new Map<string, Geo>();
export const geoOf = (id: string) => geos.get(id);

export function chartSVG(id: string, candles: Candle[], levels: Levels, isLong: boolean, publishedAt: number, expiresAt: number, lastPrice: number, srcLabel = ''): string {
  const W = 360, H = 202, L = 8, R = 62, T = 10, B = 20;
  if (candles.length < 2) {
    return `<svg class="mini" viewBox="0 0 ${W} ${H}"><text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="ch-note">${t('Settlement price')} ${fmtP(lastPrice)}</text></svg>`;
  }
  const now = Math.floor(Date.now() / 1000);
  const step = Math.max(1, candles[1].t - candles[0].t);
  const x0 = Math.min(candles[0].t, publishedAt);
  const x1 = Math.max(candles[candles.length - 1].t, Math.min(expiresAt, now)) + step;
  let lo = Math.min(...candles.map((c) => c.l)), hi = Math.max(...candles.map((c) => c.h));
  if (levels) { lo = Math.min(lo, levels.stop, levels.target, levels.entry); hi = Math.max(hi, levels.stop, levels.target, levels.entry); }
  const pad = (hi - lo) * 0.1 || lo * 0.01; lo -= pad; hi += pad;
  const geo: Geo = { W, H, L, R, T, B, x0, x1, lo, hi, candles, levels };
  geos.set(id, geo);
  const X = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const Y = (y: number) => T + (1 - (y - lo) / (hi - lo || 1)) * (H - T - B);
  const cw = Math.max(2, Math.min(9, (X(x0 + step) - X(x0)) * 0.65));

  const ticks = [0, 1 / 3, 2 / 3, 1].map((f) => lo + f * (hi - lo));
  const yAxis = ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="grid"/><text x="${W - R + 5}" y="${(Y(v) + 3.2).toFixed(1)}" class="ax">${fmtP(v)}</text>`).join('');
  const tl = [0.04, 0.36, 0.68, 0.96].map((f) => { const ts = x0 + f * (x1 - x0); return `<text x="${X(ts).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ax">${fmtT(ts)}</text>`; }).join('');

  const body = candles.map((c) => {
    const up = c.c >= c.o, x = X(c.t + step / 2), yo = Y(c.o), yc = Y(c.c);
    return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Y(c.h).toFixed(1)}" y2="${Y(c.l).toFixed(1)}" class="wick ${up ? 'up' : 'dn'}"/><rect x="${(x - cw / 2).toFixed(1)}" y="${Math.min(yo, yc).toFixed(1)}" width="${cw.toFixed(1)}" height="${Math.max(1, Math.abs(yo - yc)).toFixed(1)}" class="body ${up ? 'up' : 'dn'}"/>`;
  }).join('');

  const px = X(publishedAt);
  const level = (v: number, cls: string, label: string) => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="lv-${cls}"/><rect x="${W - R + 2}" y="${(Y(v) - 7).toFixed(1)}" width="${R - 4}" height="14" rx="3" class="lv-bg ${cls}"/><text x="${W - R + 5}" y="${(Y(v) + 3.2).toFixed(1)}" class="lv-t ${cls}">${label} ${fmtP(v)}</text>`;
  const zones = levels
    ? `<rect x="${px.toFixed(1)}" width="${Math.max(0, W - R - px).toFixed(1)}" y="${Y(Math.max(levels.entry, levels.target)).toFixed(1)}" height="${Math.abs(Y(levels.entry) - Y(levels.target)).toFixed(1)}" class="z-win"/>
       <rect x="${px.toFixed(1)}" width="${Math.max(0, W - R - px).toFixed(1)}" y="${Y(Math.max(levels.entry, levels.stop)).toFixed(1)}" height="${Math.abs(Y(levels.entry) - Y(levels.stop)).toFixed(1)}" class="z-loss"/>`
    : '';
  const last = candles[candles.length - 1].c;
  return `<svg class="mini" viewBox="0 0 ${W} ${H}" data-chart="${id}" role="img">
    ${yAxis}${tl}
    ${zones}
    ${body}
    <line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${T}" y2="${H - B}" class="pub"/>
    <text x="${(px > W - R - 90 ? px - 3 : px + 3).toFixed(1)}" y="${H - B - 4}" text-anchor="${px > W - R - 90 ? 'end' : 'start'}" class="pub-t">${t('Published')} · ${isLong ? t('LONG') : t('SHORT')}</text>
    ${levels ? level(levels.target, 'tg', 'T') + level(levels.entry, 'en', 'E') + level(levels.stop, 'st', 'S') : `<rect x="${W - R + 2}" y="${(Y(last) - 7).toFixed(1)}" width="${R - 4}" height="14" rx="3" class="lv-bg now"/><text x="${W - R + 5}" y="${(Y(last) + 3.2).toFixed(1)}" class="lv-t now">${fmtP(last)}</text>`}
    ${srcLabel ? `<text x="${W - R - 3}" y="${T + 9}" text-anchor="end" class="ch-note">${srcLabel}</text>` : ''}
    <g class="hover" style="display:none"><line class="xh" y1="${T}" y2="${H - B}"/><line class="yh" x1="${L}" x2="${W - R}"/><rect class="tip-bg" rx="4"/><text class="tip"></text></g>
  </svg>`;
}

/** Wires crosshair + OHLC tooltip on every chart currently in the DOM. */
export function bindCharts() {
  document.querySelectorAll<SVGSVGElement>('svg[data-chart]').forEach((svg) => {
    const g = geoOf(svg.dataset.chart!);
    if (!g) return;
    const hover = svg.querySelector('.hover') as SVGGElement;
    const xh = svg.querySelector('.xh') as SVGLineElement, yh = svg.querySelector('.yh') as SVGLineElement;
    const tip = svg.querySelector('.tip') as SVGTextElement, bg = svg.querySelector('.tip-bg') as SVGRectElement;
    const toSvg = (ev: PointerEvent) => { const r = svg.getBoundingClientRect(); return [((ev.clientX - r.left) / r.width) * g.W, ((ev.clientY - r.top) / r.height) * g.H]; };
    svg.onpointermove = (ev) => {
      const [mx, my] = toSvg(ev);
      if (mx < g.L || mx > g.W - g.R || my < g.T || my > g.H - g.B) { hover.style.display = 'none'; return; }
      const ts = g.x0 + ((mx - g.L) / (g.W - g.L - g.R)) * (g.x1 - g.x0);
      let c = g.candles[0];
      for (const k of g.candles) if (k.t <= ts) c = k;
      const price = g.lo + (1 - (my - g.T) / (g.H - g.T - g.B)) * (g.hi - g.lo);
      hover.style.display = '';
      xh.setAttribute('x1', String(mx)); xh.setAttribute('x2', String(mx));
      yh.setAttribute('y1', String(my)); yh.setAttribute('y2', String(my));
      const txt = `${fmtT(c.t, true)}  O ${fmtP(c.o)}  H ${fmtP(c.h)}  L ${fmtP(c.l)}  C ${fmtP(c.c)}  ·  ${fmtP(price)}`;
      tip.textContent = txt;
      const w = Math.min(g.W - g.R - g.L - 4, txt.length * 5.1 + 10);
      const tx = Math.min(Math.max(mx + 8, g.L + 2), g.W - g.R - w - 2);
      const ty = my < g.T + 30 ? my + 14 : my - 22;
      tip.setAttribute('x', String(tx + 5)); tip.setAttribute('y', String(ty + 11));
      bg.setAttribute('x', String(tx)); bg.setAttribute('y', String(ty)); bg.setAttribute('width', String(w)); bg.setAttribute('height', '16');
    };
    svg.onpointerleave = () => { hover.style.display = 'none'; };
  });
}
