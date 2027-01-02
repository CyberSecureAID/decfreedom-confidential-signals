// Guided tour: dark blurred overlay with a spotlight on the element being explained, a card with the
// explanation, and a dashed curved connector between them. Started only by the user (Help → Tutorial),
// can be left at any step with Exit, and switches tabs as it walks through every section.
import { t, lang, setLang } from './i18n';

export type TourStep = { tab: 'signals' | 'track' | 'analyst' | 'follower' | 'keeper' | 'verify'; sel: string; title: string; body: string };

const STEPS: TourStep[] = [
  { tab: 'signals', sel: '.facts', title: 'The numbers at a glance', body: 'Signals on-chain, analysts, hit rate of the settled signals, and the one that matters: zero levels ever revealed publicly.' },
  { tab: 'signals', sel: '.tabs', title: 'The sections', body: 'Signals (every signal), Track record (analysts and their score), Publish, Follow, Settlement and Verify. The search box filters by coin or analyst.' },
  { tab: 'track', sel: '.an', title: 'An analyst card', body: 'Hit rate counts only settled signals (wins vs losses). Unfilled signals are listed but do not count against anyone. Open the history to see every signal.' },
  { tab: 'track', sel: '.stats-card', title: 'Score over time', body: 'Built from on-chain outcomes only: +1 for each win, −1 for each loss, in the order they were verified. Nothing here can be edited by the analyst.' },
  { tab: 'signals', sel: '.sig', title: 'A signal card', body: 'Pair, direction and timing are public. The three levels show as dots because they are FHE-encrypted. The chart is the live market; the lines appear only for people allowed to decrypt.' },
  { tab: 'signals', sel: '.sig .tl', title: 'Lifecycle', body: 'Published → Open (price pokes) → Sealed (encrypted outcome made publicly decryptable) → Verified (KMS signatures checked on-chain).' },
  { tab: 'analyst', sel: '.card:nth-of-type(1)', title: 'Register', body: 'One transaction with a public name and a monthly fee in cUSDt. Nothing about your future signals is public.' },
  { tab: 'analyst', sel: '[data-act="publish"]', title: 'Publish', body: 'Entry, stop and target are encrypted in your browser with the Zama SDK before anything leaves it. The contract checks their consistency on ciphertexts. MetaMask asks once, to send the transaction.' },
  { tab: 'follower', sel: '.follow-hero .flow', title: 'Follow in three steps', body: 'Get test cUSDt from the faucet, subscribe (allow once, then pay) and decrypt. The payment amount and your paid flag are encrypted too.' },
  { tab: 'follower', sel: '.an', title: 'Subscribe', body: 'Subscriptions last 30 days. If the payment did not go through, the levels you decrypt are zeros, never the real ones.' },
  { tab: 'keeper', sel: '.card:nth-of-type(1)', title: 'Settlement', body: 'Anyone can poke a signal with the Chainlink price. The contract updates encrypted flags, seals the outcome at expiry and verifies the KMS proof on-chain. A keeper does it every 10 minutes.' },
  { tab: 'keeper', sel: '.sigs', title: 'Pending signals', body: 'Open signals waiting for price updates or for their proof. Try Poke yourself: it costs only testnet gas and reveals nothing.' },
  { tab: 'verify', sel: '.card:nth-of-type(1)', title: 'Verify it yourself', body: 'Every contract address with its verified source, the Zama host contracts the app relies on, and the finalize transaction of each verified outcome. Nothing here requires trusting us.' },
];

