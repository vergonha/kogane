import './styles.css';
import { gsap } from 'gsap';
import { applyFx, fxEnabled, toggleFx, smoothScroll, stopSmooth, pointerFx, scramble, toast } from './lib/fx';
import { paintFallbacks } from './lib/ascii';
import { completeProgress, deleteProgress } from './lib/api';
import { downloadHref, readerHref, sortVolumes, volLabel } from './lib/volumes';

applyFx();
smoothScroll();

interface Cfg { title: string; volumes: string[]; progress: { Volume: string; Page: number; Completed: boolean } | null }
const cfg = (window as unknown as { MANGA_CONFIG: Cfg }).MANGA_CONFIG;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---- header: skeleton -> blur-up cover, backdrop, sigil fallback
paintFallbacks();
const cover = $('cover');
const img = cover.querySelector<HTMLImageElement>('img.cover-img');
const bd = $('backdrop');
function coverOk() {
  cover.classList.add('is-loaded');
  const src = bd.dataset.cover;
  if (src) { bd.style.backgroundImage = `url(${JSON.stringify(src)})`; requestAnimationFrame(() => { bd.style.opacity = '0.28'; }); }
}
if (img) {
  if (img.complete) (img.naturalWidth ? coverOk : () => cover.classList.add('is-failed'))();
  else { img.addEventListener('load', coverOk, { once: true }); img.addEventListener('error', () => cover.classList.add('is-failed'), { once: true }); }
}

pointerFx(document.body);
scramble($('brand'), 'ap0calypse', 700);
scramble($('manga-title'), $('manga-title').textContent ?? '', 700);
if (fxEnabled()) gsap.to('.reveal', { opacity: 1, y: 0, duration: 0.55, stagger: 0.07, delay: 0.15, ease: 'power3.out' });
else gsap.set('.reveal', { opacity: 1, y: 0 });

const fxLabel = () => { $('fx-label').textContent = fxEnabled() ? ' fx on' : ' fx off'; };
fxLabel();
$('fx').addEventListener('click', () => { const on = toggleFx(); on ? smoothScroll() : stopSmooth(); fxLabel(); toast(`effects ${on ? 'on' : 'off'}`); });

// ---- description clamp
const desc = $('manga-description'), dtoggle = $('description-toggle');
requestAnimationFrame(() => { if (desc.scrollHeight > desc.clientHeight + 1) dtoggle.hidden = false; });
dtoggle.addEventListener('click', () => {
  const open = desc.classList.toggle('line-clamp-5') === false;
  dtoggle.setAttribute('aria-expanded', String(open));
  dtoggle.textContent = open ? 'show less ⌃' : 'read more ⌄';
});

// ---- volumes
let progress = cfg.progress;
let asc = true, view: 'list' | 'grid' = 'list', query = '';
const base = sortVolumes(cfg.volumes ?? []);
const list = $('volume-list');

function statusOf(file: string, i: number, order: string[]) {
  if (!progress) return { kind: 'unread' as const };
  const cur = base.indexOf(progress.Volume);
  const mine = base.indexOf(file);
  if (progress.Completed) return { kind: 'read' as const };
  if (file === progress.Volume) return { kind: 'current' as const, page: progress.Page };
  if (cur >= 0 && mine < cur) return { kind: 'read' as const };
  void i; void order;
  return { kind: 'unread' as const };
}

