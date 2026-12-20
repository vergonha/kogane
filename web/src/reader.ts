import './styles.css';
import { gsap } from 'gsap';
import { applyFx, fxEnabled, toast } from './lib/fx';
import { SPIN } from './lib/ascii';
import { openPdf, type PdfHandle } from './reader/pdfsource';
import { renderPage } from './reader/render';
import { readerHref, sortVolumes } from './lib/volumes';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

applyFx();

interface Cfg { title: string; vol: string; csrf: string; volumes: string[] }
const cfg = (window as unknown as { READER_CONFIG: Cfg }).READER_CONFIG;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ------------------------------------------------------------------ prefs
type Mode = 'single' | 'spread' | 'scroll';
const ZOOMS = [60, 70, 80, 90, 100, 115, 130, 150, 175, 200, 250];
const PKEY = 'kogane:reader';
const RKEY = `kogane:rtl:${cfg.title}`;
const saved = (() => { try { return JSON.parse(localStorage.getItem(PKEY) ?? '{}'); } catch { return {}; } })();
const prefs = {
  mode: (['single', 'spread', 'scroll'].includes(saved.mode) ? saved.mode : 'single') as Mode,
  zoom: Number.isInteger(saved.zoom) && saved.zoom >= 0 && saved.zoom < ZOOMS.length ? (saved.zoom as number) : 4,
  fit: (saved.fit === 'height' ? 'height' : 'width') as 'width' | 'height',
  rtl: localStorage.getItem(RKEY) === '1',
};
const savePrefs = () => { localStorage.setItem(PKEY, JSON.stringify({ mode: prefs.mode, zoom: prefs.zoom, fit: prefs.fit })); localStorage.setItem(RKEY, prefs.rtl ? '1' : '0'); };

// ------------------------------------------------------------------ state
let handle: PdfHandle | null = null;
let doc: PDFDocumentProxy;
let N = 0;
let cur = 1;
let aspect = 1100 / 1600; // width / height, refined from real pages
const views = new Map<number, PageView>();
let pw = 600;

const rc = $('rc'), pages = $('pages');
const input = $<HTMLInputElement>('pageInput'), slider = $<HTMLInputElement>('slider');
const vols = sortVolumes(cfg.volumes ?? []);
const vIdx = vols.indexOf(cfg.vol);
const nextVol = vIdx >= 0 && vIdx < vols.length - 1 ? vols[vIdx + 1] : null;
const prevVol = vIdx > 0 ? vols[vIdx - 1] : null;

// ------------------------------------------------------------------ page view
class PageView {
  el = document.createElement('div');
  canvas = document.createElement('canvas');
  state: 'idle' | 'rendering' | 'done' = 'idle';
  width = 0;
  task?: RenderTask;
  constructor(public n: number) {
    this.el.className = 'page';
    this.el.dataset.n = String(n);
    const sk = document.createElement('div'); sk.className = 'skel';
    this.el.append(sk, this.canvas);
    this.el.style.aspectRatio = String(aspect);
  }
  async render(w: number) {
    w = Math.round(w);
    if (this.width === w && this.state !== 'idle') return;
    this.width = w; this.state = 'rendering';
    this.task?.cancel();
    try {
      const page = await doc.getPage(this.n);
      const vp = page.getViewport({ scale: 1 });
      if (this.n === 1) aspect = vp.width / vp.height;
      this.el.style.aspectRatio = String(vp.width / vp.height);
      const next = document.createElement('canvas');
      const task = renderPage(page, next, w);
      this.task = task;
      await task.promise;
      if (this.width !== w) return; // superseded by a newer render
      this.canvas.replaceWith(next); this.canvas = next;
      this.state = 'done';
      this.el.classList.add('is-loaded');
      page.cleanup();
    } catch (e) {
      if ((e as Error)?.name !== 'RenderingCancelledException') { this.state = 'idle'; console.warn(`page ${this.n}`, e); }
    }
  }
  evict() {
    this.task?.cancel(); this.state = 'idle'; this.width = 0;
    this.canvas.width = this.canvas.height = 0;
    this.el.classList.remove('is-loaded');
  }
}
const view = (n: number) => { let v = views.get(n); if (!v) views.set(n, (v = new PageView(n))); return v; };