const ES: Record<string, string> = {
  'The numbers at a glance': 'Los números de un vistazo',
  'Signals on-chain, analysts, hit rate of the settled signals, and the one that matters: zero levels ever revealed publicly.': 'Señales en cadena, analistas, acierto de las liquidadas y el que importa: cero niveles revelados públicamente.',
  'The sections': 'Las secciones',
  'Signals (every signal), Track record (analysts and their score), Publish, Follow, Settlement and Verify. The search box filters by coin or analyst.': 'Señales (todas), Historial (analistas y su marcador), Publicar, Seguir, Liquidación y Verificar. El buscador filtra por moneda o analista.',
  'An analyst card': 'La tarjeta de un analista',
  'Hit rate counts only settled signals (wins vs losses). Unfilled signals are listed but do not count against anyone. Open the history to see every signal.': 'El acierto cuenta solo señales liquidadas (ganadas contra perdidas). Las no llenadas se listan pero no cuentan contra nadie. Abre el historial para ver cada señal.',
  'Score over time': 'Marcador en el tiempo',
  'Built from on-chain outcomes only: +1 for each win, −1 for each loss, in the order they were verified. Nothing here can be edited by the analyst.': 'Construido solo con resultados en cadena: +1 por ganada, −1 por perdida, en el orden en que se verificaron. El analista no puede editar nada de esto.',
  'A signal card': 'La tarjeta de una señal',
  'Pair, direction and timing are public. The three levels show as dots because they are FHE-encrypted. The chart is the live market; the lines appear only for people allowed to decrypt.': 'Par, dirección y tiempos son públicos. Los tres niveles se ven como puntos porque están cifrados con FHE. La gráfica es el mercado en vivo; las líneas aparecen solo para quien puede descifrar.',
  'Lifecycle': 'Ciclo de vida',
  'Published → Open (price pokes) → Sealed (encrypted outcome made publicly decryptable) → Verified (KMS signatures checked on-chain).': 'Publicada → Abierta (pokes de precio) → Sellada (resultado cifrado hecho descifrable públicamente) → Verificada (firmas del KMS comprobadas en cadena).',
  'Register': 'Registro',
  'One transaction with a public name and a monthly fee in cUSDt. Nothing about your future signals is public.': 'Una transacción con un nombre público y una cuota mensual en cUSDt. Nada de tus futuras señales es público.',
  'Publish': 'Publicar',
  'Entry, stop and target are encrypted in your browser with the Zama SDK before anything leaves it. The contract checks their consistency on ciphertexts. MetaMask asks once, to send the transaction.': 'Entrada, stop y objetivo se cifran en tu navegador con el SDK de Zama antes de salir de él. El contrato comprueba su coherencia sobre los cifrados. MetaMask pregunta una vez, para enviar la transacción.',
  'Follow in three steps': 'Seguir en tres pasos',
  'Get test cUSDt from the faucet, subscribe (allow once, then pay) and decrypt. The payment amount and your paid flag are encrypted too.': 'Consigue cUSDt de prueba en el grifo, suscríbete (autoriza una vez y paga) y descifra. El importe y tu marca de pagado también van cifrados.',
  'Subscribe': 'Suscripción',
  'Subscriptions last 30 days. If the payment did not go through, the levels you decrypt are zeros, never the real ones.': 'Las suscripciones duran 30 días. Si el pago no entró, los niveles que descifras son ceros, nunca los reales.',
  'Settlement': 'Liquidación',
  'Anyone can poke a signal with the Chainlink price. The contract updates encrypted flags, seals the outcome at expiry and verifies the KMS proof on-chain. A keeper does it every 10 minutes.': 'Cualquiera puede hacer poke con el precio de Chainlink. El contrato actualiza marcas cifradas, sella el resultado al vencer y verifica la prueba del KMS en cadena. Un keeper lo hace cada 10 minutos.',
  'Pending signals': 'Señales pendientes',
  'Open signals waiting for price updates or for their proof. Try Poke yourself: it costs only testnet gas and reveals nothing.': 'Señales abiertas a la espera de precios o de su prueba. Prueba Poke tú mismo: solo cuesta gas de testnet y no revela nada.',
  'Verify it yourself': 'Verifícalo tú mismo', 'Every contract address with its verified source, the Zama host contracts the app relies on, and the finalize transaction of each verified outcome. Nothing here requires trusting us.': 'Cada dirección de contrato con su código verificado, los contratos de Zama de los que depende la app y la transacción finalize de cada resultado verificado. Nada de esto exige confiar en nosotros.',
  'Exit': 'Salir', 'Back': 'Atrás', 'Next': 'Siguiente', 'Done': 'Listo', 'Step': 'Paso', 'of': 'de',
};
const tt = (s: string) => (lang === 'es' ? (ES[s] ?? s) : s);

let i = -1;
let onTab: ((tab: TourStep['tab']) => void) | undefined;
let onEnd: (() => void) | undefined;
let root: HTMLElement | undefined;

export const tourActive = () => i >= 0;

export function startTour(switchTab: (tab: TourStep['tab']) => void, ended: () => void) {
  onTab = switchTab; onEnd = ended;
  i = 0;
  root = document.createElement('div');
  root.className = 'tour';
  document.body.appendChild(root);
  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, true);
  show();
}

export function endTour() {
  if (i < 0) return;
  i = -1;
  root?.remove(); root = undefined;
  window.removeEventListener('resize', place);
  window.removeEventListener('scroll', place, true);
  onEnd?.();
}

function show() {
  const s = STEPS[i];
  onTab?.(s.tab);
  // give the app a frame to render the tab, then place
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector(s.sel) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(place, 350);
  }));
}

