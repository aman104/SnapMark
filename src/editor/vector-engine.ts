import type {
  AnnotationItem,
  ArrowAnnotation,
  CssRect,
  LineAnnotation,
  RedactionAnnotation,
  TextAnnotation,
} from '../shared/types';

export type EndpointHandleRole = 'start' | 'end';

export interface Point2D {
  x: number;
  y: number;
}

export type RectangleHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export function getRectangleHandles({ x, y, width, height }: CssRect): Array<[RectangleHandle, Point2D]> {
  const right = x + width;
  const bottom = y + height;
  const midX = x + width / 2;
  const midY = y + height / 2;
  return [
    ['nw', { x, y }],
    ['ne', { x: right, y }],
    ['se', { x: right, y: bottom }],
    ['sw', { x, y: bottom }],
    ['n', { x: midX, y }],
    ['e', { x: right, y: midY }],
    ['s', { x: midX, y: bottom }],
    ['w', { x, y: midY }],
  ];
}

export function hitTestRectangleHandle(
  rect: CssRect,
  point: Point2D,
  tolerance: number,
  bounds?: Pick<CssRect, 'width' | 'height'>,
): RectangleHandle | null {
  let handle: RectangleHandle | null = null;
  let nearest = tolerance;
  for (const [role, anchor] of getRectangleHandles(rect)) {
    if (bounds && (anchor.x < 0 || anchor.y < 0 || anchor.x > bounds.width || anchor.y > bounds.height)) continue;
    const distance = Math.hypot(point.x - anchor.x, point.y - anchor.y);
    if (distance <= tolerance && (handle === null || distance < nearest)) {
      handle = role;
      nearest = distance;
    }
  }
  return handle;
}

export function resizeRectangle(
  rect: CssRect,
  handle: RectangleHandle,
  delta: Point2D,
  bounds: Pick<CssRect, 'width' | 'height'>,
  minimum: number,
): CssRect {
  let { x, y } = rect;
  const originalRight = x + rect.width;
  const originalBottom = y + rect.height;
  let right = originalRight;
  let bottom = originalBottom;
  // Preserve any edge outside the crop until the user moves that edge back in.
  if (handle.includes('w')) x = Math.max(Math.min(0, x), Math.min(right - minimum, x + delta.x));
  if (handle.includes('e')) right = Math.min(Math.max(bounds.width, right), Math.max(x + minimum, right + delta.x));
  if (handle.includes('n')) y = Math.max(Math.min(0, y), Math.min(bottom - minimum, y + delta.y));
  if (handle.includes('s')) bottom = Math.min(Math.max(bounds.height, bottom), Math.max(y + minimum, bottom + delta.y));
  return {
    x,
    y,
    width: x === rect.x && right === originalRight ? rect.width : right - x,
    height: y === rect.y && bottom === originalBottom ? rect.height : bottom - y,
  };
}

export function hitTestRedaction(annotations: AnnotationItem[], { x, y }: Point2D): RedactionAnnotation | null {
  let blur: RedactionAnnotation | null = null;
  for (let i = annotations.length - 1; i >= 0; i--) {
    const item = annotations[i];
    if (
      item.type !== 'redaction' ||
      x < item.x || x > item.x + item.width || y < item.y || y > item.y + item.height
    ) continue;
    if (item.mode === 'cover') return item;
    blur ??= item;
  }
  return blur;
}

export const DEFAULT_HANDLE_HIT_RADIUS_CSS = 10;
export const DEFAULT_STEP_RADIUS_CSS = 16;

/**
 * Returns the next sequential step number (`1, 2, 3...`) based on existing StepAnnotations.
 */
export function getNextStepNumber(annotations: AnnotationItem[]): number {
  let maxStep = 0;
  for (const item of annotations) {
    if (item.type === 'step' && item.stepNumber > maxStep) {
      maxStep = item.stepNumber;
    }
  }
  return maxStep + 1;
}

/**
 * Enforces a horizontal axis lock (`y2 = y1`) when `shiftKey` is held down.
 */
export function applyShiftHorizontalLock(
  start: Point2D,
  current: Point2D,
  shiftKey: boolean,
): Point2D {
  if (shiftKey) {
    return {
      x: current.x,
      y: start.y,
    };
  }
  return {
    x: current.x,
    y: current.y,
  };
}

/**
 * Checks whether a CSS coordinate `(cssX, cssY)` hits either the `'end'` `(x2, y2)`
 * or `'start'` `(x1, y1)` draggable endpoint handle of a selected arrow or line annotation.
 * Prioritizes `'end'` (arrowhead tip) when both handles overlap.
 */
export function hitTestEndpointHandle(
  item: AnnotationItem | null | undefined,
  cssX: number,
  cssY: number,
  handleRadiusCss: number = DEFAULT_HANDLE_HIT_RADIUS_CSS,
): EndpointHandleRole | null {
  if (!item || (item.type !== 'arrow' && item.type !== 'line')) {
    return null;
  }

  const distToEnd = Math.hypot(cssX - item.x2, cssY - item.y2);
  if (distToEnd <= handleRadiusCss) {
    return 'end';
  }

  const distToStart = Math.hypot(cssX - item.x1, cssY - item.y1);
  if (distToStart <= handleRadiusCss) {
    return 'start';
  }

  return null;
}

/**
 * Computes approximate CSS bounding box dimensions for a `TextAnnotation`.
 */
