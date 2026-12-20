import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';

export const IS_MOBILE = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
/** canvas pixel budget: big canvases are what kills mobile tabs */
export const MAX_CANVAS_PIXELS = IS_MOBILE ? 5_500_000 : 16_000_000;

/** draws `page` into `canvas` so that it is `cssWidth` css pixels wide. returns the cancelable task. */
export function renderPage(page: PDFPageProxy, canvas: HTMLCanvasElement, cssWidth: number): RenderTask {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const raw = page.getViewport({ scale: 1 });
  let scale = (cssWidth / raw.width) * dpr;
  const area = raw.width * raw.height * scale * scale;
  if (area > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / area);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  return page.render({ canvasContext: canvas.getContext('2d')!, viewport });
}
