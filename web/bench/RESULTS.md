# PDF loading: measurements

Harness: `npm run bench:pdf` (fresh Edge profile per scenario, Pixel 7 emulation + 4x CPU, link shaped server-side:
4g = 20 Mbit/s, 80 ms RTT). Synthetic file: 210 pages, 129 MB, packed layout. Budgets are enforced by `bench:pdf:assert`.

## Why not just load the file
The bucket CORS exposes no headers and rejects preflight (403), so cross-origin `bytes=a-b` ranges are blocked and stock
pdf.js cannot detect range support: it downloads the whole PDF. Only the open form `Range: bytes=N-` is CORS-safelisted;
the loader uses it and cancels the stream after the needed bytes.

## Synthetic 129 MB, mobile 4g
| strategy | 1st page | +5 pages | jump | MB @ 1st page |
|---|---|---|---|---|
| native (today's behaviour) | 80.7 s | | | 123 |
| native, bucket CORS fixed | 0.9 s | 1.5 s | | 2 |
| ranged 1M reads, tail 1M (**chosen**) | 1.8 s | 2.3 s | 1.1 s | 3 (2%) |
| ranged 2M reads | 2.5 s | | 2.0 s | |

RAM: 123 MB file = +138 MB, 4 MB file = +138 MB (fixed overhead, not file size).

## Real R2 volumes (real network, same emulation)
| volume | 1st page | MB @ 1st | note |
|---|---|---|---|
| #1 | 1.3 s | 2 (2%) | |
| #2 | 1.0 s | 2 (19%) | |
| #4 | 1.0 s | 2 (3%) | |
| #5 | 1.8 s | 2 (3%) | native (today): 14.8 s, 102 MB |
| #0 | 27.9 s | ~110-138 | pathological: one `/Resources` shared by every page, pdf.js pulls the whole file |

RAM on real files varied (+149..+466 MB working set): mostly decoded page bitmaps + fixed overhead; not fully explained.

## Known limit
Volumes with a shared `/Resources` can't be loaded in parts by pdf.js. The reader shows a toast and downloads fully.
Fix is outside the front end (re-process the PDFs, or a sidecar page index).

## After the bucket CORS fix (AllowedHeaders range, ExposeHeaders Content-Length/Content-Range/Accept-Ranges/ETag)
Verified read-only: preflight 204 for localhost:8080 and the prod origin, 403 for other origins; explicit `bytes=a-b` returns 206.
pdf.js can now do ranges itself. Real R2 volumes, mobile emulation, first page (MB fetched):

| volume | custom ranged (open) | custom ranged (exact) | native (autofetch) | **native-lazy** |
|---|---|---|---|---|
| #0 | 35.4 s (138) | 29.9 s (137) | 29.3 s (150) | **24.4 s (128)** |
| #1 | 41.3 s (155) | 37.3 s (155) | 28.3 s (162) | **27.3 s (138)** |
| #2 | 2.0 s (2) | 1.1 s (2) | 0.9 s (4, 41 MB after a jump) | 1.3 s (2, 7 MB after a jump) |
| #4 | 25.2 s (70) | 22.2 s (70) | 13.3 s (65) | **11.6 s (62)** |

`native-lazy` = stock pdf.js with `disableAutoFetch`, `disableStream`, `rangeChunkSize: 1 MiB`. Reader now uses it, with the
custom loader as fallback. Volumes with a shared `/Resources` (3 of 4 in this sample) still need most of the file; that is the PDF, not the loader.
