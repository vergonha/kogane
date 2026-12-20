import './styles.css';
import { gsap } from 'gsap';
import Fuse from 'fuse.js';
import autoAnimate from '@formkit/auto-animate';
import { applyFx, fxEnabled, toggleFx, smoothScroll, stopSmooth, pointerFx, scramble, countUp, toast, scrollTop, lenis } from './lib/fx';
import { paintFallbacks, asciiCover, FACES } from './lib/ascii';
import { fetchAllProgress, deleteProgress, type Progress } from './lib/api';
import { readerHref, volLabel } from './lib/volumes';

applyFx();
smoothScroll();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const PAGE = 30;

// ------------------------------------------------------------------ data
interface Item {
  el: HTMLAnchorElement; idx: number; title: string; id: string; kind: string; status: string; year: number;
  vols: number; cover: string; tags: string[]; authors: string; desc: string;
}
const grid = $('manga-grid');
const items: Item[] = [...grid.querySelectorAll<HTMLAnchorElement>('a.card')].map((el) => {
  const d = el.dataset;
  const desc = el.querySelector('.manga-desc');
  const it: Item = {
    el, idx: +(d.idx ?? 0), title: d.title ?? '', id: d.title ?? '', kind: d.kind ?? '', status: d.status ?? '',
    year: +(d.year ?? 0), vols: +(d.vols ?? 0), cover: d.cover ?? '',
    tags: (d.tags ?? '').split('|').filter(Boolean), authors: d.authors ?? '', desc: desc?.textContent?.trim() ?? '',
  };
  desc?.remove();
  return it;
});
const byId = new Map(items.filter((i) => i.id).map((i) => [i.id, i]));

const fuse = new Fuse(items, {
  keys: [{ name: 'title', weight: 3 }, { name: 'tags', weight: 1 }, { name: 'authors', weight: 1 }, { name: 'desc', weight: 0.4 }],
  threshold: 0.34, ignoreLocation: true, ignoreDiacritics: true, includeScore: true, minMatchCharLength: 2,
});

// ------------------------------------------------------------------ images: skeleton -> blur-up -> sigil fallback
function watchImg(root: ParentNode) {
  const cover = root instanceof HTMLElement && root.classList.contains('cover') ? root : root.querySelector<HTMLElement>('.cover');
  const img = cover?.querySelector<HTMLImageElement>('img.cover-img');
  if (!cover || !img) return;
  const ok = () => cover.classList.add('is-loaded');
  const bad = () => cover.classList.add('is-failed');
  if (img.complete) (img.naturalWidth > 0 ? ok : bad)();
  else { img.addEventListener('load', ok, { once: true }); img.addEventListener('error', bad, { once: true }); }
}
items.forEach((i) => watchImg(i.el));
paintFallbacks(grid);

/** small cover used by side list / reading row / palette */
function mini(title: string, cover: string, w: number): HTMLElement {
  const c = document.createElement('div');
  c.className = 'cover shrink-0';
  c.style.width = `${w}px`;
  const sk = document.createElement('div'); sk.className = 'skel skel-cover';
  const fb = document.createElement('div'); fb.className = 'cover-fallback'; fb.dataset.title = title;
  const lbl = document.createElement('span'); lbl.textContent = 'no cover'; fb.append(lbl);
  c.append(sk);
  if (cover) {
    const img = document.createElement('img'); img.className = 'cover-img'; img.src = cover; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    c.append(img);
  } else c.classList.add('is-failed');
  c.append(fb);
  watchImg(c);
  return c;
}

// ------------------------------------------------------------------ state <-> url
const state = {
  q: '', kind: '', status: '', tags: new Set<string>(), sort: 'library', shown: PAGE,
  view: localStorage.getItem('kogane:view') === 'list' ? 'list' : 'grid',
};
const recent = new Map<string, number>(); // id -> rank (0 = most recently read)

(() => {
  const p = new URLSearchParams(location.search);
  state.q = p.get('q') ?? ''; state.kind = p.get('kind') ?? ''; state.status = p.get('status') ?? ''; state.sort = p.get('sort') ?? 'library';
  (p.get('tags') ?? '').split('|').filter(Boolean).forEach((t) => state.tags.add(t));
})();
function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.kind) p.set('kind', state.kind);
  if (state.status) p.set('status', state.status);
  if (state.tags.size) p.set('tags', [...state.tags].join('|'));
  if (state.sort !== 'library') p.set('sort', state.sort);
  const s = p.toString();
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

