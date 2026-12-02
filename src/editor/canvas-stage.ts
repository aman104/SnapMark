import { multiplyRectByDpr, normalizeDpr } from '../shared/dpi';
import { getMockCaptureMetadata, renderMockScreenshotBackdrop } from '../shared/mock-captures';
import type {
  AnnotationItem,
  ArrowAnnotation,
  CaptureSession,
  CssRect,
  ImageBorder,
  LineAnnotation,
  MockCaptureMetadata,
  PenAnnotation,
  StepAnnotation,
  TextAnnotation,
} from '../shared/types';
import { applyBlurRedactions, applyCoverRedactions, getRedactionRegions } from './redaction';
import { getArrowheadDimensions, hitTestAnnotationBody } from './vector-engine';

export interface FramePlacementPlan {
  frameIndex: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Computes physical pixel source (sx, sy, sw, sh) and destination (dx, dy, dw, dh) rectangles
 * for cropping Selection / Image captures (multiplying cropRectCss by devicePixelRatio)
 * or seamlessly stitching multi-frame Full-Page Scroll captures onto the composite canvas.
 */
export function buildSessionCompositePlacements(
  session: CaptureSession,
): FramePlacementPlan[] {
  const dpr = normalizeDpr(session.dpr);
  if (session.frames.length === 0) {
    return [];
  }

  // Selection or Image element capture: crop the single frame using cropRectCss * dpr
  if (
    (session.mode === 'selection' || session.mode === 'image') &&
    session.cropRectCss
  ) {
    const physicalCrop = multiplyRectByDpr(session.cropRectCss, dpr);
    return [
      {
        frameIndex: 0,
        sx: physicalCrop.x,
        sy: physicalCrop.y,
        sw: physicalCrop.width,
        sh: physicalCrop.height,
        dx: 0,
        dy: 0,
        dw: physicalCrop.width,
        dh: physicalCrop.height,
      },
    ];
  }

  // Single-frame Viewport capture
  if (session.frames.length === 1) {
    const first = session.frames[0];
    if (!first) return [];
    const pw = Math.max(1, Math.round(first.viewportWidthCss * dpr));
    const ph = Math.max(1, Math.round(first.viewportHeightCss * dpr));
    return [
      {
        frameIndex: 0,
        sx: 0,
        sy: 0,
        sw: pw,
        sh: ph,
        dx: 0,
        dy: 0,
        dw: pw,
        dh: ph,
      },
    ];
  }

  // Multi-frame Full-Page Scroll capture: stitch frames without seam duplication on partial final steps
  const placements: FramePlacementPlan[] = [];
  let coveredBottomCss = 0;

  for (let i = 0; i < session.frames.length; i += 1) {
    const frame = session.frames[i];
    if (!frame) continue;

    const frameTopCss = frame.scrollYCss;
    const frameBottomCss = frameTopCss + frame.viewportHeightCss;
    const pw = Math.max(1, Math.round(frame.viewportWidthCss * dpr));

    if (i === 0 || frameTopCss >= coveredBottomCss) {
      const ph = Math.max(1, Math.round(frame.viewportHeightCss * dpr));
      const dy = Math.round(frameTopCss * dpr);
      placements.push({
        frameIndex: i,
        sx: 0,
        sy: 0,
        sw: pw,
        sh: ph,
        dx: 0,
        dy,
        dw: pw,
        dh: ph,
      });
      coveredBottomCss = Math.max(coveredBottomCss, frameBottomCss);
    } else if (frameBottomCss > coveredBottomCss) {
      // Partial scroll step (e.g. final frame): slice only the newly exposed bottom region
      const overlapCss = coveredBottomCss - frameTopCss;
      const newSliceHeightCss = frame.viewportHeightCss - overlapCss;
      const sy = Math.round(overlapCss * dpr);
      const sh = Math.max(1, Math.round(newSliceHeightCss * dpr));
      const dy = Math.round(coveredBottomCss * dpr);
      placements.push({
        frameIndex: i,
        sx: 0,
        sy,
        sw: pw,
        sh,
        dx: 0,
        dy,
        dw: pw,
        dh: sh,
      });
      coveredBottomCss = frameBottomCss;
    }
  }

  return placements;
}

function createFallback2DContext(): CanvasRenderingContext2D {
  const noop = (): void => {};
  const fallback = {
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    drawImage: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    measureText: (text: string) => ({ width: text.length * 10 }),
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    font: '16px sans-serif',
    textBaseline: 'top',
  };
  return fallback as unknown as CanvasRenderingContext2D;
}

export function get2DContext(
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D {
  if (
    typeof navigator !== 'undefined' &&
    /jsdom/i.test(navigator.userAgent ?? '')
  ) {
    return createFallback2DContext();
  }
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      return ctx;
    }
  } catch {
    // Fallback when 2D context is unavailable
  }
  return createFallback2DContext();
}

function drawEndpointHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#3B82F6';
  ctx.stroke();
  ctx.restore();
}

export function drawArrowAnnotation(
  ctx: CanvasRenderingContext2D,
  item: ArrowAnnotation,
  isSelected: boolean,
): void {
  const { x1, y1, x2, y2, color, strokeWidth } = item;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const { length: headLength, halfWidth } = getArrowheadDimensions(length, strokeWidth);
  const baseX = x2 - headLength * Math.cos(angle);
  const baseY = y2 - headLength * Math.sin(angle);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Main shaft
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(baseX, baseY);
  ctx.stroke();

  // Proportional filled arrowhead
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(baseX - halfWidth * Math.sin(angle), baseY + halfWidth * Math.cos(angle));
  ctx.lineTo(baseX + halfWidth * Math.sin(angle), baseY - halfWidth * Math.cos(angle));
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (isSelected) {
    drawEndpointHandle(ctx, x1, y1);
    drawEndpointHandle(ctx, x2, y2);
  }
}

function drawLineAnnotation(
  ctx: CanvasRenderingContext2D,
  item: LineAnnotation,
  isSelected: boolean,
): void {
  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.lineWidth = item.strokeWidth;
  ctx.globalAlpha = item.subtype === 'highlighter' ? item.alpha : 1.0;
  ctx.lineCap = item.subtype === 'highlighter' ? 'butt' : 'round';

  ctx.beginPath();
  ctx.moveTo(item.x1, item.y1);
  ctx.lineTo(item.x2, item.y2);
  ctx.stroke();
  ctx.restore();

  if (isSelected) {
    drawEndpointHandle(ctx, item.x1, item.y1);
    drawEndpointHandle(ctx, item.x2, item.y2);
  }
}

function drawTextAnnotation(
  ctx: CanvasRenderingContext2D,
  item: TextAnnotation,
  isSelected: boolean,
): void {
  ctx.save();
  ctx.font = `600 ${item.fontSize}px -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif`;
  ctx.textBaseline = 'top';

  const metrics = ctx.measureText(item.text);
  const textWidth = Math.max(40, metrics.width);
  const textHeight = item.fontSize * 1.25;
  const padX = 10;
  const padY = 6;

  if (item.styleMode === 'background') {
    const isLightColor = item.color === '#FFFFFF' || item.color === '#FFCC00';
    ctx.fillStyle = isLightColor
      ? 'rgba(28, 28, 30, 0.92)'
      : 'rgba(24, 26, 33, 0.92)';
    ctx.fillRect(
      item.x - padX,
      item.y - padY,
      textWidth + padX * 2,
      textHeight + padY * 2,
    );
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      item.x - padX,
      item.y - padY,
      textWidth + padX * 2,
      textHeight + padY * 2,
    );
  } else if (item.styleMode === 'outline') {
    const outlineColor = item.color === '#FFFFFF' ? '#1C1C1E' : '#FFFFFF';
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeText(item.text, item.x, item.y);
  }

  ctx.fillStyle = item.color;
  ctx.fillText(item.text, item.x, item.y);

  if (isSelected) {
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(
      item.x - padX - 3,
      item.y - padY - 3,
      textWidth + (padX + 3) * 2,
      textHeight + (padY + 3) * 2,
    );
  }

  ctx.restore();
}

