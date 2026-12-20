import Lenis from 'lenis';
import { gsap } from 'gsap';

export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FX_KEY = 'kogane:fx';

export const fxEnabled = () => !reduced && localStorage.getItem(FX_KEY) !== 'off';
export const applyFx = () => { document.documentElement.dataset.fx = fxEnabled() ? 'on' : 'off'; };
export function toggleFx(): boolean {
  localStorage.setItem(FX_KEY, fxEnabled() ? 'off' : 'on');
  applyFx();
  return fxEnabled();
}

export let lenis: Lenis | null = null;
export function smoothScroll() {
  if (!fxEnabled() || lenis) return lenis;
  lenis = new Lenis({ lerp: 0.12 });
  gsap.ticker.add((t) => lenis?.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  return lenis;
}
export function stopSmooth() { lenis?.destroy(); lenis = null; }
export const scrollTop = () => (lenis ? lenis.scrollTo(0) : window.scrollTo({ top: 0, behavior: 'smooth' }));

/** tilt + spotlight following the pointer, delegated on `root` for every `.tilt` inside */
export function pointerFx(root: HTMLElement, selector = '.tilt') {
  if (!matchMedia('(hover: hover)').matches) return;
  let raf = 0;
  root.addEventListener('pointermove', (e) => {
    if (!fxEnabled()) return;
    const t = (e.target as Element).closest<HTMLElement>(selector);
    if (!t) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const r = t.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      t.style.setProperty('--mx', `${x * 100}%`);
      t.style.setProperty('--my', `${y * 100}%`);
      t.style.setProperty('--rx', `${((0.5 - y) * 9).toFixed(2)}deg`);
      t.style.setProperty('--ry', `${((x - 0.5) * 11).toFixed(2)}deg`);
    });
  });
  root.addEventListener('pointerout', (e) => {
    const t = (e.target as Element).closest<HTMLElement>(selector);
    if (t && !t.contains(e.relatedTarget as Node | null)) {
      t.style.setProperty('--rx', '0deg');
      t.style.setProperty('--ry', '0deg');
    }
  });
}

const GLYPHS = '01/\\_<>#%$&';
/** text "decrypts" left to right. ascii-only glyphs so the monospace width never jitters */
export function scramble(el: HTMLElement, text = el.textContent ?? '', ms = 900) {
  if (!fxEnabled()) { el.textContent = text; return; }
  const start = performance.now();
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / ms);
    const fixed = Math.floor(p * text.length);
    let out = text.slice(0, fixed);
    for (let i = fixed; i < text.length; i++) out += text[i] === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0];
    el.textContent = out;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function countUp(el: HTMLElement, to: number) {
  if (!fxEnabled() || to === 0) { el.textContent = String(to); return; }
  const o = { v: 0 };
  gsap.to(o, { v: to, duration: 1.1, ease: 'power2.out', onUpdate: () => { el.textContent = String(Math.round(o.v)); } });
}

export function toast(msg: string) {
  const t = document.createElement('div');
  t.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[100] text-xs text-neutral-200 bg-neutral-900/95 border border-neutral-700 rounded px-3 py-2 backdrop-blur';
  t.textContent = msg;
  document.body.appendChild(t);
  gsap.fromTo(t, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.25 });
  setTimeout(() => gsap.to(t, { opacity: 0, y: 8, duration: 0.25, onComplete: () => t.remove() }), 2200);
}