// ------------------------------------------------------------------ chips (built from the data itself)
const count = (xs: string[]) => { const m = new Map<string, number>(); xs.forEach((x) => x && m.set(x, (m.get(x) ?? 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]); };
function chip(label: string, pressed: boolean, on: () => void, extra = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'chip'; b.setAttribute('aria-pressed', String(pressed)); b.textContent = extra ? `${label} ${extra}` : label;
  b.addEventListener('click', on);
  return b;
}
function buildChips() {
  const kinds = count(items.map((i) => i.kind));
  const stats = count(items.map((i) => i.status));
  const kc = $('kind-chips'), sc = $('status-chips'), tc = $('tag-chips');
  kc.replaceChildren(chip('all', !state.kind, () => { state.kind = ''; update(); }), ...kinds.map(([k, n]) => chip(k, state.kind === k, () => { state.kind = state.kind === k ? '' : k; update(); }, String(n))));
  sc.replaceChildren(...stats.map(([s, n]) => chip(s, state.status === s, () => { state.status = state.status === s ? '' : s; update(); }, String(n))));
  tc.replaceChildren(...count(items.flatMap((i) => i.tags)).slice(0, 60).map(([t, n]) => chip(t, state.tags.has(t), () => { state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t); update(); }, String(n))));
}

// ------------------------------------------------------------------ filter / sort / render
const sorters: Record<string, (a: Item, b: Item) => number> = {
  library: (a, b) => a.idx - b.idx,
  title: (a, b) => a.title.localeCompare(b.title),
  year: (a, b) => b.year - a.year,
  volumes: (a, b) => b.vols - a.vols,
  recent: (a, b) => (recent.get(a.id) ?? 1e9) - (recent.get(b.id) ?? 1e9),
};
function visible(): Item[] {
  const ok = (i: Item) => (!state.kind || i.kind === state.kind) && (!state.status || i.status === state.status) && [...state.tags].every((t) => i.tags.includes(t));
  if (state.q.trim()) return fuse.search(state.q.trim()).map((r) => r.item).filter(ok);
  return items.filter(ok).sort(sorters[state.sort] ?? sorters.library);
}

const sentinel = $('sentinel');
const io = new IntersectionObserver((es) => {
  if (es.some((e) => e.isIntersecting) && state.shown < lastTotal) { state.shown += PAGE; render(); }
}, { rootMargin: '700px' });
let lastTotal = 0;
const anim = autoAnimate(grid, { duration: 220 });
if (!fxEnabled()) anim.disable();

function render() {
  const list = visible();
  lastTotal = list.length;
  grid.replaceChildren(...list.slice(0, state.shown).map((i) => i.el));
  grid.dataset.view = state.view;
  $('library-count').textContent = items.length ? `${list.length}/${items.length}` : '';
  const filtered = !!(state.q || state.kind || state.status || state.tags.size);
  $('clear').hidden = !filtered;
  const empty = list.length === 0;
  $('empty').hidden = !empty;
  if (empty) {
    $('empty-face').textContent = FACES[Math.floor(Math.random() * FACES.length)];
    $('empty-text').textContent = items.length ? `nothing matches${state.q ? ` “${state.q}”` : ''}.` : 'the library is empty. nothing in /data.';
    $('empty-clear').hidden = !filtered;
  }
  $<HTMLButtonElement>('view-grid').setAttribute('aria-pressed', String(state.view === 'grid'));
  $<HTMLButtonElement>('view-list').setAttribute('aria-pressed', String(state.view === 'list'));
  io.unobserve(sentinel); io.observe(sentinel);
}
function update() { state.shown = PAGE; syncUrl(); buildChips(); render(); }

const search = $<HTMLInputElement>('search-input');
search.value = state.q;
$<HTMLSelectElement>('sort').value = state.sort;
let t: number;
search.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(() => { state.q = search.value; update(); }, 120); });
$<HTMLSelectElement>('sort').addEventListener('change', (e) => { state.sort = (e.target as HTMLSelectElement).value; update(); });
const clearAll = () => { state.q = ''; state.kind = ''; state.status = ''; state.tags.clear(); search.value = ''; update(); };
$('clear').addEventListener('click', clearAll);
$('empty-clear').addEventListener('click', clearAll);
$('view-grid').addEventListener('click', () => { state.view = 'grid'; localStorage.setItem('kogane:view', 'grid'); render(); });
$('view-list').addEventListener('click', () => { state.view = 'list'; localStorage.setItem('kogane:view', 'list'); render(); });
$('tags-toggle').addEventListener('click', (e) => {
  const tc = $('tag-chips'); tc.hidden = !tc.hidden;
  (e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(!tc.hidden));
});
buildChips();
render();

