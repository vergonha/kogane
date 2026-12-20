import { fxEnabled } from './fx';

export const SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
export function spinner(el: HTMLElement, label = ''): () => void {
  let i = 0;
  const id = setInterval(() => { el.textContent = `${SPIN[i++ % SPIN.length]} ${label}`; }, 80);
  return () => clearInterval(id);
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const RAMP = ['⠀', '⠂', '⠒', '⠲', '⠶', '⠾', '⡾', '⣾', '⣿'];
const randBraille = () => String.fromCharCode(0x2800 + ((Math.random() * 255) | 0) + 1);
const FONT = (px: number) => `${px}px "Segoe UI Symbol","Apple Braille","DejaVu Sans Mono","Noto Sans Symbols 2",monospace`;

/** deterministic braille "sigil" for titles without a cover: same title, same picture */
export function asciiCover(title: string, cols = 16, rows = 12): string {
  const r = rng(hash(title));
  const out: string[] = [];
  for (let y = 0; y < rows; y++) {
    let line = '';
    for (let x = 0; x < cols; x++) {
      const dx = Math.abs(x - cols / 2) / (cols / 2), dy = Math.abs(y - rows / 2) / (rows / 2);
      const v = Math.max(0, 1 - Math.hypot(dx, dy) * 0.9) * (0.35 + r() * 0.9);
      line += RAMP[Math.min(RAMP.length - 1, Math.floor(v * RAMP.length))];
    }
    out.push(line);
  }
  return out.join('\n');
}

/** fills every .cover-fallback inside root with a sigil built from its data-title */
export function paintFallbacks(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('.cover-fallback').forEach((f) => {
    if (f.dataset.done) return;
    f.dataset.done = '1';
    const pre = document.createElement('pre');
    pre.textContent = asciiCover(f.dataset.title ?? '');
    f.prepend(pre);
  });
}

/** portrait made of braille cells. sized from the parent width so it can never scroll. */
export function mountAsciiHero(canvas: HTMLCanvasElement, art: string[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const grid = art.map((l) => [...l]);
  const cols = Math.max(...grid.map((r) => r.length));
  const rows = grid.length;
  let cw = 8, ch = 16, font = 14, dpr = 1;
  let px = -999, py = -999;
  let start = performance.now();
  const flick = new Float64Array(cols * rows);
  const noise: (string | null)[] = new Array(cols * rows).fill(null);

  function size() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const maxW = Math.min(canvas.parentElement?.clientWidth ?? 400, 420);
    font = Math.max(9, Math.min(40, Math.floor(maxW / cols / 0.62)));
    ctx!.font = FONT(font);
    cw = ctx!.measureText('⣿').width || font * 0.6;
    if (cols * cw > maxW) { font = Math.floor(font * (maxW / (cols * cw))); ctx!.font = FONT(font); cw = ctx!.measureText('⣿').width || font * 0.6; }
    ch = cw * 2;
    canvas.style.width = `${cols * cw}px`;
    canvas.style.height = `${rows * ch}px`;
    canvas.width = Math.ceil(cols * cw * dpr);
    canvas.height = Math.ceil(rows * ch * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.font = FONT(font);
    ctx!.textBaseline = 'top';
  }

  function frame(now: number) {
    const t = now - start;
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 2; i++) flick[(Math.random() * flick.length) | 0] = now + 140;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const target = grid[y][x];
        if (!target || target === '⠀' || target === ' ') continue;
        const k = y * cols + x;
        const delay = (x + y * 1.4) * 38 + (hash(`${x},${y}`) % 220);
        if (t < delay) continue;
        let ch_ = target, a = 0.78;
        if (t < delay + 520) { ch_ = randBraille(); a = 0.45; }
        const dist = Math.hypot((x + 0.5) * cw - px, (y + 0.5) * ch - py) / cw;
        const boost = Math.max(0, 1 - dist / 5);
        if (boost > 0) {
          a += boost * 0.22;
          if (boost > 0.35 && Math.random() < 0.07) { noise[k] = randBraille(); setTimeout(() => { noise[k] = null; }, 90); }
        }
        if (flick[k] > now) a = 1;
        ctx!.fillStyle = `rgba(${a > 0.95 ? 255 : 150 + boost * 90},${a > 0.95 ? 255 : 150 + boost * 90},${a > 0.95 ? 255 : 150 + boost * 90},${Math.min(1, a)})`;
        ctx!.fillText(noise[k] ?? ch_, x * cw, y * ch);
      }
    }
  }

  let raf = 0, last = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return;
    last = now;
    frame(now);
  };
  const run = () => {
    cancelAnimationFrame(raf);
    if (fxEnabled() && !document.hidden) { start = performance.now(); raf = requestAnimationFrame(loop); }
    else { start = -1e9; frame(performance.now()); }
  };

  canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top; });
  canvas.addEventListener('pointerleave', () => { px = py = -999; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else run(); });
  new ResizeObserver(() => { size(); if (!fxEnabled()) frame(performance.now() + 1e9); }).observe(canvas.parentElement ?? canvas);
  size();
  run();
}

/** full-screen drifting braille aurora that leans toward the pointer. decorative only. */
export function mountAsciiField(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const CW = 12, CH = 24;
  let W = 0, H = 0, cols = 0, rows = 0;
  let px = -999, py = -999, raf = 0, last = 0;

  function size() {
    W = canvas.width = innerWidth; H = canvas.height = innerHeight;
    cols = Math.ceil(W / CW); rows = Math.ceil(H / CH);
    ctx!.font = FONT(20); ctx!.textBaseline = 'top';
  }
  function draw(now: number) {
    const t = now / 1000;
    ctx!.clearRect(0, 0, W, H);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const n = (Math.sin(x * 0.11 + t * 0.5) + Math.sin(y * 0.19 - t * 0.35) + Math.sin((x + y) * 0.07 + t * 0.22) + 3) / 6;
        const idx = Math.floor(Math.pow(n, 2.4) * RAMP.length);
        if (idx < 1) continue;
        const d = Math.hypot(x * CW - px, y * CH - py);
        const boost = Math.max(0, 1 - d / 220);
        ctx!.fillStyle = `rgba(190,190,190,${0.025 + n * 0.07 + boost * 0.35})`;
        ctx!.fillText(RAMP[Math.min(RAMP.length - 1, idx + (boost > 0.5 ? 1 : 0))], x * CW, y * CH);
      }
    }
  }
  const loop = (now: number) => { raf = requestAnimationFrame(loop); if (now - last > 42) { last = now; draw(now); } };
  const run = () => { cancelAnimationFrame(raf); if (fxEnabled() && !document.hidden) raf = requestAnimationFrame(loop); else draw(2000); };
  addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; });
  addEventListener('resize', () => { size(); run(); });
  document.addEventListener('visibilitychange', run);
  size(); run();
}

export const FACES = ['(x_x)', '(._.)', '(-_-;)', '(o_O)', '(;_;)'];
