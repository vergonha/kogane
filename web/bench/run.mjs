// PDF loading benchmark. Every scenario runs in a fresh Edge profile (cold cache, clean memory).
//   npm run bench:pdf                 default matrix
//   node bench/run.mjs --quick        smaller matrix
//   node bench/run.mjs --assert       exit 1 if the chosen strategy misses the budgets below
//   node bench/run.mjs --only=ranged  filter by scenario name substring
import { chromium, devices } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServers } from './server.mjs';
import * as serverMod from './server.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];

const PROFILES = {
  wifi: { latency: 20, down: 12.5e6, mobile: false },
  'real-desktop': { mobile: false },                       // real network, no shaping
  'real-mobile': { mobile: true },                         // real network, Pixel 7 emulation + CPU 4x slower   // 100 Mbit/s
  '4g': { latency: 80, down: 2.5e6, mobile: true },     // 20 Mbit/s, Pixel 7, CPU 4x slower
  '3g': { latency: 150, down: 0.75e6, mobile: true },   // 6 Mbit/s
};
const D = { chunk: 262144, initial: 262144, tail: 524288, min: 524288 };
const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('&');
const S = {
  'native (today, real CORS)':      { cors: 'real', p: { strategy: 'native' }, slow: true },
  'native (bucket CORS fixed)':     { cors: 'open', p: { strategy: 'native' }, slow: true },
  'ranged 64K naive':               { cors: 'real', p: { strategy: 'ranged', chunk: 65536, initial: 65536, tail: 0, min: 65536 } },
  'ranged 256K, no tail':           { cors: 'real', p: { strategy: 'ranged', ...D, tail: 0 } },
  'ranged 256K/512K reads (old default)': { cors: 'real', p: { strategy: 'ranged', ...D } },
  'ranged DEFAULT 1M reads, tail 1M': { cors: 'real', p: { strategy: 'ranged', chunk: 262144, initial: 524288, tail: 1048576, min: 1048576 }, chosen: true },
  'ranged 2M reads, tail 1M':       { cors: 'real', p: { strategy: 'ranged', chunk: 524288, initial: 524288, tail: 1048576, min: 2097152 } },
  'ranged exact (bucket CORS fixed)': { cors: 'open', p: { strategy: 'ranged', mode: 'exact', ...D } },
};

const realFile = opt('real');
const realUrls = realFile ? JSON.parse(fs.readFileSync(realFile, 'utf8')) : null;
let pdfPath = path.resolve(`bench/.data/${opt('file') ?? 'synthetic'}.pdf`);
if (!realUrls && !fs.existsSync(pdfPath)) { console.error('missing synthetic pdf: node bench/make-pdf.mjs 210'); process.exit(2); }
const srv = await startServers({ pdfPath, distDir: path.resolve('bench/.dist'), realUrls });
const APP = serverMod.APP;
console.log(realUrls ? `REAL R2 files: ${realUrls.length}` : `pdf: ${(srv.size / 1e6).toFixed(1)} MB (${opt('file') ?? 'synthetic'})`);

function memory(token) {
  const ps = `$p = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${token}*' }; ` +
    `$ws=0;$pv=0;foreach($x in $p){ $q = Get-Process -Id $x.ProcessId -ErrorAction SilentlyContinue; if($q){$ws+=$q.WorkingSet64;$pv+=$q.PrivateMemorySize64} }; ` +
    `Write-Output "$ws $pv $($p.Count)"`;
  const [ws, pv, n] = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().split(' ').map(Number);
  return { ws, pv, n };
}
const mb = (n) => (n / 1048576).toFixed(0);

async function run(profileName, name, sc) {
  const prof = PROFILES[profileName];
  srv.reset(); srv.state.cors = sc.cors; srv.state.rate = 0; srv.state.latency = 0;
  const token = `kbench${Date.now()}`;
  const dir = path.join(os.tmpdir(), token);
  const device = prof.mobile ? devices['Pixel 7'] : { viewport: { width: 1280, height: 800 } };
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'msedge', headless: true, ...device });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  const fileReqs = new Set(); let wire = 0;
  cdp.on('Network.requestWillBeSent', (e) => { if (/\/file\.pdf|r2\.cloudflarestorage\.com/.test(e.request.url)) fileReqs.add(e.requestId); });
  cdp.on('Network.dataReceived', (e) => { if (fileReqs.has(e.requestId)) wire += e.encodedDataLength || e.dataLength; });
  if (prof.mobile) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  // warm the (cacheable) pdf.js worker + bundle un-throttled so we time the loading strategy, not the 1MB worker
  const host = realUrls ? 'localhost' : '127.0.0.1';
  await page.goto(`http://${host}:${APP}/harness.html?warm=1`);
  await page.waitForTimeout(800);
  srv.reset();
  // synthetic: shape the link on the server (the pdf.js worker's fetches ignore page-level CDP throttling)
  if (!realUrls) { srv.state.latency = prof.latency; srv.state.rate = prof.down; } else { srv.state.latency = 0; srv.state.rate = 0; }

  const marks = {};
  await page.exposeFunction('__sync', async (stage) => {
    await new Promise((r) => setTimeout(r, 350));
    marks[stage] = { bytes: realUrls ? wire : srv.state.wire, requests: realUrls ? fileReqs.size : srv.state.requests, ...memory(token) };
  });
  const url = `http://${host}:${APP}/harness.html?run=1&${q(sc.p)}${sc.file != null ? `&url=${encodeURIComponent(`/pdf?i=${sc.file}`)}` : ''}`;
  const timeout = (sc.slow ? 240 : 90) * 1000;
  let result;
  try {
    // a fresh navigation re-runs the harness; a scenario starts when __sync('start') fires
    await page.goto(url);
    await page.waitForFunction(() => window.__result, null, { timeout });
    result = await page.evaluate(() => window.__result);
  } catch (e) { result = { error: `timeout/err: ${e.message.split('\n')[0]}` }; }
  await ctx.close();
  fs.rmSync(dir, { recursive: true, force: true });

  const m0 = marks.start;
  const delta = (s) => (marks[s] && m0 ? marks[s] : null);
  return {
    profile: profileName, name, error: result.error,
    pages: result.pages,
    tFirst: result.tFirst, tSeq5: result.tSeq5, tJump: result.tJump,
    stats: result.stats, length: result.stats?.length, bytesFirst: delta('first')?.bytes, bytesSeq: delta('seq')?.bytes, bytesJump: delta('jump')?.bytes,
    reqFirst: delta('first')?.requests, reqJump: delta('jump')?.requests,
    wsFirst: m0 && delta('first') ? delta('first').ws - m0.ws : null,
    wsJump: m0 && delta('jump') ? delta('jump').ws - m0.ws : null,
    pvJump: m0 && delta('jump') ? delta('jump').pv - m0.pv : null,
    procs: m0?.n,
  };
}