// ------------------------------------------------------------------ effects
pointerFx(document.body);
scramble($('brand'), 'ap0calypse', 800);
if (fxEnabled()) {
  gsap.from('#topbar', { y: -24, opacity: 0, duration: 0.5, ease: 'power3.out' });
  const first = [...grid.children].slice(0, 24);
  gsap.from(first, { opacity: 0, y: 28, duration: 0.55, stagger: 0.03, delay: 0.15, ease: 'power3.out', clearProps: 'transform,opacity' });
  gsap.from('#stats > div', { opacity: 0, y: 14, duration: 0.45, stagger: 0.06, delay: 0.1, clearProps: 'all' });
}
const volsTotal = items.reduce((n, i) => n + i.vols, 0);
countUp($('st-titles'), items.length);
countUp($('st-vols'), volsTotal);

function setFxLabel() { $('fx-label').textContent = fxEnabled() ? ' fx on' : ' fx off'; }
setFxLabel();
function flipFx() {
  const on = toggleFx();
  on ? (anim.enable(), smoothScroll()) : (anim.disable(), stopSmooth());
  setFxLabel(); toast(`effects ${on ? 'on' : 'off'}`);
}
$('fx').addEventListener('click', flipFx);
addEventListener('pageshow', () => document.querySelectorAll<HTMLElement>('.cover').forEach((c) => c.style.removeProperty('view-transition-name')));
// shared-element transition: the clicked cover morphs into the one on the detail page
grid.addEventListener('click', (e) => (e.target as Element).closest('a.card')?.querySelector<HTMLElement>('.cover')?.style.setProperty('view-transition-name', 'cover'));

// ------------------------------------------------------------------ random
function openRandom() {
  if (!items.length) return;
  const it = items[Math.floor(Math.random() * items.length)];
  toast(`→ ${it.title}`);
  setTimeout(() => { location.href = it.el.href; }, 350);
}
$('random').addEventListener('click', openRandom);
$('hero-random').addEventListener('click', openRandom);

// ------------------------------------------------------------------ side: random picks
function sideRow(it: Item, n: number, meta: string): HTMLLIElement {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = it.el.href; a.className = 'flex items-center gap-3 group';
  const num = document.createElement('span'); num.className = 'w-4 text-right text-xs text-neutral-600'; num.textContent = String(n);
  const body = document.createElement('div'); body.className = 'min-w-0';
  const h = document.createElement('p'); h.className = 'text-[13px] text-neutral-300 group-hover:text-white transition truncate'; h.textContent = it.title;
  const m = document.createElement('p'); m.className = 'text-[10px] text-neutral-600'; m.textContent = meta;
  body.append(h, m);
  const th = mini(it.title, it.cover, 36);
  a.append(num, th, body); li.append(a);
  return li;
}
function renderSide() {
  const list = $('side-list');
  $('side-title').textContent = 'picks ›';
  $('side-reroll').hidden = false;
  const pool = [...items].sort(() => Math.random() - 0.5).slice(0, 6);
  const rows: HTMLLIElement[] = pool.map((it, k) => sideRow(it, k + 1, [it.kind, it.year || '', `${it.vols}v`].filter(Boolean).join(' · ')));
  list.replaceChildren(...rows);
  paintFallbacks(list);
  if (fxEnabled()) gsap.from(rows, { opacity: 0, x: 14, duration: 0.4, stagger: 0.05, clearProps: 'all' });
}
$('side-reroll').addEventListener('click', renderSide);
renderSide();