function place() {
  if (!root || i < 0) return;
  const s = STEPS[i];
  const el = document.querySelector(s.sel) as HTMLElement | null;
  const r = el ? el.getBoundingClientRect() : new DOMRect(window.innerWidth / 2 - 10, window.innerHeight / 2 - 10, 20, 20);
  const pad = 8;
  const hole = { x: Math.max(0, r.left - pad), y: Math.max(0, r.top - pad), w: r.width + pad * 2, h: r.height + pad * 2 };
  const W = window.innerWidth, H = window.innerHeight;
  // card position: below the hole if room, else above; clamped horizontally
  const cw = Math.min(360, W - 24), ch = 190;
  const below = hole.y + hole.h + ch + 40 < H;
  const cy = below ? hole.y + hole.h + 28 : Math.max(12, hole.y - ch - 28);
  const cx = Math.min(Math.max(12, hole.x + hole.w / 2 - cw / 2), W - cw - 12);
  // connector from card edge to hole edge
  const ax = cx + cw / 2, ay = below ? cy : cy + ch;
  const bx = Math.min(Math.max(hole.x + 12, ax), hole.x + hole.w - 12), by = below ? hole.y + hole.h : hole.y;
  const mx = (ax + bx) / 2, my = below ? ay - 30 : ay + 30;
  if (!root.querySelector('svg')) {
    root.innerHTML = `<svg class="tour-mask" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs><mask id="tm"><rect width="100%" height="100%" fill="#fff"/><rect class="hole" x="${hole.x}" y="${hole.y}" width="${hole.w}" height="${hole.h}" rx="14" fill="#000"/></mask></defs>
      <rect width="100%" height="100%" fill="rgba(3,5,8,.74)" mask="url(#tm)"/>
      <rect class="tour-ring" x="${hole.x}" y="${hole.y}" width="${hole.w}" height="${hole.h}" rx="14"/>
      <path class="tour-link" d="M${ax},${ay} Q${mx},${my} ${bx},${by}"/>
      <circle class="tour-dot" cx="${bx}" cy="${by}" r="4"/>
    </svg><div class="tour-card" style="left:${cx}px;top:${cy}px;width:${cw}px"></div>`;
  }
  const svg = root.querySelector('svg') as SVGSVGElement;
  svg.setAttribute('width', String(W)); svg.setAttribute('height', String(H)); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  for (const sel of ['.hole', '.tour-ring']) { const r2 = svg.querySelector(sel) as SVGRectElement; r2.setAttribute('x', String(hole.x)); r2.setAttribute('y', String(hole.y)); r2.setAttribute('width', String(hole.w)); r2.setAttribute('height', String(hole.h)); }
  (svg.querySelector('.tour-link') as SVGPathElement).setAttribute('d', `M${ax},${ay} Q${mx},${my} ${bx},${by}`);
  const dot = svg.querySelector('.tour-dot') as SVGCircleElement; dot.setAttribute('cx', String(bx)); dot.setAttribute('cy', String(by));
  const card = root.querySelector('.tour-card') as HTMLElement;
  card.style.left = `${cx}px`; card.style.top = `${cy}px`; card.style.width = `${cw}px`;
  card.classList.remove('in'); void card.offsetWidth; card.classList.add('in');
  card.innerHTML = `
      <div class="tour-top"><span class="tour-n">${tt('Step')} ${i + 1} ${tt('of')} ${STEPS.length}</span>
        <span class="tour-lang"><button data-tl="en" class="${lang === 'en' ? 'on' : ''}">EN</button><button data-tl="es" class="${lang === 'es' ? 'on' : ''}">ES</button></span></div>
      <h4>${tt(s.title)}</h4><p>${tt(s.body)}</p>
      <div class="tour-acts"><button class="btn ghost sm" data-tx>${tt('Exit')}</button><span class="sp"></span>
        ${i > 0 ? `<button class="btn ghost sm" data-tp>${tt('Back')}</button>` : ''}
        <button class="btn solid sm" data-tn>${i === STEPS.length - 1 ? tt('Done') : tt('Next')}</button></div>`;
  root.querySelectorAll<HTMLElement>('[data-tx]').forEach((b) => (b.onclick = endTour));
  (root.querySelector('[data-tn]') as HTMLElement).onclick = () => { if (i === STEPS.length - 1) endTour(); else { i++; show(); } };
  const bp = root.querySelector('[data-tp]') as HTMLElement | null; if (bp) bp.onclick = () => { i--; show(); };
  root.querySelectorAll<HTMLElement>('[data-tl]').forEach((b) => (b.onclick = () => { setLang(b.dataset.tl as 'en' | 'es'); document.dispatchEvent(new Event('cs-lang')); place(); }));
  // the blurred backdrop
  root.style.setProperty('--hx', `${hole.x}px`); root.style.setProperty('--hy', `${hole.y}px`);
  root.style.setProperty('--hw', `${hole.w}px`); root.style.setProperty('--hh', `${hole.h}px`);
}

export { t as _t };
