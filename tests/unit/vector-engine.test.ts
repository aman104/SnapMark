import { describe, expect, it } from 'vitest';
import { UndoHistoryStack } from '../../src/editor/history';
import {
  applyShiftHorizontalLock,
  hitTestAnnotationBody,
  hitTestEndpointHandle,
  hitTestRectangleHandle,
  hitTestRedaction,
  moveAnnotationByDelta,
  resizeRectangle,
  updateAnnotationEndpoint,
} from '../../src/editor/vector-engine';
import type {
  AnnotationItem,
  ArrowAnnotation,
  LineAnnotation,
  RectangleAnnotation,
  RedactionAnnotation,
  TextAnnotation,
} from '../../src/shared/types';

describe('Vector Engine Geometry, Hit-Testing, Shift Lock & UndoHistoryStack (Task 019)', () => {
  const sampleArrow: ArrowAnnotation = {
    id: 'arr_1',
    type: 'arrow',
    x1: 100,
    y1: 120,
    x2: 300,
    y2: 220,
    color: '#FF3B30',
    strokeWidth: 4,
  };

  const sampleLine: LineAnnotation = {
    id: 'line_1',
    type: 'line',
    subtype: 'highlighter',
    x1: 150,
    y1: 350,
    x2: 450,
    y2: 350,
    color: '#FFCC00',
    strokeWidth: 24,
    alpha: 0.35,
  };

  const sampleText: TextAnnotation = {
    id: 'txt_1',
    type: 'text',
    x: 200,
    y: 420,
    text: 'Sprawdź kontrast i wyrównanie',
    color: '#FFFFFF',
    fontSize: 20,
    styleMode: 'background',
  };

  it('enforces horizontal axis lock (y2 = y1) when shiftKey is true', () => {
    expect(
      applyShiftHorizontalLock({ x: 100, y: 150 }, { x: 340, y: 195 }, false),
    ).toEqual({ x: 340, y: 195 });

    expect(
      applyShiftHorizontalLock({ x: 100, y: 150 }, { x: 340, y: 195 }, true),
    ).toEqual({ x: 340, y: 150 });
  });

  it('detects start (x1, y1) and end (x2, y2) endpoint handles within radius for arrows and lines', () => {
    expect(hitTestEndpointHandle(sampleArrow, 103, 118)).toBe('start');
    expect(hitTestEndpointHandle(sampleArrow, 296, 224)).toBe('end');
    expect(hitTestEndpointHandle(sampleArrow, 200, 170)).toBeNull();
    expect(hitTestEndpointHandle(sampleText, 200, 420)).toBeNull();
  });

  it('hit-tests arrow shaft, highlighter stroke, and text bounding box in top-down z-order', () => {
    const items: AnnotationItem[] = [sampleArrow, sampleLine, sampleText];

    // Midpoint of sampleArrow (200, 170)
    expect(hitTestAnnotationBody(items, 200, 170)?.id).toBe('arr_1');

    // Midpoint of sampleLine (300, 350)
    expect(hitTestAnnotationBody(items, 300, 355)?.id).toBe('line_1');

    // Inside sampleText bounding box
    expect(hitTestAnnotationBody(items, 230, 430)?.id).toBe('txt_1');

    // Far away point
    expect(hitTestAnnotationBody(items, 20, 20)).toBeNull();
  });

  it('selects the visible wing of a thick arrowhead in both directions', () => {
    const right: ArrowAnnotation = { ...sampleArrow, x1: 0, y1: 100, x2: 100, y2: 100, strokeWidth: 8 };
    const left: ArrowAnnotation = { ...right, x1: 100, x2: 0 };
    expect(hitTestAnnotationBody([right], 70, 112)).toBe(right);
    expect(hitTestAnnotationBody([left], 30, 112)).toBe(left);
    expect(hitTestAnnotationBody([right], 70, 120)).toBeNull();
  });

  it('hit-tests rectangle edges without intercepting clicks in the hollow center', () => {
    const rectangle: RectangleAnnotation = {
      id: 'rect', type: 'rectangle', x: 20, y: 30, width: 100, height: 70,
      color: '#EC7886', strokeWidth: 4,
    };
    expect(hitTestAnnotationBody([rectangle], 22, 65)).toBe(rectangle);
    expect(hitTestAnnotationBody([rectangle], 70, 27)).toBe(rectangle);
    expect(hitTestAnnotationBody([rectangle], 70, 65)).toBeNull();
    expect(hitTestAnnotationBody([rectangle], 7, 65)).toBeNull();
    const moved = moveAnnotationByDelta(rectangle, -10, 5);
    expect(moved).toEqual({ ...rectangle, x: 10, y: 35 });
  });

  it('resizes around fixed edges without shrinking a clipped rectangle on the opposite side', () => {
    const clipped = { x: -18, y: 30, width: 42, height: 20 };
    const bounds = { width: 100, height: 100 };
    expect(hitTestRectangleHandle(clipped, { x: 0, y: 30 }, 20, bounds)).toBe('n');
    expect(hitTestRectangleHandle(clipped, { x: 24, y: 50 }, 6, bounds)).toBe('se');
    expect(resizeRectangle(clipped, 'se', { x: 13, y: 80 }, bounds, 1))
      .toEqual({ x: -18, y: 30, width: 55, height: 70 });

    const small = { x: 20, y: 20, width: 4, height: 5 };
    expect(hitTestRectangleHandle(small, { x: 20, y: 20 }, 6, bounds)).toBe('nw');
    expect(resizeRectangle(small, 'nw', { x: 20, y: 20 }, bounds, 1))
      .toEqual({ x: 23, y: 24, width: 1, height: 1 });
  });

  it('hit-tests redactions in visible layer order', () => {
    const olderCover: RedactionAnnotation = {
      id: 'old', type: 'redaction', mode: 'cover', x: 10, y: 10, width: 20, height: 20,
    };
    const newerCover = { ...olderCover, id: 'new' };
    const blur = { ...olderCover, id: 'blur', mode: 'blur' as const };
    expect(hitTestRedaction([olderCover, newerCover, blur], { x: 15, y: 15 })).toBe(newerCover);
    expect(hitTestRedaction([olderCover, blur], { x: 40, y: 40 })).toBeNull();
  });

  it('updates arrow or line endpoints with optional Shift horizontal lock and translates items by delta', () => {
    const movedTip = updateAnnotationEndpoint(
      sampleArrow,
      'end',
      { x: 420, y: 260 },
      false,
    );
    expect(movedTip.x2).toBe(420);
    expect(movedTip.y2).toBe(260);
    expect(movedTip.x1).toBe(100);
    expect(movedTip.y1).toBe(120);

    const shiftLockedTip = updateAnnotationEndpoint(
      sampleArrow,
      'end',
      { x: 420, y: 260 },
      true,
    );
    expect(shiftLockedTip.x2).toBe(420);
    expect(shiftLockedTip.y2).toBe(120);

    const movedTail = updateAnnotationEndpoint(
      sampleArrow,
      'start',
      { x: 50, y: 90 },
      true,
    );
    expect(movedTail.x1).toBe(50);
    expect(movedTail.y1).toBe(220);

    const translatedArrow = moveAnnotationByDelta(sampleArrow, 25, -15);
    expect(translatedArrow).toEqual({
      ...sampleArrow,
      x1: 125,
      y1: 105,
      x2: 325,
      y2: 205,
    });

    const translatedText = moveAnnotationByDelta(sampleText, -30, 40);
    expect(translatedText.x).toBe(170);
    expect(translatedText.y).toBe(460);
  });

  it('manages immutable multi-step undo history snapshots in UndoHistoryStack', () => {
    const history = new UndoHistoryStack();
    expect(history.canUndo()).toBe(false);
    expect(history.size()).toBe(0);

    const state0: AnnotationItem[] = [];
    const state1: AnnotationItem[] = [sampleArrow];
    const state2: AnnotationItem[] = [sampleArrow, sampleLine];

    history.pushSnapshot(state0);
    history.pushSnapshot(state1);
    expect(history.canUndo()).toBe(true);
    expect(history.size()).toBe(2);

    // Mutating original array does not corrupt stored snapshot
    state1[0] = { ...sampleArrow, x2: 999 };

    const restored1 = history.undo();
    expect(restored1).toHaveLength(1);
    expect((restored1?.[0] as ArrowAnnotation).x2).toBe(300);

    const restored0 = history.undo();
    expect(restored0).toEqual([]);
    expect(history.canUndo()).toBe(false);
    expect(history.undo()).toBeNull();
    expect(state2).toHaveLength(2);
  });
});