// ------------------------------------------------------------------ progress: hero + reading row + stats
function heroFill(p: Progress, it: Item) {
  $('hero-title').textContent = it.title;
  $('hero-sub').textContent = `${volLabel(p.volume)}${p.completed ? ' · finished' : ` · page ${p.page}`}`;
  $('hero-meta').textContent = [it.kind, it.year || '', it.status, `${it.vols} volumes`].filter(Boolean).join(' · ');
  $<HTMLAnchorElement>('hero-continue').href = readerHref(it.title, p.volume);
  $<HTMLAnchorElement>('hero-details').href = it.el.href;
  $<HTMLAnchorElement>('hero-cover-link').href = it.el.href;
  const cv = $('hero-cover');
  cv.replaceWith(Object.assign(mini(it.title, it.cover, 0), { id: 'hero-cover' }));
  const nc = $('hero-cover'); nc.classList.add('tilt'); nc.style.width = '100%';
  paintFallbacks($('hero-card'));
  if (it.cover) $('hero-bg').style.backgroundImage = `url(${JSON.stringify(it.cover)})`;
  $('hero-skel').hidden = true;
  $('hero-card').hidden = false;
  if (fxEnabled()) gsap.from('#hero-card', { opacity: 0, y: 16, duration: 0.55, ease: 'power3.out' });
}

function readingCard(p: Progress, it: Item): HTMLElement {
  const a = document.createElement('a');
  a.href = readerHref(it.title, p.volume); a.className = 'shrink-0 w-28 flex flex-col gap-1.5 group card';
  const wrap = document.createElement('div'); wrap.className = 'relative';
  const cv = mini(it.title, it.cover, 112); cv.classList.add('tilt'); cv.style.width = '100%';
  const del = document.createElement('button');
  del.type = 'button'; del.title = 'remove from history'; del.textContent = '✕';
  del.className = 'absolute top-1 right-1 z-[2] w-5 h-5 text-[10px] leading-none rounded-sm bg-neutral-900/85 border border-neutral-700 text-neutral-400 hover:text-white hover:border-neutral-500 transition flex items-center justify-center';
  del.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    try { await deleteProgress(p.id); } catch { return; }
    gsap.to(a, { opacity: 0, scale: 0.9, duration: 0.25, onComplete: () => { a.remove(); const n = $('reading-list').children.length; $('reading-count').textContent = n ? `· ${n}` : ''; if (!n) $('reading').hidden = true; } });
  });
  wrap.append(cv, del);
  const t = document.createElement('p'); t.className = 'text-[11px] text-neutral-400 group-hover:text-neutral-100 truncate transition'; t.textContent = it.title;
  const s = document.createElement('p'); s.className = 'text-[10px] text-neutral-600 truncate'; s.textContent = p.completed ? 'finished' : `${volLabel(p.volume)} · p.${p.page}`;
  a.append(wrap, t, s);
  return a;
}