// ------------------------------------------------------------------ layout
/** pages shown together for anchor page n */
function group(n: number): number[] {
  if (prefs.mode !== 'spread') return [n];
  if (n === 1) return [1];
  const a = n % 2 === 0 ? n : n - 1;
  return a + 1 <= N ? [a, a + 1] : [a];
}
const step = () => group(cur).length;

function computeWidth() {
  const W = rc.clientWidth - 24, H = rc.clientHeight - 130;
  const per = prefs.mode === 'spread' ? 2 : 1;
  let base = Math.min(W / per, prefs.mode === 'scroll' ? 900 : 1000);
  if (prefs.fit === 'height' && prefs.mode !== 'scroll') base = Math.min(base, H * aspect);
  pw = Math.max(120, Math.round(base * ZOOMS[prefs.zoom] / 100));
  $('zoomLevel').textContent = `${ZOOMS[prefs.zoom]}%`;
  $<HTMLButtonElement>('zoomOut').disabled = prefs.zoom === 0;
  $<HTMLButtonElement>('zoomIn').disabled = prefs.zoom === ZOOMS.length - 1;
}

let renderSeq = 0;
function layout(animateDir = 0, keepView = false) {
  if (!doc) return;
  // zoom/fit/resize keep the reading position: remember it as a fraction of the content and restore it after reflow
  const fy = rc.scrollHeight ? rc.scrollTop / rc.scrollHeight : 0;
  const fx = rc.scrollWidth ? (rc.scrollLeft + rc.clientWidth / 2) / rc.scrollWidth : 0.5;
  computeWidth();
  pages.className = `m-auto flex items-start justify-center ${prefs.mode === 'scroll' ? 'flex-col gap-2' : prefs.rtl ? 'flex-row-reverse gap-0' : 'flex-row gap-0'}`;
  io?.disconnect();

  if (prefs.mode === 'scroll') {
    const all = Array.from({ length: N }, (_, i) => view(i + 1));
    all.forEach((v) => { v.el.style.width = `${pw}px`; });
    pages.replaceChildren(...all.map((v) => v.el));
    all.forEach((v) => io!.observe(v.el));
    if (keepView) rc.scrollTop = fy * rc.scrollHeight; else requestAnimationFrame(() => scrollToPage(cur, false));
  } else {
    const g = group(cur);
    const vs = g.map(view);
    vs.forEach((v) => { v.el.style.width = `${pw}px`; });
    pages.replaceChildren(...vs.map((v) => v.el));
    if (keepView) rc.scrollTo(fx * rc.scrollWidth - rc.clientWidth / 2, fy * rc.scrollHeight); else rc.scrollTo(0, 0);
    if (animateDir && fxEnabled()) gsap.fromTo(pages, { x: animateDir * 26, opacity: 0.2 }, { x: 0, opacity: 1, duration: 0.22, ease: 'power2.out', clearProps: 'transform,opacity' });
    void warm(++renderSeq);
  }
  syncUi();
}

/** render what is on screen first, then the next group, then drop what is far away */
async function warm(seq: number) {
  const g = group(cur);
  for (const n of g) { if (seq !== renderSeq) return; await view(n).render(pw); }
  const ahead = group(g[g.length - 1] + 1 <= N ? g[g.length - 1] + 1 : cur);
  const behind = cur > 1 ? group(cur - 1) : [];
  const keep = new Set([...g, ...ahead, ...behind]);
  for (const [n, v] of views) if (!keep.has(n) && v.state !== 'idle') v.evict();
  for (const n of ahead) { if (seq !== renderSeq) return; if (n !== g[0]) await view(n).render(pw); }
}

