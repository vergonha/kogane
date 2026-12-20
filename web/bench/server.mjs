// Two origins, like production: the "app" (serves /pdf, which 307-redirects) and "r2" (serves the bytes).
// cors = 'real'  -> what the real R2 bucket does today: ACAO ok, nothing exposed, preflight answered 403
// cors = 'open'  -> bucket configured for ranges (Range allowed, Content-Range exposed, preflight 204)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export let APP = 18080;
export const R2 = 18081;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mjs': 'text/javascript' };

export function startServers({ pdfPath, distDir, realUrls }) {
  if (realUrls) APP = 8080; // the real bucket's CORS only allows http://localhost:8080 and the prod origin
  let size = realUrls ? 0 : fs.statSync(pdfPath).size;
  const state = { cors: 'real', bytesSent: 0, wire: 0, requests: 0, expireAfter: 0, served: 0, latency: 0, rate: 0 };
  // one shared FIFO link: every response draws its bytes from the same budget (like a phone's radio)
  let nextFree = 0;
  const take = async (bytes) => {
    if (!state.rate) return;
    const t = Math.max(Date.now(), nextFree) + (bytes / state.rate) * 1000;
    nextFree = t;
    await sleep(t - Date.now());
  };

  const r2 = http.createServer(async (req, res) => {
    await sleep(state.latency);
    const origin = req.headers.origin;
    const cors = {};
    if (origin) cors['Access-Control-Allow-Origin'] = origin;
    if (state.cors === 'open') cors['Access-Control-Expose-Headers'] = 'Accept-Ranges, Content-Range, Content-Length, ETag';

    if (req.method === 'OPTIONS') {
      if (state.cors === 'real') { res.writeHead(403); return res.end(); }
      res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'range', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
    state.requests++;
    if (state.expireAfter && state.requests > state.expireAfter && !req.url.includes('fresh')) { res.writeHead(403, cors); return res.end('expired'); }

    let start = 0, end = size - 1, status = 200;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    if (m) { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; status = 206; }
    const headers = { ...cors, 'Content-Type': 'application/pdf', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    const rs = fs.createReadStream(pdfPath, { start, end, highWaterMark: 16384 });
    res.on('close', () => rs.destroy());
    try {
      for await (const chunk of rs) {
        if (res.destroyed) break;
        await take(chunk.length);
        if (res.destroyed) break;
        state.wire += chunk.length;
        if (!res.write(chunk)) await new Promise((r) => { const d = () => { res.off('drain', d); res.off('close', d); r(); }; res.once('drain', d); res.once('close', d); });
      }
      res.end();
    } catch { /* client went away */ }
  });

  const app = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${APP}`);
    if (u.pathname === '/pdf' && realUrls) {
      res.writeHead(307, { Location: realUrls[Number(u.searchParams.get('i') ?? 0)] });
      return res.end();
    }
    if (u.pathname === '/pdf') {
      await sleep(state.latency);
      state.served++;
      res.writeHead(307, { Location: `http://127.0.0.1:${R2}/file.pdf?sig=${state.served}${u.searchParams.get('fresh') ? '&fresh=1' : ''}` });
      return res.end();
    }
    const f = path.join(distDir, u.pathname === '/' ? 'harness.html' : u.pathname);
    if (!f.startsWith(distDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });

  const host = realUrls ? 'localhost' : '127.0.0.1';
  return new Promise((resolve) => r2.listen(R2, '127.0.0.1', () => app.listen(APP, host, () => resolve({
    state, get size() { return size; },
    setPdf: (p) => { pdfPath = p; size = fs.statSync(p).size; },
    reset: () => { state.bytesSent = 0; state.wire = 0; state.requests = 0; state.served = 0; },
    close: () => { r2.close(); app.close(); r2.closeAllConnections?.(); app.closeAllConnections?.(); },
  }))));
}
