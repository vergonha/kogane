/**
 * Loads a PDF by parts instead of downloading the whole file.
 *
 * Why this exists: volumes are 60-130 MB, not linearized, and the R2 bucket's CORS does not
 * expose Content-Range nor allow the preflight of explicit ranges ("bytes=a-b"). With the stock
 * pdf.js loader the browser can't see that ranges work, so it streams the WHOLE file into memory.
 *
 * What we do instead (no server change, `/pdf` auth + presign flow untouched):
 *  1. GET /pdf with `Range: bytes=0-`  ("open" ranges are CORS-safelisted: no preflight).
 *     The redirect target (presigned URL) is read from `res.url`, the file size from Content-Length,
 *     and we keep only the first bytes: the stream is cancelled right after.
 *  2. Every later read is `Range: bytes=N-` straight to the presigned URL, reading only what pdf.js
 *     asked for (rounded up to `minRequest`) and cancelling the stream afterwards.
 *  3. The URL lives 15 min: on 401/403 it is re-resolved through /pdf and the read is retried.
 * Numbers behind the defaults: see web/bench (npm run bench:pdf).
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface OpenOpts {
  /** 'native' = stock pdf.js loader (what the reader did before); kept for the benchmark */
  strategy?: 'native' | 'native-lazy' | 'ranged';
  /** 'open' = `bytes=N-` + cancel (works with today's CORS). 'exact' = `bytes=a-b` (needs CORS preflight allowed) */
  mode?: 'open' | 'exact';
  chunk?: number;
  initial?: number;
  tail?: number;
  minRequest?: number;
  concurrency?: number;
}

// chosen from the benchmark, see web/bench/RESULTS.md
export const DEFAULTS = { chunk: 256 * 1024, initial: 512 * 1024, tail: 1024 * 1024, minRequest: 1024 * 1024, concurrency: 6 };

export interface PdfStats { requests: number; bytesRead: number; resolves: number; length: number }
export interface PdfHandle { doc: PDFDocumentProxy; stats: PdfStats; destroy(): void; onError(cb: (e: Error) => void): void }

const alignUp = (n: number, c: number) => Math.ceil(n / c) * c;
const alignDown = (n: number, c: number) => Math.floor(n / c) * c;

class Source {
  url = '';
  length = 0;
  stats: PdfStats = { requests: 0, bytesRead: 0, resolves: 0, length: 0 };
  private have = new Set<number>();
  private queue: Array<() => void> = [];
  private active = 0;
  private refreshing?: Promise<void>;
  private ac = new AbortController();
  fatal?: (e: Error) => void;

  constructor(private pdfUrl: string, private o: Required<Omit<OpenOpts, 'strategy'>>) {}

  /** step 1: resolve the presigned URL + size, and return the head of the file */
  async start(): Promise<Uint8Array> {
    const res = await this.resolve();
    this.url = res.url;
    const cl = Number(res.headers.get('Content-Length'));
    if (!cl) { res.body?.cancel(); throw new Error('no content-length'); }
    this.length = this.stats.length = cl;
    const want = Math.min(this.length, alignUp(this.o.initial, this.o.chunk));
    const head = await this.drain(res, want);
    this.mark(0, head.length);
    return head;
  }

  /** GET /pdf (same-origin, cookies) -> follows the 307 to the presigned URL; only headers are used */
  private async resolve(): Promise<Response> {
    this.stats.resolves++;
    this.stats.requests++;
    const res = await fetch(this.pdfUrl, { headers: { Range: 'bytes=0-' }, signal: this.ac.signal });
    const type = res.headers.get('Content-Type') ?? '';
    if (!res.ok || !/pdf|octet-stream/i.test(type)) { res.body?.cancel(); throw new Error(res.ok ? 'not a pdf (session expired?)' : `HTTP ${res.status}`); }
    return res;
  }

  private async refresh() {
    this.refreshing ??= (async () => { const r = await this.resolve(); this.url = r.url; r.body?.cancel(); })().finally(() => { this.refreshing = undefined; });
    await this.refreshing;
  }

