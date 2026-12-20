// Builds a synthetic manga-like PDF: N pages, each a big JPEG, not linearized, xref at the end
// (same shape as the real volumes: 60-130 MB, PDF 1.3/1.7). JPEGs come from the browser canvas.
//   node bench/make-pdf.mjs [pages=110] [outfile=bench/.data/synthetic.pdf]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const pages = Number(process.argv[2] ?? 110);
const layout = process.argv[3] ?? 'packed'; // packed: page dicts at the end (like the real volumes) | flat: interleaved (worst case)
const out = process.argv[4] ?? `bench/.data/${layout === 'packed' ? 'synthetic' : 'synthetic-flat'}.pdf`;
const W = 1100, H = 1600, VARIANTS = 24;

fs.mkdirSync(path.dirname(out), { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage();
const jpegs = await page.evaluate(async ({ W, H, VARIANTS }) => {
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d');
  const res = [];
  for (let v = 0; v < VARIANTS; v++) {
    const img = ctx.createImageData(W, H);
    let s = 1234567 + v * 7919;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < img.data.length; i += 4) {
      const x = (i / 4) % W, y = Math.floor(i / 4 / W);
      const base = 140 + 90 * Math.sin(x / 90 + v) * Math.cos(y / 70);
      const n = (rnd() - 0.5) * 70;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, base + n));
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    res.push(btoa(bin));
  }
  return res;
}, { W, H, VARIANTS });
await browser.close();

const imgs = jpegs.map((b) => Buffer.from(b, 'base64'));
const avg = imgs.reduce((n, b) => n + b.length, 0) / imgs.length;
console.log(`jpeg variants: ${imgs.length}, avg ${(avg / 1e6).toFixed(2)} MB -> ~${((avg * pages) / 1e6).toFixed(0)} MB`);

const fd = fs.openSync(out, 'w');
let pos = 0;
const offsets = [];
const w = (b) => { b = typeof b === 'string' ? Buffer.from(b, 'latin1') : b; fs.writeSync(fd, b); pos += b.length; };
const obj = (id, body) => { offsets[id] = pos; w(`${id} 0 obj\n${body}\nendobj\n`); };

w('%PDF-1.3\n%\xe2\xe3\xcf\xd3\n');
const kids = [], late = [];
for (let p = 0; p < pages; p++) {
  const img = 3 + 3 * p, content = img + 1, pg = img + 2, jpeg = imgs[p % imgs.length];
  offsets[img] = pos;
  w(`${img} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  w(jpeg); w('\nendstream\nendobj\n');
  const cs = 'q 550 0 0 800 0 0 cm /Im0 Do Q';
  obj(content, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
  const pgBody = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 550 800] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`;
  if (layout === 'flat') obj(pg, pgBody); else late.push([pg, pgBody]);
  kids.push(`${pg} 0 R`);
}
for (const [id, body] of late) obj(id, body);
obj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`);
obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
const total = 3 + 3 * pages;
const xref = pos;
let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
w(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
fs.closeSync(fd);
console.log(`wrote ${out}: ${(pos / 1e6).toFixed(1)} MB, ${pages} pages`);