const wantProfiles = (opt('profiles') ?? (realUrls ? 'real-mobile' : flag('quick') ? '4g' : 'wifi,4g')).split(',');
if (realUrls) {
  const idx = (opt('idx') ?? realUrls.map((_, i) => i).join(',')).split(',').map(Number);
  const strategies = (opt('strats') ?? 'DEFAULT').split(',');
  for (const k of Object.keys(S)) delete S[k];
  for (const i of idx) for (const st of strategies) {
    const base = st === 'native' || st === 'native-lazy' ? { strategy: st } : { strategy: 'ranged', chunk: 262144, initial: 524288, tail: 1048576, min: 1048576, ...(st === 'exact' ? { mode: 'exact' } : {}) };
    S[`file#${i} ${st}`] = { cors: 'real', file: i, p: base, slow: false, chosen: st === 'DEFAULT' };
  }
}
const only = opt('only');
const rows = [];
for (const p of wantProfiles) {
  for (const [name, sc] of Object.entries(S)) {
    if (only && !name.includes(only)) continue;
    if (flag('quick') && sc.slow && p !== '4g') continue;
    if (p === '3g' && sc.slow) continue; // a 130MB download at 6 Mbit/s takes minutes; 4g already shows it
    process.stdout.write(`[${p}] ${name} ... `);
    const r = await run(p, name, sc);
    rows.push(r);
    if (r.stats) console.log(JSON.stringify(r.stats), 'wire@end', mb(r.bytesJump ?? 0), 'MB');
    console.log(r.error ? `ERROR ${r.error}` : `first ${(r.tFirst / 1000).toFixed(1)}s, ${mb(r.bytesFirst)} MB`);
  }
}
fs.writeFileSync('bench/results.json', JSON.stringify({ size: srv.size, rows }, null, 2));

const s = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`);
const m = (b) => (b == null ? '—' : `${mb(b)}`);
const pct = (r) => (r.length && r.bytesFirst != null ? ` (${Math.round((100 * r.bytesFirst) / r.length)}%)` : '');
console.log(`\n| profile | strategy | 1st page | +5 pages | jump p.${rows.find((r) => r.pages)?.pages ? Math.floor(rows.find((r) => r.pages).pages * 0.8) : '?'} | MB @1st | MB @jump | req @jump | ΔRAM(ws) @jump MB | ΔRAM(commit) @jump MB |`);
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.profile} | ${r.name} | ${r.error ? 'ERR' : s(r.tFirst)} | ${s(r.tSeq5)} | ${s(r.tJump)} | ${m(r.bytesFirst)}${pct(r)} | ${m(r.bytesJump)} | ${r.reqJump ?? '—'} | ${m(r.wsJump)} | ${m(r.pvJump)} |`);

if (flag('assert')) {
  // budgets for the chosen strategy on a mobile 4g profile with a ~130MB volume
  const chosen = Object.keys(S).find((k) => S[k].chosen);
  const r = rows.find((x) => x.profile === '4g' && x.name === chosen);
  const fails = [];
  if (!r || r.error) fails.push('chosen strategy did not run');
  else {
    if (r.tFirst > 4000) fails.push(`first page ${s(r.tFirst)} > 4s`);
    if (r.bytesFirst > srv.size * 0.05) fails.push(`${m(r.bytesFirst)}MB fetched for the first page (> 5% of the file)`);
    if (r.tSeq5 > 5000) fails.push(`5 sequential pages took ${s(r.tSeq5)} > 5s`);
    if (r.bytesJump > srv.size * 0.1) fails.push(`${m(r.bytesJump)}MB fetched after a jump (> 10% of the file)`);

    // memory must not grow with the file: same scenario on a tiny pdf, compare working sets
    const big = srv.size;
    const small = path.resolve('bench/.data/small.pdf');
    if (!fs.existsSync(small)) fails.push('missing bench/.data/small.pdf (node bench/make-pdf.mjs 6 packed bench/.data/small.pdf)');
    else {
      srv.setPdf(small);
      const rs = await run('4g', 'small-file memory baseline', S[chosen]);
      console.log(`memory: ${m(big)}MB file -> +${m(r.wsJump)}MB RAM | ${m(srv.size)}MB file -> +${m(rs.wsJump)}MB RAM`);
      if (r.wsJump - rs.wsJump > 60 * 1048576) fails.push(`RAM grows with the file: +${m(r.wsJump - rs.wsJump)}MB for a ${m(big)}MB file`);
    }
  }
  if (fails.length) { console.error('\nBUDGET FAILED:\n- ' + fails.join('\n- ')); srv.close(); process.exit(1); }
  console.log('\nbudgets OK');
}
srv.close();
