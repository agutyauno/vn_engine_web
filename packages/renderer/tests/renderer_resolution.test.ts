// ============================================================================
// TASK-APPLY-SETTINGS, Pha 3 (Player áp dụng Display)
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 3, AC-11, TC-23.
//
// GameRenderer.setResolution(width, height) đổi baseWidth/baseHeight và resize
// renderer Pixi. Pixi không chạy WebGL trong Node, nên app.init được stub: stub gắn
// một renderer giả chỉ có resize() để quan sát lời gọi.
// ============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Application } from 'pixi.js';
import { GameRenderer } from '../src/renderer';

interface FakePixiRenderer {
  resize: ReturnType<typeof vi.fn>;
}

/** Stub app.init: không tạo WebGL, gắn renderer giả và ghi lại options init. */
function stubAppInit(renderer: GameRenderer): {
  fakeRenderer: FakePixiRenderer;
  initSpy: ReturnType<typeof vi.spyOn>;
} {
  const fakeRenderer: FakePixiRenderer = { resize: vi.fn() };
  const app = renderer.app as unknown as Application & { renderer: unknown };
  const initSpy = vi.spyOn(renderer.app, 'init').mockImplementation(async () => {
    app.renderer = fakeRenderer;
  });
  return { fakeRenderer, initSpy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TASK-APPLY-SETTINGS Pha 3: GameRenderer.setResolution', () => {
  it('TC-23: after init, setResolution(1080, 1920) updates base size and resizes the Pixi renderer', async () => {
    const renderer = new GameRenderer({ width: 1920, height: 1080 });
    const { fakeRenderer } = stubAppInit(renderer);
    await renderer.init();

    renderer.setResolution(1080, 1920);

    expect(renderer.baseWidth).toBe(1080);
    expect(renderer.baseHeight).toBe(1920);
    expect(fakeRenderer.resize).toHaveBeenCalledWith(1080, 1920);
  });

  it('TC-23: calling setResolution again with the same size does not resize again', async () => {
    const renderer = new GameRenderer({ width: 1920, height: 1080 });
    const { fakeRenderer } = stubAppInit(renderer);
    await renderer.init();

    renderer.setResolution(1080, 1920);
    renderer.setResolution(1080, 1920);

    expect(fakeRenderer.resize).toHaveBeenCalledTimes(1);
  });

  it('TC-23: setResolution before init does not throw and the new size is used by init', async () => {
    const renderer = new GameRenderer({ width: 1920, height: 1080 });
    const { initSpy } = stubAppInit(renderer);

    expect(() => renderer.setResolution(1080, 1920)).not.toThrow();
    expect(renderer.baseWidth).toBe(1080);
    expect(renderer.baseHeight).toBe(1920);

    await renderer.init();

    expect(initSpy).toHaveBeenCalledWith(expect.objectContaining({ width: 1080, height: 1920 }));
  });
});
