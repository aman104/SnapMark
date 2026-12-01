import { afterEach, describe, expect, it, vi } from 'vitest';
import { hitTestAnnotations, renderCanvasStage } from '../../src/editor/canvas-stage';
import { createFlattenedExportCanvas, exportFlattenedPngDownload } from '../../src/editor/exporter';
import { moveAnnotationByDelta } from '../../src/editor/vector-engine';
import { getMockCaptureMetadata } from '../../src/shared/mock-captures';
import type { LineAnnotation, RectangleAnnotation, RedactionAnnotation } from '../../src/shared/types';

const metadata = { ...getMockCaptureMetadata(), cssWidth: 100, cssHeight: 60, dpr: 1.5 };
const blur: RedactionAnnotation = {
  id: 'blur', type: 'redaction', mode: 'blur', x: 59.25, y: 51.75, width: 90, height: 14.5,
};
const cover: RedactionAnnotation = {
  id: 'cover', type: 'redaction', mode: 'cover', x: -1.25, y: -2.25, width: 59, height: 60,
};
const highlighter: LineAnnotation = {
  id: 'line', type: 'line', subtype: 'highlighter',
  x1: 12, y1: 15, x2: 90, y2: 15, strokeWidth: 8, alpha: 0.35, color: '#FFCC00',
};

function makeStageContext() {
  return {
    canvas: document.createElement('canvas'),
    save: vi.fn(), restore: vi.fn(), scale: vi.fn(), translate: vi.fn(),
    drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), strokeRect: vi.fn(),
    strokeStyle: '', fillStyle: '', lineWidth: 0,
  };
}

