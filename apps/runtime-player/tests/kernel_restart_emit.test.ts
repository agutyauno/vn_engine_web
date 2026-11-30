// ============================================================================
// TASK-preview-reload-and-save-backlog, Pha 2 (goldfish-diff F2, spec 7.3): Play/F5 restart
// phải phát state mới (modal đóng, hộp thoại cũ ẩn) trước khi chạy kịch bản, kể cả khi lệnh
// đầu tiên là chuyển cảnh còn đang chờ renderer.
// ============================================================================
import { describe, it, expect, vi } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters, LoadProgramOptions, PlayerViewState } from '../src/core/contracts';

function buildProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 's1' },
    { type: 'BACKGROUND', assetId: 'bg_x' },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'L1' },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'L2' },
  ];
}

describe('VNRuntimeKernel: restart emits before running (spec 7.3, goldfish-diff F2)', () => {
  it('TC-09: restart from GAMEPLAY with the Backlog open emits a closed-modal, hidden-dialogue state while the first background is still pending', async () => {
    const applySideEffect = vi.fn<(instr: Instruction) => Promise<void>>();
    applySideEffect.mockResolvedValue(undefined);
    const adapters: KernelAdapters = {
      renderer: {
        applySideEffect,
        syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      },
      audio: {
        applySideEffect: vi.fn(),
        syncStateCatchUp: vi.fn(),
        stopVoice: vi.fn(),
        stopAll: vi.fn(),
        stopMusic: vi.fn().mockResolvedValue(undefined),
        setVolume: vi.fn(),
        setMute: vi.fn(),
        playVoice: vi.fn(),
      },
    };
    const kernel = new VNRuntimeKernel(buildProgram(), adapters, { initialMode: 'TITLE' });
    await kernel.startNewGame();
    kernel.completeDialogue();
    await kernel.advance();
    expect(kernel.getState().dialogue.rawText).toBe('L2');
    kernel.openModal('backlog');
    expect(kernel.getState().activeModal).toBe('backlog');

    // Lần chạy sau restart: chuyển cảnh đầu tiên treo cho tới khi test thả ra.
    let releaseBackground: () => void = () => undefined;
    applySideEffect.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          releaseBackground = resolve;
        }),
    );
    const emitted: Pick<PlayerViewState, 'activeModal' | 'dialogue'>[] = [];
    kernel.subscribe(state => {
      emitted.push({ activeModal: state.activeModal, dialogue: { ...state.dialogue } });
    });

    const options: LoadProgramOptions & { restart?: boolean } = {
      restart: true,
      startGameplay: true,
    };
    const reload = kernel.loadProgram(buildProgram(), options);
    await vi.waitFor(() => expect(applySideEffect).toHaveBeenCalledTimes(2));

    const last = emitted[emitted.length - 1];
    expect(last).toBeDefined();
    expect(last?.activeModal).toBe('none');
    expect(last?.dialogue.isVisible).toBe(false);

    releaseBackground();
    await reload;
    expect(kernel.getState().dialogue.rawText).toBe('L1');
  });
});
