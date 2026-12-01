import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as canvasStage from '../../src/editor/canvas-stage';
import { initEditor } from '../../src/editor/index';

function openEditor() {
  const container = document.createElement('div');
  document.body.append(container);
  const onDownloadPng = vi.fn();
  const controller = initEditor(container, { initialSearch: '?mode=viewport', onDownloadPng });
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
  const canvas = () => container.querySelector<HTMLCanvasElement>('#editor-canvas')!;
  const outline = () => container.querySelector<HTMLElement>('#redact-drag-outline')!;
  const redactions = () => controller.getState().annotations.filter((item) => item.type === 'redaction');
  button('#tool-redact').click();
  return { button, canvas, outline, controller, redactions, onDownloadPng };
}

function mouse(target: EventTarget, name: string, clientX: number, clientY: number, button = 0) {
  target.dispatchEvent(new MouseEvent(name, { bubbles: true, clientX, clientY, button }));
}

describe('Redact tool', () => {
  beforeEach(() => {
    vi.spyOn(canvasStage, 'renderCanvasStage').mockImplementation(() => {});
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('previews a scaled outline without a redraw and commits both modes in either direction', () => {
    const { button, canvas, outline, controller, redactions } = openEditor();
    expect(button('#tool-redact').getAttribute('aria-pressed')).toBe('true');
    expect(button('[data-redact-mode="blur"]').getAttribute('aria-pressed')).toBe('true');
    const originalHistory = controller.getState().historyStack.length;
    vi.spyOn(canvas(), 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(30, 40, 480, 290));

    vi.mocked(canvasStage.renderCanvasStage).mockClear();
    mouse(canvas(), 'mousedown', 40, 50);
    mouse(window, 'mousemove', 150, 100);
    expect(outline().hidden).toBe(false);
    expect(parseFloat(outline().style.width)).toBeCloseTo(100 * 220 / 960);
    expect(parseFloat(outline().style.height)).toBeCloseTo(100 * 100 / 580);
    expect(canvasStage.renderCanvasStage).not.toHaveBeenCalled();
    expect(redactions()).toEqual([]);
    mouse(window, 'mouseup', 160, 110);
    expect(redactions()).toEqual([
      expect.objectContaining({ mode: 'blur', x: 20, y: 20, width: 240, height: 120 }),
    ]);
    expect(outline().hidden).toBe(true);

    button('[data-redact-mode="cover"]').click();
    mouse(canvas(), 'mousedown', 180, 90);
    mouse(window, 'mouseup', -30, -40);
    expect(redactions()[1]).toMatchObject({ mode: 'cover', x: 0, y: 0, width: 300, height: 100 });
    expect(controller.getState().historyStack).toHaveLength(originalHistory + 2);
    expect(button('[data-redact-mode="cover"]').getAttribute('aria-pressed')).toBe('true');
    expect(controller.getState().activeTool).toBe('redact');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }));
    expect(redactions()).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    expect(redactions()).toEqual([]);
    expect(controller.getState().historyStack).toHaveLength(originalHistory);
  });

  it('blocks downloads in the handler during a drag and ignores clicks and secondary buttons', () => {
    const { button, canvas, outline, controller, redactions, onDownloadPng } = openEditor();
    const originalHistory = controller.getState().historyStack.length;
    const download = button('#btn-download-png');
    mouse(canvas(), 'mousedown', 50, 50, 2);
    mouse(window, 'mouseup', 90, 90, 2);
    expect(download.disabled).toBe(false);
    expect(outline().hidden).toBe(true);

    mouse(canvas(), 'mousedown', 50, 50);
    mouse(window, 'mouseup', 100, 100, 2);
    expect(download.disabled).toBe(true);
    expect(download.getAttribute('aria-disabled')).toBe('true');
    download.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onDownloadPng).not.toHaveBeenCalled();

    mouse(window, 'mouseup', 50, 50);
    expect(download.disabled).toBe(false);
    expect(outline().hidden).toBe(true);
    expect(redactions()).toEqual([]);
    expect(controller.getState().historyStack).toHaveLength(originalHistory);
  });

  it.each(['Escape', 'window blur', 'tool change', 'mode change', 'new capture'])(
    'discards the active rectangle on %s',
    (action) => {
      const { button, canvas, outline, controller, redactions } = openEditor();
      if (action === 'new capture') button('[data-redact-mode="cover"]').click();
      const originalHistory = controller.getState().historyStack.length;
      mouse(canvas(), 'mousedown', 50, 50);
      mouse(window, 'mousemove', 90, 90);

      switch (action) {
        case 'Escape':
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          break;
        case 'window blur':
          window.dispatchEvent(new Event('blur'));
          break;
        case 'tool change':
          controller.setTool('crop');
          break;
        case 'mode change':
          button('[data-redact-mode="cover"]').click();
          break;
        case 'new capture':
          controller.loadSampleCapture();
          expect(controller.getState().redactionMode).toBe('blur');
          break;
      }

      mouse(window, 'mouseup', 90, 90);
      expect(redactions()).toEqual([]);
      expect(controller.getState().historyStack).toHaveLength(originalHistory);
      expect(outline().hidden).toBe(true);
      if (action === 'tool change') {
        expect(button('#btn-download-png').disabled).toBe(true);
        controller.setTool('arrow');
      }
      expect(button('#btn-download-png').disabled).toBe(false);
    },
  );

  it('hides a failed redaction preview and restores downloading after undo', () => {
    const { button, canvas, controller, onDownloadPng } = openEditor();
    vi.mocked(canvasStage.renderCanvasStage).mockImplementationOnce(() => {
      throw new Error('Canvas 2D blur is unavailable.');
    });
    mouse(canvas(), 'mousedown', 50, 50);
    mouse(window, 'mouseup', 90, 90);
    expect(canvas().style.visibility).toBe('hidden');
    expect(document.querySelector<HTMLElement>('#redact-preview-status')?.hidden).toBe(false);
    expect(button('#btn-download-png').disabled).toBe(true);
    button('#btn-download-png').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onDownloadPng).not.toHaveBeenCalled();

    controller.undo();
    expect(canvas().style.visibility).toBe('');
    expect(document.querySelector<HTMLElement>('#redact-preview-status')?.hidden).toBe(true);
    expect(button('#btn-download-png').disabled).toBe(false);
  });
});