  /** read exactly `need` bytes from the stream, then cancel it so the server stops sending */
  private async drain(res: Response, need: number): Promise<Uint8Array> {
    const out = new Uint8Array(need);
    let got = 0;
    const reader = res.body!.getReader();
    while (got < need) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.length, need - got);
      out.set(value.subarray(0, take), got);
      got += take;
    }
    if (got >= need) reader.cancel().catch(() => {});
    this.stats.bytesRead += got;
    return got === need ? out : out.subarray(0, got);
  }

  private mark(begin: number, bytes: number) {
    for (let c = Math.floor(begin / this.o.chunk); c * this.o.chunk < begin + bytes; c++) this.have.add(c);
  }

  /** how far to read for a pdf.js request [begin,end): at least minRequest, chunk aligned, minus chunks we already hold */
  expand(begin: number, end: number) {
    const { chunk, minRequest } = this.o;
    let e = Math.min(this.length, begin + alignUp(Math.max(end - begin, minRequest), chunk));
    while (e - chunk > end && this.have.has((e - chunk) / chunk)) e -= chunk;
    return e;
  }

  read(begin: number, end: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const run = () => {
        this.active++;
        this.once(begin, end, true).then((b) => { this.mark(begin, b.length); resolve(b); }, reject)
          .finally(() => { this.active--; this.queue.shift()?.(); });
      };
      this.active < this.o.concurrency ? run() : this.queue.push(run);
    });
  }

  private async once(begin: number, end: number, retry: boolean): Promise<Uint8Array> {
    const range = this.o.mode === 'exact' ? `bytes=${begin}-${end - 1}` : `bytes=${begin}-`;
    this.stats.requests++;
    let res: Response;
    try {
      res = await fetch(this.url, { headers: { Range: range }, signal: this.ac.signal });
    } catch (e) {
      if (retry && !this.ac.signal.aborted) { await this.refresh(); return this.once(begin, end, false); }
      throw e;
    }
    if (res.status === 401 || res.status === 403) {
      res.body?.cancel();
      if (retry) { await this.refresh(); return this.once(begin, end, false); }
    }
    if (res.status !== 206 && !(res.status === 200 && begin === 0)) { res.body?.cancel(); throw new Error(`range read failed: HTTP ${res.status}`); }
    return this.drain(res, end - begin);
  }

  abort() { this.ac.abort(); }
}

class RangeTransport extends pdfjs.PDFDataRangeTransport {
  constructor(private src: Source, length: number, initial: Uint8Array) { super(length, initial); }
  requestDataRange(begin: number, end: number) {
    this.src.read(begin, this.src.expand(begin, end)).then(
      (chunk) => { try { this.onDataRange(begin, chunk); } catch { /* pdf.js already cancelled this range reader (page change): data is dropped, harmless */ } },
      (err) => this.src.fatal?.(err instanceof Error ? err : new Error(String(err))),
    );
  }
  abort() { this.src.abort(); }
}

export async function openPdf(pdfUrl: string, opts: OpenOpts = {}): Promise<PdfHandle> {
  if (opts.strategy === 'native' || opts.strategy === 'native-lazy') {
    const lazy = opts.strategy === 'native-lazy';
    const task = pdfjs.getDocument({ url: pdfUrl, isEvalSupported: false, ...(lazy ? { disableAutoFetch: true, disableStream: true, rangeChunkSize: 1 << 20 } : {}) });
    const doc = await task.promise;
    return { doc, stats: { requests: 1, bytesRead: 0, resolves: 0, length: 0 }, destroy: () => { task.destroy(); }, onError: () => {} };
  }

  const o = { mode: 'open' as const, ...DEFAULTS, ...opts } as Required<Omit<OpenOpts, 'strategy'>>;
  const src = new Source(pdfUrl, o);
  const head = await src.start();

  // the xref/trailer live at the end of the file: fetch them in parallel with pdf.js bootstrapping
  let tailPromise: Promise<void> = Promise.resolve();
  const tailBegin = alignDown(Math.max(0, src.length - o.tail), o.chunk);
  const transport = new RangeTransport(src, src.length, head);
  if (o.tail > 0 && tailBegin >= head.length) {
    tailPromise = src.read(tailBegin, src.length).then((b) => transport.onDataRange(tailBegin, b)).catch(() => {});
  }

  const task = pdfjs.getDocument({
    range: transport, length: src.length, rangeChunkSize: o.chunk,
    disableAutoFetch: true, disableStream: true, isEvalSupported: false,
  });
  const handlers: Array<(e: Error) => void> = [];
  src.fatal = (e) => { handlers.forEach((h) => h(e)); task.destroy(); };
  const doc = await task.promise;
  void tailPromise;
  return { doc, stats: src.stats, destroy: () => { src.abort(); task.destroy(); }, onError: (cb) => { handlers.push(cb); } };
}
