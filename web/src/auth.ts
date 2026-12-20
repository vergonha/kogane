import './styles.css';
import { gsap } from 'gsap';
import { applyFx, fxEnabled, scramble } from './lib/fx';
import { mountAsciiField, mountAsciiHero, spinner } from './lib/ascii';

applyFx();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

// ---- ascii hero: replace the static <pre> with the interactive canvas ----
const src = $('ascii-src');
const hero = $<HTMLCanvasElement>('hero');
if (src && hero) {
  const art = (src.textContent ?? '').split('\n').filter((_, i, a) => !(i === a.length - 1 && !a[i]));
  src.remove();
  hero.hidden = false;
  mountAsciiHero(hero, art);
}
const field = $<HTMLCanvasElement>('field');
if (field) mountAsciiField(field);

// ---- entrance ----
const brand = $('brand');
if (brand) scramble(brand, brand.textContent ?? '', 900);
if (fxEnabled()) {
  gsap.from('.auth-card', { opacity: 0, y: 24, duration: 0.7, delay: 0.25, ease: 'power3.out' });
  gsap.from('.auth-card form > *', { opacity: 0, y: 10, duration: 0.45, delay: 0.55, stagger: 0.07, ease: 'power2.out' });
}

// ---- small conveniences (all client-side; the form itself is untouched) ----
const pw = $<HTMLInputElement>('passwd') ?? $<HTMLInputElement>('password');
const toggle = $('toggle-pw');
toggle?.addEventListener('click', () => {
  if (!pw) return;
  const show = pw.type === 'password';
  pw.type = show ? 'text' : 'password';
  toggle.textContent = show ? 'hide' : 'show';
});

const caps = $('caps');
document.addEventListener('keydown', (e) => { if (caps && e.getModifierState) caps.classList.toggle('hidden', !e.getModifierState('CapsLock')); });

// register: strength + match hints
const bar = $('strength-bar'), stext = $('strength-text'), mtext = $('match-text');
const confirm = $<HTMLInputElement>('password_confirm');
function score(v: string) {
  let s = 0;
  if (v.length >= 8) s++;
  if (v.length >= 12) s++;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) s++;
  if (/\d/.test(v)) s++;
  if (/[^A-Za-z0-9]/.test(v)) s++;
  return Math.min(4, s);
}
function hints() {
  if (!pw) return;
  if (bar && stext) {
    const s = pw.value ? score(pw.value) : 0;
    bar.style.width = `${(s / 4) * 100}%`;
    stext.textContent = pw.value ? ['weak', 'weak', 'ok', 'good', 'strong'][s] : '';
  }
  if (mtext && confirm) mtext.textContent = !confirm.value ? '' : confirm.value === pw.value ? '✓ match' : '× does not match';
}
pw?.addEventListener('input', hints);
confirm?.addEventListener('input', hints);

// submit feedback: do NOT preventDefault and do NOT disable inputs (disabled fields are not posted)
const form = $<HTMLFormElement>('auth-form');
form?.addEventListener('submit', () => {
  const label = $('submit-label');
  const btn = $('submit');
  if (!label || !btn) return;
  btn.classList.add('pointer-events-none', 'opacity-70');
  spinner(label, 'authenticating…');
});