// scroll mode: render near-viewport pages, evict far ones, track the current page
const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    const v = views.get(Number((e.target as HTMLElement).dataset.n));
    if (!v) continue;
    if (e.isIntersecting) void v.render(pw);
    else if (v.state === 'done' && Math.abs(v.n - cur) > 6) v.evict();
  }
}, { root: rc, rootMargin: '150% 0px' }) : null;

let scrollRaf = 0;
rc.addEventListener('scroll', () => {
  if (prefs.mode !== 'scroll') return;
  cancelAnimationFrame(scrollRaf);
  scrollRaf = requestAnimationFrame(() => {
    const mid = rc.getBoundingClientRect().top + rc.clientHeight * 0.4;
    for (const el of pages.children) {
      const r = el.getBoundingClientRect();
      if (r.top <= mid && r.bottom > mid) { const n = Number((el as HTMLElement).dataset.n); if (n !== cur) { cur = n; syncUi(); persist(); } break; }
    }
  });
}, { passive: true });

function scrollToPage(n: number, smooth = true) {
  views.get(n)?.el.scrollIntoView({ block: 'start', behavior: smooth && fxEnabled() ? 'smooth' : 'instant' as ScrollBehavior });
}

// ------------------------------------------------------------------ navigation
function setPage(n: number, dir = 0) {
  n = Math.max(1, Math.min(N, n));
  if (n === cur && dir === 0) return;
  cur = n;
  if (prefs.mode === 'scroll') { scrollToPage(n); syncUi(); } else layout(dir);
  persist();
}
function next() {
  const last = group(cur)[group(cur).length - 1];
  if (last >= N) { if (prefs.mode !== 'scroll' || cur >= N) showEnd(); return; }
  setPage(last + 1, prefs.rtl ? -1 : 1);
}
function prev() {
  if (cur <= 1) return;
  const first = group(cur)[0];
  const target = prefs.mode === 'spread' ? group(first - 1)[0] : first - 1;
  setPage(target, prefs.rtl ? 1 : -1);
}
void step;

function showEnd() {
  $('end-next').hidden = !nextVol;
  if (nextVol) $<HTMLAnchorElement>('end-next').href = readerHref(cfg.title, nextVol);
  $('endcard').hidden = false;
}
$('end-close').addEventListener('click', () => { $('endcard').hidden = true; });

// ------------------------------------------------------------------ ui sync
function syncUi() {
  input.value = String(cur);
  slider.value = String(cur);
  $('totalPages').textContent = String(N);
}
let uiVisible = true, hideTimer = 0;
function setUi(v: boolean) {
  uiVisible = v;
  $('rh').style.transform = v ? '' : 'translateY(-110%)';
  $('rf').style.transform = v ? '' : 'translateY(110%)';
}
function pokeUi() {
  setUi(true);
  clearTimeout(hideTimer);
  if (matchMedia('(hover: hover)').matches) hideTimer = window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) setUi(false); }, 3200);
}

// ------------------------------------------------------------------ progress (same endpoints and CSRF header as before)
let saveTimer = 0;
function send() {
  if (!N) return;
  fetch('/api/progress', {
    method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': cfg.csrf },
    body: JSON.stringify({ title: cfg.title, volume: cfg.vol, page: cur }),
  }).catch(() => {});
}
function persist() { clearTimeout(saveTimer); saveTimer = window.setTimeout(send, 1500); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(saveTimer); send(); } });
addEventListener('pagehide', () => { clearTimeout(saveTimer); send(); });

async function savedPage(): Promise<number> {
  try {
    const r = await fetch(`/api/progress/${encodeURIComponent(cfg.title)}`);
    if (!r.ok) return 1;
    const d = await r.json();
    return String(d.Volume) === String(cfg.vol) ? Number(d.Page) || 1 : 1;
  } catch { return 1; }
}