function drawVolumes() {
  const q = query.trim().toLowerCase();
  const order = asc ? base : [...base].reverse();
  const rows = order.filter((f) => !q || volLabel(f).toLowerCase().includes(q));
  $('volume-count').textContent = base.length ? `· ${rows.length === base.length ? base.length : `${rows.length}/${base.length}`}` : '';
  $('volume-empty').hidden = rows.length > 0;
  list.className = view === 'list'
    ? 'rounded-lg border border-neutral-800/70 divide-y divide-neutral-800/50 overflow-hidden'
    : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5';

  const els = rows.map((file, i) => {
    const st = statusOf(file, i, order);
    const a = document.createElement('a');
    a.href = readerHref(cfg.title, file); a.title = file;
    const n = (volLabel(file).match(/(?:vol(?:ume)?\.?\s*)(\d+)/i) ?? volLabel(file).match(/\d+/) ?? [])[1] ?? (volLabel(file).match(/\d+/) ?? [])[0];
    const num = document.createElement('span'); num.className = 'text-neutral-600 text-xs shrink-0'; num.textContent = n ? `#${n.padStart(2, '0')}` : '#—';
    const label = document.createElement('span'); label.className = 'truncate'; label.textContent = volLabel(file);
    const tag = document.createElement('span'); tag.className = 'ml-auto shrink-0 text-[10px]';
    if (st.kind === 'current') { tag.textContent = `▶ page ${st.page}`; tag.className += ' text-neutral-200'; }
    else if (st.kind === 'read') { tag.textContent = '✓ read'; tag.className += ' text-neutral-600'; }
    else tag.textContent = '›';
    // download link sits next to the row, not inside it: anchors can't nest.
    const dl = document.createElement('a');
    dl.href = downloadHref(cfg.title, file); dl.title = `download ${volLabel(file)}`;
    dl.setAttribute('aria-label', `download ${volLabel(file)}`); dl.textContent = '↓';
    const row = document.createElement('div');
    if (view === 'list') {
      a.className = `flex-1 min-w-0 flex items-center gap-3 px-4 py-2.5 text-sm transition hover:bg-neutral-800/30 hover:text-white ${st.kind === 'current' ? 'bg-neutral-800/30 text-white' : st.kind === 'read' ? 'text-neutral-500' : 'text-neutral-300'}`;
      a.append(num, label, tag);
      dl.className = 'shrink-0 flex items-center px-4 text-sm text-neutral-600 transition hover:bg-neutral-800/30 hover:text-white';
      row.className = 'flex items-stretch';
    } else {
      a.className = `h-full flex flex-col gap-1 rounded-lg border p-3 pr-8 text-sm transition hover:border-neutral-500 hover:text-white ${st.kind === 'current' ? 'border-neutral-500 bg-neutral-800/30 text-white' : 'border-neutral-800 text-neutral-300'} ${st.kind === 'read' ? 'opacity-60' : ''}`;
      tag.className = tag.className.replace('ml-auto', '');
      a.append(num, label, tag);
      dl.className = 'absolute top-1.5 right-1.5 px-2 py-1 text-sm text-neutral-600 transition hover:text-white';
      row.className = 'relative';
    }
    row.append(a, dl);
    return row;
  });
  list.replaceChildren(...els);
  if (fxEnabled()) gsap.from(els.slice(0, 24), { opacity: 0, y: 8, duration: 0.3, stagger: 0.018, clearProps: 'all' });
}

// ---- primary action + progress
function drawAction() {
  const matched = progress && base.includes(progress.Volume) ? progress.Volume : null;
  const prim = $<HTMLAnchorElement>('primary');
  if (matched) {
    prim.href = readerHref(cfg.title, matched);
    prim.textContent = `▶ continue · ${volLabel(matched)}`;
    $('resume-meta').hidden = false;
    $('resume-bar').style.width = `${Math.max(4, (base.indexOf(matched) + 1) / base.length * 100)}%`;
    $('resume-text').textContent = progress!.Completed ? 'finished' : `volume ${base.indexOf(matched) + 1} of ${base.length} · page ${progress!.Page}`;
    $('mark-done').hidden = !!progress!.Completed; $('reset').hidden = false;
  } else if (base.length) {
    prim.href = readerHref(cfg.title, base[0]); prim.textContent = '▶ start reading';
    $('resume-meta').hidden = true; $('mark-done').hidden = true; $('reset').hidden = true;
  } else { prim.remove(); }
  $('action-skel').hidden = true; $('action-row').hidden = false;
}

$('mark-done').addEventListener('click', async () => {
  try { const r = await completeProgress(cfg.title); if (!r.ok) throw 0; } catch { toast('could not save'); return; }
  if (progress) progress.Completed = true;
  toast('marked as finished'); drawAction(); drawVolumes();
});
$('reset').addEventListener('click', async () => {
  if (!confirm('reset reading progress for this title?')) return;
  try { const r = await deleteProgress(cfg.title); if (!r.ok) throw 0; } catch { toast('could not reset'); return; }
  progress = null; toast('progress reset'); drawAction(); drawVolumes();
});

// ---- controls
const vs = $<HTMLInputElement>('volume-search');
vs.addEventListener('input', () => { query = vs.value; drawVolumes(); });
$('vol-order').addEventListener('click', () => { asc = !asc; $('vol-order').textContent = asc ? '↑ oldest' : '↓ newest'; drawVolumes(); });
const setView = (v: 'list' | 'grid') => { view = v; $('vview-list').setAttribute('aria-pressed', String(v === 'list')); $('vview-grid').setAttribute('aria-pressed', String(v === 'grid')); drawVolumes(); };
$('vview-list').addEventListener('click', () => setView('list'));
$('vview-grid').addEventListener('click', () => setView('grid'));
addEventListener('keydown', (e) => {
  const t = (e.target as HTMLElement).tagName;
  if (e.key === '/' && t !== 'INPUT') { e.preventDefault(); vs.focus(); }
  if (e.key === 'Escape') vs.blur();
});

drawAction();
drawVolumes();