describe('Editor redactions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('clips fractional-DPR regions to the cropped image and layers redactions and vectors in order', () => {
    const ctx = makeStageContext();
    const scratchCtx = { filter: 'none', drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValueOnce(ctx as unknown as CanvasRenderingContext2D)
      .mockReturnValueOnce(scratchCtx as unknown as CanvasRenderingContext2D);

    const background = document.createElement('canvas');
    const croppedBlur = moveAnnotationByDelta(blur, -10, -7);
    const croppedOut = { ...cover, id: 'cropped-out', x: 110 };
    const empty = { ...blur, id: 'empty', width: 0 };
    renderCanvasStage(ctx.canvas, metadata, [croppedBlur, highlighter, cover, croppedOut, empty],
      null, background, [], 0.6, { x: 10, y: 7 });

    expect(ctx.canvas.width).toBe(150);
    expect(ctx.canvas.height).toBe(90);
    expect(ctx.canvas.style.width).toBe('60px');
    expect(ctx.translate).toHaveBeenCalledWith(-15, -11);
    expect(ctx.drawImage).toHaveBeenNthCalledWith(1, background, 0, 0, background.width, background.height);
    expect(scratchCtx.filter).toBe('blur(18px)');
    expect(scratchCtx.drawImage).toHaveBeenCalledTimes(1);
    expect(scratchCtx.drawImage).toHaveBeenCalledWith(ctx.canvas, 19, 12, 131, 78, 0, 0, 131, 78);
    // The top edge follows floor(51.75 * 1.5) - round(7 * 1.5), which is 66 physical pixels.
    expect(ctx.clearRect).toHaveBeenLastCalledWith(73, 66, 77, 23);
    expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 54, 54, 77, 23, 73, 66, 77, 23);
    expect(ctx.fillRect.mock.calls).toEqual([[0, 0, 87, 87], [0, 0, 87, 87]]);

    const paintOrder = [
      ctx.drawImage.mock.invocationCallOrder[0],
      ctx.fillRect.mock.invocationCallOrder[0],
      scratchCtx.drawImage.mock.invocationCallOrder[0],
      ctx.clearRect.mock.invocationCallOrder[1],
      ctx.drawImage.mock.invocationCallOrder[1],
      ctx.scale.mock.invocationCallOrder[0],
      ctx.stroke.mock.invocationCallOrder[0],
      ctx.restore.mock.invocationCallOrder.at(-2)!,
      ctx.fillRect.mock.invocationCallOrder[1],
    ];
    expect(paintOrder).toEqual([...paintOrder].sort((a, b) => a - b));
  });

  it('leaves normal annotation hit testing available beneath redaction rectangles', () => {
    expect(hitTestAnnotations([highlighter, cover], 14, 15)).toBe(highlighter);
    expect(hitTestAnnotations([cover], 14, 15)).toBeNull();
  });

  it('uses shared physical crop edges for a fractional-DPR PNG, including recovered Cover and image border', () => {
    const ctx = makeStageContext();
    const fillColors: string[] = [];
    ctx.fillRect.mockImplementation(() => { fillColors.push(ctx.fillStyle); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const originalCover: RedactionAnnotation = {
      id: 'cover', type: 'redaction', mode: 'cover', x: 3, y: 3, width: 10, height: 10,
    };
    const rectangle: RectangleAnnotation = {
      id: 'rectangle', type: 'rectangle', x: 9, y: 11, width: 20, height: 15,
      color: '#427821', strokeWidth: 2,
    };
    const background = document.createElement('canvas');
    background.width = 125;
    background.height = 75;
    const canvas = createFlattenedExportCanvas(
      { ...metadata, dpr: 1.25, cssWidth: 82, cssHeight: 42 },
      [moveAnnotationByDelta(originalCover, -2, -2), rectangle],
      background, [], { x: 2, y: 2 }, { color: '#EC7886', strokeWidth: 2 },
    );

    expect([canvas.width, canvas.height]).toEqual([102, 52]);
    expect(ctx.drawImage).toHaveBeenCalledWith(background, 0, 0, 125, 75);
    expect(ctx.translate.mock.calls).toEqual([[-3, -3], [-0.5, -0.5]]);
    expect(ctx.strokeRect).toHaveBeenCalledTimes(1);
    expect(ctx.strokeRect).toHaveBeenCalledWith(9, 11, 20, 15);
    expect(ctx.fillRect.mock.calls).toEqual([
      [0, 0, 102, 3], [0, 49, 102, 3], [0, 0, 3, 52], [99, 0, 3, 52],
      [0, 0, 14, 14],
    ]);
    expect(fillColors).toEqual(['#EC7886', '#EC7886', '#EC7886', '#EC7886', '#1c1c1e']);
  });

  it('exports hollow outlines and inset image borders at HiDPI before Cover', () => {
    const ctx = makeStageContext();
    const fillColors: string[] = [];
    ctx.fillRect.mockImplementation(() => { fillColors.push(ctx.fillStyle); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const rectangle: RectangleAnnotation = {
      id: 'rect', type: 'rectangle', x: 8, y: 7, width: 40, height: 24,
      color: '#427821', strokeWidth: 2,
    };
    const canvas = createFlattenedExportCanvas(
      { ...metadata, dpr: 2 }, [rectangle, cover], ctx.canvas, [], { x: 0, y: 0 },
      { color: '#EC7886', strokeWidth: 4 },
    );

    expect([canvas.width, canvas.height]).toEqual([200, 120]);
    expect(ctx.scale).toHaveBeenCalledWith(2, 2);
    expect(ctx.strokeRect.mock.calls).toEqual([[8, 7, 40, 24]]);
    expect(ctx.lineWidth).toBe(2);
    expect(ctx.strokeStyle).toBe('#427821');
    expect(ctx.fillRect.mock.calls.slice(0, 4)).toEqual([
      [0, 0, 200, 8], [0, 112, 200, 8], [0, 0, 8, 120], [192, 0, 8, 120],
    ]);
    expect(fillColors).toEqual(['#EC7886', '#EC7886', '#EC7886', '#EC7886', '#1c1c1e']);
    expect(ctx.strokeRect.mock.invocationCallOrder[0]).toBeLessThan(ctx.fillRect.mock.invocationCallOrder.at(-1)!);
  });

  it.each(['missing stage', 'missing scratch', 'rejected filter'])('stops PNG export with %s', async (failure) => {
    const ctx = makeStageContext();
    const scratchCtx = { drawImage: vi.fn() };
    Object.defineProperty(scratchCtx, 'filter', { get: () => 'none', set: vi.fn() });
    const download = vi.fn();
    const createObjectURL = vi.fn();
    vi.stubGlobal('chrome', { downloads: { download, onChanged: {}, search: vi.fn() } });
    vi.stubGlobal('URL', { createObjectURL });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValueOnce(failure === 'missing stage' ? null : ctx as unknown as CanvasRenderingContext2D)
      .mockReturnValueOnce(failure === 'missing scratch' ? null : scratchCtx as unknown as CanvasRenderingContext2D);

    const annotations = failure === 'missing stage' ? [cover] : [blur];
    await expect(exportFlattenedPngDownload(metadata, annotations, document.createElement('canvas')))
      .rejects.toThrow(/Canvas 2D/);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });
});