// ------------------------------------------------------------------ controls
function setMode(m: Mode) {
  prefs.mode = m; savePrefs();
  (['single', 'spread', 'scroll'] as Mode[]).forEach((k) => $(`m-${k}`).setAttribute('aria-pressed', String(k === m)));
  views.forEach((v) => v.evict());
  layout();
}
const setDir = () => { prefs.rtl = !prefs.rtl; savePrefs(); $('dir').textContent = prefs.rtl ? '← rtl' : 'ltr →'; slider.dir = prefs.rtl ? 'rtl' : 'ltr'; layout(); };
let zoomTimer = 0;
function zoom(d: number) {
  const z = Math.max(0, Math.min(ZOOMS.length - 1, prefs.zoom + d));
  if (z === prefs.zoom) return;
  prefs.zoom = z; savePrefs();
  clearTimeout(zoomTimer);
  zoomTimer = window.setTimeout(() => layout(0, true), 120);
  computeWidth();
}
const toggleFit = () => { prefs.fit = prefs.fit === 'width' ? 'height' : 'width'; savePrefs(); toast(`fit ${prefs.fit}`); layout(0, true); };
const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}));

(['single', 'spread', 'scroll'] as Mode[]).forEach((k) => $(`m-${k}`).addEventListener('click', () => setMode(k)));
$('dir').addEventListener('click', setDir);
$('zoomIn').addEventListener('click', () => zoom(1));
$('zoomOut').addEventListener('click', () => zoom(-1));
$('fit').addEventListener('click', toggleFit);
$('full').addEventListener('click', fullscreen);
$('help-btn').addEventListener('click', () => { $('help').hidden = false; });
$('help').addEventListener('click', () => { $('help').hidden = true; });
if (nextVol) $('nextVol').addEventListener('click', () => { location.href = readerHref(cfg.title, nextVol); }); else $<HTMLButtonElement>('nextVol').disabled = true;
if (prevVol) $('prevVol').addEventListener('click', () => { location.href = readerHref(cfg.title, prevVol); }); else $<HTMLButtonElement>('prevVol').disabled = true;

slider.addEventListener('input', () => { input.value = slider.value; });
slider.addEventListener('change', () => setPage(Number(slider.value)));
const goInput = () => { const v = parseInt(input.value, 10); if (Number.isNaN(v)) { input.value = String(cur); return; } setPage(v); };
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { goInput(); input.blur(); } });
input.addEventListener('blur', goInput);

addEventListener('resize', () => { clearTimeout(zoomTimer); zoomTimer = window.setTimeout(() => layout(0, true), 180); });

// tap zones (+ swipe) in single / spread
let down: { x: number; y: number; t: number } | null = null;
rc.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
rc.addEventListener('pointerup', (e) => {
  if (!down || (e.target as Element).closest('button, a, input')) { down = null; return; }
  const dx = e.clientX - down.x, dy = e.clientY - down.y, dt = Date.now() - down.t;
  down = null;
  const zoomedWide = rc.scrollWidth > rc.clientWidth + 4;
  if (prefs.mode === 'scroll') { if (Math.hypot(dx, dy) < 8 && dt < 300) setUi(!uiVisible); return; }
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && !zoomedWide) { (dx < 0) === !prefs.rtl ? next() : prev(); return; }
  if (Math.hypot(dx, dy) > 8 || dt > 400) return;
  const x = e.clientX / rc.clientWidth;
  if (x < 0.33) (prefs.rtl ? next : prev)();
  else if (x > 0.67) (prefs.rtl ? prev : next)();
  else setUi(!uiVisible);
});
addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') pokeUi(); });

addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT' && e.target !== slider) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  pokeUi();
  if (k === 'Escape') { $('help').hidden = true; $('endcard').hidden = true; }
  else if (k === 'ArrowRight') { e.preventDefault(); (prefs.rtl ? prev : next)(); }
  else if (k === 'ArrowLeft') { e.preventDefault(); (prefs.rtl ? next : prev)(); }
  else if (k === ' ' || k === 'PageDown') { if (prefs.mode !== 'scroll') { e.preventDefault(); e.shiftKey ? prev() : next(); } }
  else if (k === 'PageUp') { if (prefs.mode !== 'scroll') { e.preventDefault(); prev(); } }
  else if (k === 'Home') { e.preventDefault(); setPage(1); }
  else if (k === 'End') { e.preventDefault(); setPage(N); }
  else if (k === 'x' || k === 'X' || k === '+') zoom(1);
  else if (k === 'z' || k === 'Z' || k === '-') zoom(-1);
  else if (k === 'f' || k === 'F') void fullscreen();
  else if (k === 'm' || k === 'M') setMode(prefs.mode === 'single' ? 'spread' : prefs.mode === 'spread' ? 'scroll' : 'single');
  else if (k === 'd' || k === 'D') setDir();
  else if (k === 'w' || k === 'W') toggleFit();
  else if (k === 'h' || k === 'H') setUi(!uiVisible);
  else if (k === '?') $('help').hidden = !$('help').hidden;
});

// ------------------------------------------------------------------ boot
function bootText() {
  const t = $('boot-text'), sub = $('boot-sub');
  let i = 0;
  const id = setInterval(() => {
    t.textContent = `${SPIN[i++ % SPIN.length]} opening volume…`;
    const s = handle?.stats;
    if (s?.length) {
      const pct = Math.min(100, (s.bytesRead / s.length) * 100);
      $('loadbar').style.width = `${Math.max(3, Math.min(90, pct * 4))}%`;
      sub.textContent = `${(s.bytesRead / 1048576).toFixed(1)} MB fetched of ${(s.length / 1048576).toFixed(0)} MB`;
    }
  }, 90);
  return () => clearInterval(id);
}

function fail(e: unknown) {
  console.error('reader:', e);
  $('boot').hidden = true;
  $('error-msg').textContent = e instanceof Error ? e.message : String(e);
  $('error').hidden = false;
}

async function start() {
  $('error').hidden = true; $('boot').hidden = false; $('loadbar').style.width = '3%';
  const stop = bootText();
  try {
    const url = `/pdf?title=${encodeURIComponent(cfg.title)}&vol=${encodeURIComponent(cfg.vol)}`;
    // bucket CORS allows explicit ranges, so pdf.js' own range logic wins (see bench/RESULTS.md); custom loader is the fallback
    try { handle = await openPdf(url, { strategy: 'native-lazy' }); }
    catch (e) { console.warn('native range loading failed, using the custom range loader', e); handle = await openPdf(url, { strategy: 'ranged' }); }
    handle.onError(fail);
    doc = handle.doc;
    N = doc.numPages;
    input.max = String(N); input.disabled = false;
    slider.max = String(N); slider.disabled = false;
    cur = Math.min(N, Math.max(1, await savedPage()));

    setMode(prefs.mode);
    $('dir').textContent = prefs.rtl ? '← rtl' : 'ltr →'; slider.dir = prefs.rtl ? 'rtl' : 'ltr';
    await view(group(cur)[0]).render(pw); // first paint before dropping the skeleton
    stop();
    $('loadbar').style.width = '100%'; setTimeout(() => { $('loadtrack').style.opacity = '0'; }, 400);
    if (fxEnabled()) gsap.to('#boot', { opacity: 0, duration: 0.35, onComplete: () => { $('boot').hidden = true; } }); else $('boot').hidden = true;

    pokeUi();
  } catch (e) { stop(); fail(e); }
}
$('retry').addEventListener('click', () => { handle?.destroy(); views.clear(); void start(); });
addEventListener('pagehide', () => handle?.destroy());
void start();