export function drawStepAnnotation(
  ctx: CanvasRenderingContext2D,
  item: StepAnnotation,
  isSelected: boolean,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
  ctx.fillStyle = item.color;
  ctx.fill();

  ctx.lineWidth = 2;
  ctx.strokeStyle = item.color === '#FFFFFF' ? '#1C1C1E' : '#FFFFFF';
  ctx.stroke();

  const isLightFill = item.color === '#FFFFFF' || item.color === '#FFCC00';
  ctx.fillStyle = isLightFill ? '#1C1C1E' : '#FFFFFF';
  ctx.font = `700 ${Math.round(item.radius * 1.05)}px -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(item.stepNumber), item.x, item.y + 0.5);

  if (isSelected) {
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.radius + 4, 0, Math.PI * 2);
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawPenAnnotation(
  ctx: CanvasRenderingContext2D,
  item: PenAnnotation,
  isSelected: boolean,
): void {
  if (item.points.length === 0) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = item.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const first = item.points[0]!;
  if (item.points.length === 1) {
    ctx.beginPath();
    ctx.arc(first.x, first.y, item.strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < item.points.length; i += 1) {
      const pt = item.points[i]!;
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }

  if (isSelected) {
    const last = item.points[item.points.length - 1] ?? first;
    drawEndpointHandle(ctx, first.x, first.y);
    if (item.points.length > 1) {
      drawEndpointHandle(ctx, last.x, last.y);
    }
  }

  ctx.restore();
}

export function hitTestAnnotations(
  annotations: AnnotationItem[],
  cssX: number,
  cssY: number,
): AnnotationItem | null {
  return hitTestAnnotationBody(annotations, cssX, cssY);
}

export async function decodeBlobToDrawable(
  blob: Blob,
  fallbackPhysicalWidth = 1280,
  fallbackPhysicalHeight = 800,
): Promise<{
  drawable: CanvasImageSource | null;
  physicalWidth: number;
  physicalHeight: number;
}> {
  if (
    typeof navigator !== 'undefined' &&
    /jsdom/i.test(navigator.userAgent ?? '')
  ) {
    return {
      drawable: null,
      physicalWidth: fallbackPhysicalWidth,
      physicalHeight: fallbackPhysicalHeight,
    };
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        drawable: bitmap,
        physicalWidth: bitmap.width || fallbackPhysicalWidth,
        physicalHeight: bitmap.height || fallbackPhysicalHeight,
      };
    } catch {
      // Fallback to HTMLImageElement decoding
    }
  }

  if (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof Image !== 'undefined'
  ) {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () =>
          reject(new Error('Failed to decode Blob into HTMLImageElement'));
        element.src = objectUrl;
      });
      return {
        drawable: img,
        physicalWidth: img.naturalWidth || fallbackPhysicalWidth,
        physicalHeight: img.naturalHeight || fallbackPhysicalHeight,
      };
    } catch {
      return {
        drawable: null,
        physicalWidth: fallbackPhysicalWidth,
        physicalHeight: fallbackPhysicalHeight,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return {
    drawable: null,
    physicalWidth: fallbackPhysicalWidth,
    physicalHeight: fallbackPhysicalHeight,
  };
}

export interface PlacedFrameDrawable {
  drawable: CanvasImageSource | null;
  placement: FramePlacementPlan;
}

/**
 * Computes a fit-to-width display scale (`<= 1`) so wide screenshots fit inside
 * `.editor-stage` without horizontal scrollbars while keeping full physical DPI backing store.
 */
export function computeFitToWidthScale(
  cssWidth: number,
  availableWidth: number,
): number {
  if (
    !Number.isFinite(cssWidth) ||
    cssWidth <= 0 ||
    !Number.isFinite(availableWidth) ||
    availableWidth <= 0
  ) {
    return 1;
  }
  return Math.min(1, availableWidth / cssWidth);
}

export function renderCanvasStage(
  canvas: HTMLCanvasElement,
  metadata: MockCaptureMetadata,
  annotations: AnnotationItem[],
  selectedId: string | null,
  baseImage: CanvasImageSource | null = null,
  placedFrames: PlacedFrameDrawable[] = [],
  displayScale = 1,
  cropOffsetCss: { x: number; y: number } = { x: 0, y: 0 },
  cropDraftRect: CssRect | null = null,
  imageBorder: ImageBorder | null = null,
): void {
  const { dpr } = metadata;
  const offsetCss = cropOffsetCss ?? { x: 0, y: 0 };
  const physicalX = Math.round(offsetCss.x * dpr);
  const physicalY = Math.round(offsetCss.y * dpr);
  const physicalWidth = Math.round((offsetCss.x + metadata.cssWidth) * dpr) - physicalX;
  const physicalHeight = Math.round((offsetCss.y + metadata.cssHeight) * dpr) - physicalY;
  const physicalViewport = {
    x: physicalX,
    y: physicalY,
    width: physicalWidth,
    height: physicalHeight,
  };
  const safeScale =
    Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1;

  canvas.width = physicalWidth;
  canvas.height = physicalHeight;
  canvas.style.width = `${Math.round(metadata.cssWidth * safeScale)}px`;
  canvas.style.height = `${Math.round(metadata.cssHeight * safeScale)}px`;
  canvas.style.borderRadius = '0px';

  const redactions = getRedactionRegions(annotations, dpr, offsetCss, physicalViewport);
  const hasRedactions = redactions.blur.length > 0 || redactions.cover.length > 0;
  const ctx = hasRedactions ? canvas.getContext('2d') : get2DContext(canvas);
  if (!ctx) {
    throw new Error('Canvas 2D is unavailable for redaction.');
  }
  ctx.clearRect(0, 0, physicalWidth, physicalHeight);

  const hasValidPlacedDrawables = placedFrames.some(
    (pf) => pf.drawable !== null,
  );

  ctx.save();
  if (physicalViewport.x !== 0 || physicalViewport.y !== 0) {
    ctx.translate(-physicalViewport.x, -physicalViewport.y);
  }

  if (hasValidPlacedDrawables) {
    for (const pf of placedFrames) {
      if (!pf.drawable) continue;
      const p = pf.placement;
      ctx.drawImage(
        pf.drawable,
        p.sx,
        p.sy,
        p.sw,
        p.sh,
        p.dx,
        p.dy,
        p.dw,
        p.dh,
      );
    }
  } else if (baseImage) {
    const baseImg = baseImage as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number };
    const drawW = baseImg.naturalWidth || baseImg.width || physicalWidth;
    const drawH = baseImg.naturalHeight || baseImg.height || physicalHeight;
    ctx.drawImage(baseImage, 0, 0, drawW, drawH);
  } else {
    // Base screenshot bitmap fallback (prototype / JSDOM test environments)
    const mock = getMockCaptureMetadata(metadata.mode);
    const isSample = metadata.id === mock.id;
    renderMockScreenshotBackdrop(
      ctx,
      isSample ? mock.cssWidth : metadata.cssWidth + offsetCss.x,
      isSample ? mock.cssHeight : metadata.cssHeight + offsetCss.y,
      dpr,
      metadata.mode,
      metadata.highlightApplied,
    );
  }

  ctx.restore();

  if (redactions.blur.length > 0) {
    // A blur can sample neighboring pixels that will be covered in the output.
    applyCoverRedactions(ctx, redactions.cover);
    applyBlurRedactions(ctx, redactions.blur, dpr);
  }

  // Vector overlay pass scaled by devicePixelRatio
  ctx.save();
  const vectorOffsetX = offsetCss.x * dpr - physicalX;
  const vectorOffsetY = offsetCss.y * dpr - physicalY;
  if (vectorOffsetX !== 0 || vectorOffsetY !== 0) {
    ctx.translate(vectorOffsetX, vectorOffsetY);
  }
  ctx.scale(dpr, dpr);

  for (const item of annotations) {
    const isSelected = item.id === selectedId;
    if (item.type === 'arrow') {
      drawArrowAnnotation(ctx, item, isSelected);
    } else if (item.type === 'line') {
      drawLineAnnotation(ctx, item, isSelected);
    } else if (item.type === 'text') {
      drawTextAnnotation(ctx, item, isSelected);
    } else if (item.type === 'step') {
      drawStepAnnotation(ctx, item, isSelected);
    } else if (item.type === 'pen') {
      drawPenAnnotation(ctx, item, isSelected);
    } else if (item.type === 'rectangle') {
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.strokeRect(item.x, item.y, item.width, item.height);
      if (isSelected) {
        const margin = item.strokeWidth / 2 + 2;
        ctx.strokeStyle = '#007AFF';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(item.x - margin, item.y - margin, item.width + 2 * margin, item.height + 2 * margin);
      }
      ctx.restore();
    }
  }
  ctx.restore();

  if (imageBorder) {
    const x = cropDraftRect ? Math.round((offsetCss.x + cropDraftRect.x) * dpr) - physicalX : 0;
    const y = cropDraftRect ? Math.round((offsetCss.y + cropDraftRect.y) * dpr) - physicalY : 0;
    const right = cropDraftRect
      ? Math.round((offsetCss.x + cropDraftRect.x + cropDraftRect.width) * dpr) - physicalX
      : physicalWidth;
    const bottom = cropDraftRect
      ? Math.round((offsetCss.y + cropDraftRect.y + cropDraftRect.height) * dpr) - physicalY
      : physicalHeight;
    const width = right - x;
    const height = bottom - y;
    const thickness = Math.round(imageBorder.strokeWidth * dpr);
    const horizontalThickness = Math.min(thickness, height);
    const verticalThickness = Math.min(thickness, width);
    ctx.save();
    ctx.fillStyle = imageBorder.color;
    ctx.fillRect(x, y, width, horizontalThickness);
    ctx.fillRect(x, bottom - horizontalThickness, width, horizontalThickness);
    ctx.fillRect(x, y, verticalThickness, height);
    ctx.fillRect(right - verticalThickness, y, verticalThickness, height);
    ctx.restore();
  }

  applyCoverRedactions(ctx, redactions.cover);
  if (hasRedactions && ctx.isContextLost?.()) {
    throw new Error('Canvas 2D redaction context was lost.');
  }

  // Interactive crop selection overlay (never passed during export)
  if (cropDraftRect && cropDraftRect.width > 0 && cropDraftRect.height > 0) {
    ctx.save();
    ctx.scale(metadata.dpr, metadata.dpr);
    const { x, y, width, height } = cropDraftRect;
    ctx.fillStyle = 'rgba(15, 17, 21, 0.55)';
    ctx.fillRect(0, 0, metadata.cssWidth, y);
    ctx.fillRect(0, y + height, metadata.cssWidth, Math.max(0, metadata.cssHeight - (y + height)));
    ctx.fillRect(0, y, x, height);
    ctx.fillRect(x + width, y, Math.max(0, metadata.cssWidth - (x + width)), height);

    ctx.strokeStyle = '#FF3B30';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, width, height);

    // 8 resize handles (4 corners + 4 edge midpoints)
    if (width >= 8 && height >= 8) {
      const handleSize = 8;
      const half = handleSize / 2;
      const midX = x + width / 2;
      const midY = y + height / 2;
      const handles: Array<[number, number]> = [
        [x, y],
        [midX, y],
        [x + width, y],
        [x + width, midY],
        [x + width, y + height],
        [midX, y + height],
        [x, y + height],
        [x, midY],
      ];
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#FF3B30';
      ctx.lineWidth = 1.5;
      for (const [hx, hy] of handles) {
        ctx.fillRect(hx - half, hy - half, handleSize, handleSize);
        ctx.strokeRect(hx - half, hy - half, handleSize, handleSize);
      }
    }

    // Live pixel dimensions pill on the crop frame
    const dimLabel = `${Math.round(width)} × ${Math.round(height)} px`;
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, 'Inter', monospace";
    const textMetrics = ctx.measureText ? ctx.measureText(dimLabel) : { width: dimLabel.length * 7 };
    const pillPadX = 8;
    const pillHeight = 22;
    const pillWidth = Math.ceil((textMetrics?.width ?? 72) + pillPadX * 2);
    const pillX = Math.max(4, Math.min(metadata.cssWidth - pillWidth - 4, x));
    const pillY = y >= pillHeight + 6 ? y - pillHeight - 6 : Math.min(metadata.cssHeight - pillHeight - 4, y + 6);

    ctx.fillStyle = 'rgba(15, 17, 21, 0.88)';
    ctx.fillRect(pillX, pillY, pillWidth, pillHeight);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pillX, pillY, pillWidth, pillHeight);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(dimLabel, pillX + pillPadX, pillY + pillHeight / 2);
    ctx.restore();
  }
}
