import { afterEach, describe, expect, it, vi } from 'vitest';
import { initEditor } from '../../src/editor/index';

function openEditor() {
  const container = document.createElement('div');
  document.body.append(container);
  const onDownloadPng = vi.fn();
  const editor = initEditor(container, { initialSearch: '?mode=viewport', onDownloadPng });
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
  const canvas = () => container.querySelector<HTMLCanvasElement>('#editor-canvas')!;
  const rectangles = () => editor.getState().annotations.filter((item) => item.type === 'rectangle');
  button('#tool-rectangle').click();
  return { button, canvas, editor, rectangles, onDownloadPng };
}

function mouse(target: EventTarget, name: string, clientX: number, clientY: number) {
  target.dispatchEvent(new MouseEvent(name, { bubbles: true, clientX, clientY }));
}

describe('Rectangle and image border', () => {
  afterEach(() => {
    document.body.replaceChildren();
    localStorage.clear();
  });

  it('previews without committing, cancels and creates one editable rectangle per drag', () => {
    const { button, canvas, editor, rectangles, onDownloadPng } = openEditor();
    const historySize = editor.getState().historyStack.length;
    button('[data-color="#EC7886"]').click();
    button('[data-stroke-width="4"]').click();

    mouse(canvas(), 'mousedown', 40, 35);
    mouse(window, 'mousemove', 150, 100);
    expect(rectangles()).toHaveLength(0);
    expect(button('#btn-download-png').disabled).toBe(true);
    button('#btn-download-png').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onDownloadPng).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    mouse(window, 'mouseup', 150, 100);
    expect(button('#btn-download-png').disabled).toBe(false);
    expect(editor.getState().historyStack).toHaveLength(historySize);

    mouse(canvas(), 'mousedown', 40, 35);
    mouse(window, 'mouseup', 150, 100);
    mouse(canvas(), 'mousedown', 290, 170);
    mouse(window, 'mouseup', 200, 120);
    expect(rectangles()).toEqual([
      expect.objectContaining({ x: 40, y: 35, width: 110, height: 65, color: '#EC7886', strokeWidth: 4 }),
      expect.objectContaining({ x: 200, y: 120, width: 90, height: 50, color: '#EC7886', strokeWidth: 4 }),
    ]);
    expect(editor.getState().historyStack).toHaveLength(historySize + 2);

    mouse(canvas(), 'mousedown', 40, 60);
    mouse(window, 'mouseup', 40, 60);
    expect(editor.getState().selectedAnnotationId).toBe(rectangles()[0].id);
    button('[data-stroke-width="2"]').click();
    expect(rectangles()[0].strokeWidth).toBe(2);
    button('#btn-undo').click();
    expect(rectangles()[0].strokeWidth).toBe(4);
    expect(button('[data-stroke-width="4"]').getAttribute('aria-pressed')).toBe('true');
    button('#btn-delete-selected').click();
    expect(rectangles()).toHaveLength(1);
    button('#btn-undo').click();
    expect(rectangles()).toHaveLength(2);
  });

  it('keeps rectangle and image border style changes in the same undo order', () => {
    const { button, canvas, editor, rectangles } = openEditor();
    const border = () => editor.getState().imageBorder;
    const undo = () => button('#btn-undo').click();
    const toggle = () => button('#btn-toggle-border').click();
    const pink = { color: '#EC7886', strokeWidth: 4 };
    const blue = { color: '#007AFF', strokeWidth: 4 };
    button('[data-color="#EC7886"]').click();
    button('[data-stroke-width="4"]').click();
    toggle();
    expect(border()).toEqual(pink);
    expect(button('#btn-toggle-border').getAttribute('aria-pressed')).toBe('true');
    button('[data-color="#007AFF"]').click();
    expect(border()).toEqual(blue);
    mouse(canvas(), 'mousedown', 30, 30);
    mouse(window, 'mouseup', 120, 110);
    button('[data-stroke-width="2"]').click();
    expect(rectangles()[0]).toMatchObject({ color: '#007AFF', strokeWidth: 2 });
    expect(border()).toEqual(blue);
    toggle();
    expect(border()).toBeNull();

    undo();
    expect(border()).toEqual(blue);
    undo();
    expect(rectangles()[0].strokeWidth).toBe(4);
    undo();
    expect(rectangles()).toHaveLength(0);
    undo();
    expect(border()).toEqual(pink);
    undo();
    expect(border()).toBeNull();

    toggle();
    editor.loadSampleCapture('image');
    expect(border()).toBeNull();
    undo();
    expect(border()).toBeNull();
  });

  it('resizes a selected rectangle without changing its id or style and can undo the result', () => {
    const { button, canvas, editor, rectangles } = openEditor();
    mouse(canvas(), 'mousedown', 40, 35);
    mouse(window, 'mouseup', 150, 100);
    const original = rectangles()[0];
    const historySize = editor.getState().historyStack.length;

    mouse(canvas(), 'mousedown', 40, 35);
    mouse(window, 'mousemove', 20, 10);
    expect(rectangles()[0]).toEqual(original);
    expect(button('#btn-download-png').disabled).toBe(true);
    mouse(window, 'mouseup', 20, 10);
    expect(rectangles()[0]).toEqual({ ...original, x: 20, y: 10, width: 130, height: 90 });
    expect(editor.getState().historyStack).toHaveLength(historySize + 1);
    editor.undo();
    expect(rectangles()[0]).toEqual(original);
    expect(button('#btn-download-png').disabled).toBe(false);
  });
});
