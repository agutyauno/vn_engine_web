// Phần còn sót của TASK-vm-runtime-error-surface:
// - rollback() bắt lỗi khi dựng lại lựa chọn/ô nhập và vào trạng thái lỗi thay vì ném ra ngoài;
// - saveSlot() không ghi save khi đang có lỗi runtime;
// - RuntimeErrorModal tự focus nút "Back to Title" khi mở.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/preact';
import type { ExpressionAST, Instruction } from '@vn-engine/shared-types';
import { VisualNovelVM, VariableNotFoundError } from '@vn-engine/core-vm';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters, PlayerUIActions, PlayerViewState } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { RuntimeErrorModal } from '../src/ui/components/modals/RuntimeErrorModal';

const PROJECT_ID = 'kernel-runtime-error-leftovers-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });
const ident = (name: string): ExpressionAST => ({ type: 'Identifier', name });

function createAdapters(storage: StorageAdapter): KernelAdapters {
  return {
    renderer: {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      captureThumbnail: vi.fn().mockResolvedValue(''),
    },
    audio: {
      applySideEffect: vi.fn(),
      syncStateCatchUp: vi.fn(),
      stopVoice: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
      stopAll: vi.fn(),
    },
    storage,
  };
}

function choiceProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    {
      type: 'CHOICE',
      choices: [
        { text: 'A', targetScene: 'a' },
        { text: 'B', targetScene: 'b' },
      ],
      loc: loc(3),
    },
    { type: 'SCENE', name: 'a', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked A', loc: loc(5) },
    { type: 'HALT', loc: loc(6) },
    { type: 'SCENE', name: 'b', loc: loc(7) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked B', loc: loc(8) },
    { type: 'HALT', loc: loc(9) },
  ];
}

function failingProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'ASSIGN', variable: 'x', value: ident('missing'), loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(4) },
  ];
}

async function clickThrough(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

describe('runtime error leftovers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('rollback() enters the runtime error state when rebuilding the choice menu throws', async () => {
    const storage = new StorageAdapter({ projectId: PROJECT_ID });
    const kernel = new VNRuntimeKernel(choiceProgram(), createAdapters(storage), {
      initialMode: 'TITLE',
    });
    await kernel.startNewGame();
    await clickThrough(kernel);
    expect(kernel.getState().activeChoices).toHaveLength(2);
    await kernel.selectChoice(0);
    expect(kernel.getState().dialogue.rawText).toBe('Picked A');

    // Lần dựng lại lựa chọn sau khi tua về CHOICE ném lỗi (ví dụ điều kiện tham chiếu biến hỏng).
    vi.spyOn(VisualNovelVM.prototype, 'getAvailableChoices').mockImplementationOnce(() => {
      throw new VariableNotFoundError('ghost');
    });

    let result: boolean | undefined;
    expect(() => {
      result = kernel.rollback();
    }).not.toThrow();

    const state = kernel.getState();
    expect(result).toBe(false);
    expect(state.activeModal).toBe('runtime_error');
    expect(state.runtimeError?.code).toBe('VariableNotFoundError');
    expect(state.activeChoices).toBeNull();
  });

  it('saveSlot() does not write a save while the runtime error is shown', async () => {
    const storage = new StorageAdapter({ projectId: PROJECT_ID });
    const kernel = new VNRuntimeKernel(failingProgram(), createAdapters(storage), {
      initialMode: 'TITLE',
    });
    await kernel.startNewGame();
    await clickThrough(kernel);
    expect(kernel.getState().activeModal).toBe('runtime_error');

    await kernel.saveSlot(2);

    expect(kernel.getState().saveSlots.every(slot => slot === null)).toBe(true);
    expect(storage.getSlots().every(slot => slot === null)).toBe(true);
    expect(kernel.getState().activeModal).toBe('runtime_error');
  });

  it('RuntimeErrorModal focuses the Back to Title button when it opens', () => {
    const state = {
      activeModal: 'runtime_error',
      runtimeError: { code: 'VariableNotFoundError', message: 'boom', showDetails: true },
    } as unknown as PlayerViewState;
    const actions = { returnToTitle: vi.fn(), openModal: vi.fn() } as unknown as PlayerUIActions;

    const { container } = render(
      <PlayerUIProvider state={state} actions={actions}>
        <RuntimeErrorModal />
      </PlayerUIProvider>,
    );

    const titleBtn = container.querySelector('#btn-runtime-error-title');
    expect(titleBtn).not.toBeNull();
    expect(document.activeElement).toBe(titleBtn);
  });
});