let heroItem: { p: Progress; it: Item } | null = null;
(async () => {
  const all = (await fetchAllProgress()).filter((p) => byId.has(p.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  all.forEach((p, k) => recent.set(p.id, k));

  const started = all.length, done = all.filter((p) => p.completed).length;
  $('st-started').textContent = ''; $('st-done').textContent = '';
  countUp($('st-started'), started); countUp($('st-done'), done);

  const pick = all.find((p) => !p.completed) ?? all[0];
  if (pick) {
    heroItem = { p: pick, it: byId.get(pick.id)! };
    heroFill(pick, heroItem.it);
    const rest = all.filter((p) => p !== pick);
    if (rest.length) {
      const cards = rest.map((p) => readingCard(p, byId.get(p.id)!));
      $('reading-list').replaceChildren(...cards);
      paintFallbacks($('reading-list'));
      $('reading-count').textContent = `· ${rest.length}`;
      $('reading').hidden = false;
      if (fxEnabled()) gsap.from(cards, { opacity: 0, x: 18, duration: 0.45, stagger: 0.06, clearProps: 'all' });
    }
  } else {
    $('hero-skel').hidden = true;
    $('hero-face').textContent = FACES[Math.floor(Math.random() * FACES.length)];
    $('hero-empty').hidden = false;
  }
  if (state.sort === 'recent') render();
})();

// ------------------------------------------------------------------ command palette (Ctrl/Cmd K)
interface Entry { label: string; hint?: string; it?: Item; run: () => void }
const pal = $('palette'), pin = $<HTMLInputElement>('palette-input'), plist = $('palette-list');
let entries: Entry[] = [], active = 0;

const commands = (): Entry[] => [
  { label: 'random title', hint: 'surprise me', run: openRandom },
  ...(heroItem ? [{ label: 'continue reading', hint: heroItem.it.title, run: () => { location.href = readerHref(heroItem!.it.title, heroItem!.p.volume); } }] : []),
  { label: state.view === 'grid' ? 'switch to list view' : 'switch to grid view', run: () => { state.view = state.view === 'grid' ? 'list' : 'grid'; localStorage.setItem('kogane:view', state.view); render(); } },
  { label: fxEnabled() ? 'turn effects off' : 'turn effects on', run: flipFx },
  { label: 'scroll to top', run: scrollTop },
];

function paletteEntries(q: string): Entry[] {
  if (q.startsWith('>')) { const c = q.slice(1).trim().toLowerCase(); return commands().filter((e) => e.label.includes(c)); }
  if (!q.trim()) {
    const rec = [...recent].sort((a, b) => a[1] - b[1]).slice(0, 5).map(([id]) => byId.get(id)!).filter(Boolean);
    return [...rec.map((it) => ({ label: it.title, hint: 'recently read', it, run: () => { location.href = it.el.href; } })), ...commands()];
  }
  return fuse.search(q.trim(), { limit: 8 }).map(({ item: it }) => ({ label: it.title, hint: [it.kind, it.year || '', it.tags.slice(0, 2).join(', ')].filter(Boolean).join(' · '), it, run: () => { location.href = it.el.href; } }));
}
function drawPalette() {
  entries = paletteEntries(pin.value);
  active = Math.min(active, Math.max(0, entries.length - 1));
  const lis = entries.map((e, i) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option'); li.dataset.i = String(i);
    li.className = 'flex items-center gap-3 px-4 py-2 cursor-pointer text-[13px] text-neutral-400 aria-selected:bg-neutral-800/70 aria-selected:text-white';
    li.setAttribute('aria-selected', String(i === active));
    if (e.it) li.append(mini(e.it.title, e.it.cover, 28));
    else { const ic = document.createElement('span'); ic.className = 'w-7 text-center text-neutral-600'; ic.textContent = '›'; li.append(ic); }
    const l = document.createElement('span'); l.className = 'truncate'; l.textContent = e.label;
    const h = document.createElement('span'); h.className = 'ml-auto pl-3 text-[10px] text-neutral-600 truncate max-w-[40%]'; h.textContent = e.hint ?? '';
    li.append(l, h);
    li.addEventListener('mousemove', () => { if (active !== i) { active = i; mark(); } });
    li.addEventListener('click', () => e.run());
    return li;
  });
  if (!lis.length) { const li = document.createElement('li'); li.className = 'px-4 py-6 text-center text-xs text-neutral-600'; li.textContent = 'no matches'; lis.push(li); }
  plist.replaceChildren(...lis);
  paintFallbacks(plist);
}
function mark() { [...plist.children].forEach((c, i) => c.setAttribute('aria-selected', String(i === active))); plist.children[active]?.scrollIntoView({ block: 'nearest' }); }
function openPalette() {
  pal.hidden = false; pin.value = ''; active = 0; drawPalette(); pin.focus(); lenis?.stop();
  if (fxEnabled()) { gsap.fromTo('#palette-box', { y: -14, opacity: 0, scale: 0.98 }, { y: 0, opacity: 1, scale: 1, duration: 0.2, ease: 'power2.out' }); gsap.fromTo('#palette-backdrop', { opacity: 0 }, { opacity: 1, duration: 0.2 }); }
}
function closePalette() { pal.hidden = true; lenis?.start(); }
$('open-palette').addEventListener('click', openPalette);
$('palette-backdrop').addEventListener('click', closePalette);
pin.addEventListener('input', () => { active = 0; drawPalette(); });
pin.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, entries.length); mark(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + entries.length) % Math.max(1, entries.length); mark(); }
  else if (e.key === 'Enter') { e.preventDefault(); entries[active]?.run(); if (entries[active] && !entries[active].it) closePalette(); }
});
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); pal.hidden ? openPalette() : closePalette(); return; }
  if (e.key === 'Escape' && !pal.hidden) { closePalette(); return; }
  const tag = (e.target as HTMLElement).tagName;
  if (e.key === '/' && tag !== 'INPUT' && tag !== 'SELECT' && pal.hidden) { e.preventDefault(); search.focus(); search.select(); }
});

void asciiCover; // sigils are painted through paintFallbacks
