import type { AnnotationItem, CssRect, RedactionMode } from '../shared/types';

const BLUR_RADIUS_CSS = 12;
const COVER_COLOR = '#1c1c1e';

export function getRedactionRegions(
  annotations: AnnotationItem[],
  dpr: number,
  cropOffsetCss: Pick<CssRect, 'x' | 'y'>,
  physicalViewport: CssRect,
): Record<RedactionMode, CssRect[]> {
  const regions: Record<RedactionMode, CssRect[]> = { blur: [], cover: [] };

  for (const item of annotations) {
    if (item.type !== 'redaction' || item.width <= 0 || item.height <= 0) {
      continue;
    }

    // Round in source coordinates, then shift by the same physical offset as the bitmap.
    const sourceX = item.x + cropOffsetCss.x;
    const sourceY = item.y + cropOffsetCss.y;
    const x = Math.max(0, Math.floor(sourceX * dpr) - physicalViewport.x);
    const y = Math.max(0, Math.floor(sourceY * dpr) - physicalViewport.y);
    const right = Math.min(physicalViewport.width, Math.ceil((sourceX + item.width) * dpr) - physicalViewport.x);
    const bottom = Math.min(physicalViewport.height, Math.ceil((sourceY + item.height) * dpr) - physicalViewport.y);
    if (right > x && bottom > y) {
      regions[item.mode].push({ x, y, width: right - x, height: bottom - y });
    }
  }

  return regions;
}

export function applyCoverRedactions(
  ctx: CanvasRenderingContext2D,
  regions: CssRect[],
): void {
  if (regions.length === 0) return;

  ctx.save();
  ctx.fillStyle = COVER_COLOR;
  for (const { x, y, width, height } of regions) {
    ctx.fillRect(x, y, width, height);
  }
  ctx.restore();
}

export function applyBlurRedactions(
  ctx: CanvasRenderingContext2D,
  regions: CssRect[],
  dpr: number,
): void {
  if (regions.length === 0) return;

  const { canvas } = ctx;
  const scratch = canvas.ownerDocument.createElement('canvas');
  const radius = Math.max(1, Math.round(BLUR_RADIUS_CSS * dpr));
  const margin = 3 * radius;
  const filter = `blur(${radius}px)`;

  for (const { x, y, width, height } of regions) {
    const left = Math.max(0, x - margin);
    const top = Math.max(0, y - margin);
    scratch.width = Math.min(canvas.width, x + width + margin) - left;
    scratch.height = Math.min(canvas.height, y + height + margin) - top;

    const blurCtx = scratch.getContext('2d');
    if (!blurCtx || typeof blurCtx.filter !== 'string') {
      throw new Error('Canvas 2D blur is unavailable.');
    }
    blurCtx.filter = filter;
    if (blurCtx.filter !== filter) {
      throw new Error('Canvas 2D rejected the blur filter.');
    }

    blurCtx.drawImage(canvas, left, top, scratch.width, scratch.height,
      0, 0, scratch.width, scratch.height);
    if (blurCtx.isContextLost?.()) {
      throw new Error('Canvas 2D blur context was lost.');
    }

    // Replace the source so transparent blurred pixels cannot blend over sharp originals.
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(scratch, x - left, y - top, width, height, x, y, width, height);
  }
}
