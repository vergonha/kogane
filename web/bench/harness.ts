// Runs one cold scenario with the SAME loader + renderer the reader uses, and reports timings.
import { openPdf, type OpenOpts } from '../src/reader/pdfsource';
import { renderPage } from '../src/reader/render';

declare global { interface Window { __sync: (stage: string) => Promise<void>; __result: unknown } }

const q = new URLSearchParams(location.search);
const num = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
const opts: OpenOpts = {
  strategy: (q.get('strategy') as OpenOpts['strategy']) ?? 'ranged', mode: (q.get('mode') as OpenOpts['mode']) ?? undefined,
  chunk: num('chunk'), initial: num('initial'), tail: num('tail'), minRequest: num('min'), concurrency: num('conc'),
};
for (const k of Object.keys(opts) as Array<keyof OpenOpts>) if (opts[k] === undefined) delete opts[k];

const canvas = document.getElementById('c') as HTMLCanvasElement;
const WIDTH = Math.min(720, innerWidth);
const now = () => performance.now();

async function show(doc: Awaited<ReturnType<typeof openPdf>>['doc'], n: number) {
  const page = await doc.getPage(n);
  await renderPage(page, canvas, WIDTH).promise;
  page.cleanup();
}

if (q.has('run')) (async () => {
  const r: Record<string, unknown> = { opts };
  try {
    await window.__sync('start');
    const t0 = now();
    const h = await openPdf(q.get('url') ?? '/pdf', opts);
    r.tOpen = now() - t0;
    await show(h.doc, 1);
    r.tFirst = now() - t0;
    r.pages = h.doc.numPages;
    await window.__sync('first');

    const t1 = now();
    for (let p = 2; p <= 6; p++) await show(h.doc, p);
    r.tSeq5 = now() - t1;
    await window.__sync('seq');

    const t2 = now();
    await show(h.doc, Math.floor(h.doc.numPages * 0.8));
    r.tJump = now() - t2;
    await window.__sync('jump');

    r.stats = { ...h.stats };
    h.destroy();
  } catch (e) {
    r.error = String((e as Error)?.stack ?? e);
  }
  window.__result = r;
})();