export function getTextAnnotationBounds(item: TextAnnotation): {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
} {
  const lines = item.text.split('\n');
  const longestLineLength = lines.reduce(
    (max, line) => Math.max(max, line.length),
    0,
  );
  const approxWidth =
    Math.max(60, longestLineLength * (item.fontSize * 0.58)) + 24;
  const approxHeight = Math.max(1, lines.length) * (item.fontSize * 1.35) + 16;

  return {
    left: item.x - 12,
    top: item.y - 8,
    right: item.x - 12 + approxWidth,
    bottom: item.y - 8 + approxHeight,
    width: approxWidth,
    height: approxHeight,
  };
}

/**
 * Hit-tests the annotations array from top-most (`length - 1`) to bottom-most (`0`).
 */
export function getArrowheadDimensions(length: number, strokeWidth: number): { length: number; halfWidth: number } {
  const headLength = Math.min(length, Math.max(16, strokeWidth * 4));
  return { length: headLength, halfWidth: headLength * 0.45 };
}

export function hitTestAnnotationBody(
  annotations: AnnotationItem[],
  cssX: number,
  cssY: number,
): AnnotationItem | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    const item = annotations[i];
    if (!item) continue;

    if (item.type === 'arrow' || item.type === 'line') {
      const dx = item.x2 - item.x1;
      const dy = item.y2 - item.y1;
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq === 0
          ? 0
          : Math.max(
              0,
              Math.min(
                1,
                ((cssX - item.x1) * dx + (cssY - item.y1) * dy) / lenSq,
              ),
            );
      const projX = item.x1 + t * dx;
      const projY = item.y1 + t * dy;
      const dist = Math.hypot(cssX - projX, cssY - projY);
      const threshold = Math.max(10, item.strokeWidth / 2 + 6);
      if (dist <= threshold) {
        return item;
      }
      if (item.type === 'arrow' && lenSq > 0) {
        const length = Math.sqrt(lenSq);
        const head = getArrowheadDimensions(length, item.strokeWidth);
        const fromTipX = cssX - item.x2;
        const fromTipY = cssY - item.y2;
        const back = -(fromTipX * dx + fromTipY * dy) / length;
        const lateral = Math.abs(fromTipX * dy - fromTipY * dx) / length;
        if (back >= 0 && back <= head.length && lateral <= head.halfWidth * back / head.length) {
          return item;
        }
      }
    } else if (item.type === 'rectangle') {
      const { x, y, width, height, strokeWidth } = item;
      const dx = cssX - x;
      const dy = cssY - y;
      const tolerance = strokeWidth / 2 + 6;
      if (
        dx >= -tolerance && dx <= width + tolerance &&
        dy >= -tolerance && dy <= height + tolerance &&
        Math.min(Math.abs(dx), Math.abs(dx - width), Math.abs(dy), Math.abs(dy - height)) <= tolerance
      ) {
        return item;
      }
    } else if (item.type === 'text') {
      const bounds = getTextAnnotationBounds(item);
      if (
        cssX >= bounds.left &&
        cssX <= bounds.right &&
        cssY >= bounds.top &&
        cssY <= bounds.bottom
      ) {
        return item;
      }
    } else if (item.type === 'step') {
      const dist = Math.hypot(cssX - item.x, cssY - item.y);
      if (dist <= item.radius + 4) {
        return item;
      }
    } else if (item.type === 'pen') {
      const threshold = Math.max(10, item.strokeWidth / 2 + 6);
      if (item.points.length === 1) {
        const p0 = item.points[0]!;
        if (Math.hypot(cssX - p0.x, cssY - p0.y) <= threshold) {
          return item;
        }
      } else {
        for (let j = 0; j < item.points.length - 1; j += 1) {
          const p1 = item.points[j]!;
          const p2 = item.points[j + 1]!;
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const lenSq = dx * dx + dy * dy;
          const t =
            lenSq === 0
              ? 0
              : Math.max(
                  0,
                  Math.min(
                    1,
                    ((cssX - p1.x) * dx + (cssY - p1.y) * dy) / lenSq,
                  ),
                );
          const projX = p1.x + t * dx;
          const projY = p1.y + t * dy;
          if (Math.hypot(cssX - projX, cssY - projY) <= threshold) {
            return item;
          }
        }
      }
    }
  }
  return null;
}

/**
 * Updates either the `'start'` `(x1, y1)` or `'end'` `(x2, y2)` endpoint of an arrow or line,
 * optionally locking the moved endpoint horizontally relative to the anchor endpoint when `shiftKey` is true.
 */
export function updateAnnotationEndpoint<
  T extends ArrowAnnotation | LineAnnotation,
>(
  item: T,
  handle: EndpointHandleRole,
  target: Point2D,
  shiftKey = false,
): T {
  if (handle === 'end') {
    const locked = applyShiftHorizontalLock(
      { x: item.x1, y: item.y1 },
      target,
      shiftKey,
    );
    return {
      ...item,
      x2: locked.x,
      y2: locked.y,
    };
  }

  const locked = applyShiftHorizontalLock(
    { x: item.x2, y: item.y2 },
    target,
    shiftKey,
  );
  return {
    ...item,
    x1: locked.x,
    y1: locked.y,
  };
}

/**
 * Translates an annotation by `(dx, dy)` in CSS pixel coordinates.
 */
export function moveAnnotationByDelta<T extends AnnotationItem>(
  item: T,
  dx: number,
  dy: number,
): T {
  if (item.type === 'arrow' || item.type === 'line') {
    return {
      ...item,
      x1: item.x1 + dx,
      y1: item.y1 + dy,
      x2: item.x2 + dx,
      y2: item.y2 + dy,
    };
  }
  if (item.type === 'pen') {
    return {
      ...item,
      points: item.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    };
  }
  return {
    ...item,
    x: item.x + dx,
    y: item.y + dy,
  };
}
