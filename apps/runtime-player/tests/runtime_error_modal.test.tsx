// ============================================================================
// TASK-vm-runtime-error-surface, Pha 3 (UI và nối)
// Spec: docs/tasks/TASK-vm-runtime-error-surface.md AC-07, AC-08, AC-09, mục 3.2, 4.4,
// TC-13..TC-16.
//
// RuntimeErrorModal (không props) đọc state.runtimeError qua usePlayerState và gọi
// actions qua usePlayerActions. Hộp có id `modal-runtime-error`, tiêu đề
// "Something went wrong", nút `btn-runtime-error-title` ("Back to Title" ->
// returnToTitle()) và `btn-runtime-error-load` ("Load Game" -> openModal('load')).
// PlayerApp render nó khi activeModal === 'runtime_error'.
// ============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/preact';
import type { ExpressionAST, Instruction } from '@vn-engine/shared-types';
import type {
  KernelAdapters,
  PlayerUIActions,
  PlayerViewState,
  RuntimeErrorInfo,
} from '../src/core/contracts';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { PlayerApp } from '../src/ui/components/PlayerApp';
import { RuntimeErrorModal } from '../src/ui/components/modals/RuntimeErrorModal';

const GENERIC_SENTENCE = 'The game ran into an error and cannot continue.';

const SAMPLE_ERROR: Omit<RuntimeErrorInfo, 'showDetails'> = {
  code: 'VariableNotFoundError',
  message: 'Variable "missingFlag" is not defined',
  sceneName: 'chapter_two',
  fileName: 'story.vns',
  line: 42,
};

// ---------------------------------------------------------------------------
// State và actions giả
// ---------------------------------------------------------------------------
function createMockState(overrides: Partial<PlayerViewState> = {}): PlayerViewState {
  return {
    mode: 'GAMEPLAY',
    playbackMode: 'NORMAL',
    isControlsHidden: false,
    isCleanArtMode: false,
    isAwaitingPauseAdvance: false,
    dialogue: {
      isVisible: true,
      speakerName: 'Alice',
      rawText: 'Before the error.',
      isComplete: true,
      canAdvance: true,
      isSeen: false,
    },
    activeChoices: null,
    activeInspectModal: null,
    activeModal: 'none',
    runtimeError: null,
    settings: {
      textSpeed: 40,
      autoDelayMs: 1500,
      fontSize: 'medium',
      boxOpacity: 0.85,
      unmetChoiceDisplay: 'disabled',
    },
    activeToast: null,
    titleConfig: { title: 'Visual Novel' },
    hasSaveData: false,
    pendingConfirm: null,
    audio: {
      masterVolume: 1,
      channelVolumes: { music: 1, sound: 1, voice: 1, ambience: 1 },
      isMuted: false,
      currentTracks: {},
    },
    backlog: [],
    saveSlots: [null, null, null, null, null, null],
    quickSaveSlot: null,
    ...overrides,
  };
}

function createMockActions(): PlayerUIActions {
  return {
    startNewGame: vi.fn(),
    returnToTitle: vi.fn(),
    advance: vi.fn(),
    completeDialogue: vi.fn(),
    selectChoice: vi.fn(),
    rollback: vi.fn(),
    toggleAuto: vi.fn(),
    toggleSkip: vi.fn(),
    toggleHideControls: vi.fn(),
    toggleCleanArt: vi.fn(),
    toggleMute: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    closeInspect: vi.fn(),
    setAudioVolume: vi.fn(),
    setTextSpeed: vi.fn(),
    setAutoDelay: vi.fn(),
    setFontSize: vi.fn(),
    setBoxOpacity: vi.fn(),
    restoreDefaultSettings: vi.fn(),
    showToast: vi.fn(),
    saveSlot: vi.fn().mockResolvedValue(undefined),
    loadSlot: vi.fn().mockResolvedValue(undefined),
    quickSave: vi.fn().mockResolvedValue(undefined),
    quickLoad: vi.fn().mockResolvedValue(undefined),
    replayVoice: vi.fn(),
    resolveDesync: vi.fn(),
    continueGame: vi.fn(),
    deleteSlot: vi.fn(),
    confirmPending: vi.fn(),
    cancelPending: vi.fn(),
    unlockAudio: vi.fn(),
  };
}

function errorState(showDetails: boolean): PlayerViewState {
  return createMockState({
    activeModal: 'runtime_error',
    runtimeError: { ...SAMPLE_ERROR, showDetails },
  });
}

// ---------------------------------------------------------------------------
// Kernel thật cho TC-16 (chương trình dựng tay như kernel_runtime_error.test.ts,
// vì trình biên dịch chặn biến chưa định nghĩa)
// ---------------------------------------------------------------------------
const PROJECT_ID = 'runtime-error-modal-test';
const FILE_ID = 'main.vns';
const loc = (line: number) => ({ fileId: FILE_ID, line });
const lit = (value: number): ExpressionAST => ({ type: 'Literal', value });
const ident = (name: string): ExpressionAST => ({ type: 'Identifier', name });

/** D1 -> ASSIGN x = missing + 1 (dòng 5, ném VariableNotFoundError) -> D2. */
function buildFailingAssignProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    {
      type: 'ASSIGN',
      variable: 'x',
      value: { type: 'BinaryExpression', operator: '+', left: ident('missing'), right: lit(1) },
      loc: loc(5),
    },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(6) },
  ];
}

function createAdapters(): KernelAdapters {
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
      stopAll: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

describe('RuntimeErrorModal and PlayerApp wiring (TASK-vm-runtime-error-surface, Pha 3)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('TC-13: with showDetails true shows message, scene and line; buttons call returnToTitle and openModal(load)', () => {
    const actions = createMockActions();
    const { container } = render(
      <PlayerUIProvider state={errorState(true)} actions={actions}>
        <RuntimeErrorModal />
      </PlayerUIProvider>,
    );

    const modal = container.querySelector('#modal-runtime-error');
    expect(modal).not.toBeNull();
    const modalText = modal?.textContent ?? '';
    expect(modalText).toContain('Something went wrong');
    expect(modalText).toContain(SAMPLE_ERROR.message);
    expect(modalText).toContain('chapter_two');
    expect(modalText).toContain('42');

    const titleBtn = container.querySelector<HTMLButtonElement>('#btn-runtime-error-title');
    const loadBtn = container.querySelector<HTMLButtonElement>('#btn-runtime-error-load');
    expect(titleBtn).not.toBeNull();
    expect(loadBtn).not.toBeNull();
    expect(titleBtn?.textContent).toContain('Back to Title');
    expect(loadBtn?.textContent).toContain('Load Game');

    fireEvent.click(titleBtn as HTMLButtonElement);
    expect(actions.returnToTitle).toHaveBeenCalledTimes(1);
    expect(actions.openModal).not.toHaveBeenCalled();

    fireEvent.click(loadBtn as HTMLButtonElement);
    expect(actions.openModal).toHaveBeenCalledTimes(1);
    expect(actions.openModal).toHaveBeenCalledWith('load');
  });

  it('TC-14: with showDetails false shows only the generic sentence and no message, scene, line or code', () => {
    const actions = createMockActions();
    const { container } = render(
      <PlayerUIProvider state={errorState(false)} actions={actions}>
        <RuntimeErrorModal />
      </PlayerUIProvider>,
    );

    const modal = container.querySelector('#modal-runtime-error');
    expect(modal).not.toBeNull();
    const modalText = modal?.textContent ?? '';
    expect(modalText).toContain('Something went wrong');
    expect(modalText).toContain(GENERIC_SENTENCE);

    // Không lộ chi tiết kỹ thuật ở bất kỳ đâu trong DOM (kể cả thuộc tính).
    const html = container.innerHTML;
    expect(html).not.toContain(SAMPLE_ERROR.message);
    expect(html).not.toContain('missingFlag');
    expect(html).not.toContain('chapter_two');
    expect(html).not.toContain('42');
    expect(html).not.toContain('VariableNotFoundError');
    expect(html).not.toContain('story.vns');

    // Hai nút vẫn có để người chơi thoát khỏi trạng thái lỗi.
    expect(container.querySelector('#btn-runtime-error-title')).not.toBeNull();
    expect(container.querySelector('#btn-runtime-error-load')).not.toBeNull();
  });

  it('TC-15: PlayerApp renders RuntimeErrorModal for runtime_error, and the load modal instead of it for load', () => {
    const errorRender = render(
      <PlayerUIProvider state={errorState(true)} actions={createMockActions()}>
        <PlayerApp />
      </PlayerUIProvider>,
    );
    expect(errorRender.container.querySelector('#modal-runtime-error')).not.toBeNull();
    expect(errorRender.container.querySelector('#modal-saveload')).toBeNull();
    cleanup();

    const loadState = createMockState({
      activeModal: 'load',
      runtimeError: { ...SAMPLE_ERROR, showDetails: true },
    });
    const loadRender = render(
      <PlayerUIProvider state={loadState} actions={createMockActions()}>
        <PlayerApp />
      </PlayerUIProvider>,
    );
    expect(loadRender.container.querySelector('#modal-saveload')).not.toBeNull();
    expect(loadRender.container.querySelector('#modal-runtime-error')).toBeNull();
  });

  it('TC-16: with a real kernel, gameplay hotkeys on window neither close the error modal nor advance the story', async () => {
    const kernel = new VNRuntimeKernel(buildFailingAssignProgram(), createAdapters(), {
      initialMode: 'TITLE',
    });

    const { container } = render(
      <PlayerUIProvider kernel={kernel}>
        <PlayerApp />
      </PlayerUIProvider>,
    );

    // Vào lỗi: New Game ở D1, bấm qua để chạm ASSIGN lỗi.
    await act(async () => {
      await kernel.startNewGame();
    });
    expect(kernel.getState().dialogue.rawText).toBe('D1');
    await act(async () => {
      kernel.completeDialogue();
      await kernel.advance();
    });

    expect(kernel.getState().activeModal).toBe('runtime_error');
    expect(kernel.getState().runtimeError).toBeTruthy();
    expect(container.querySelector('#modal-runtime-error')).not.toBeNull();

    const dialogueBefore = { ...kernel.getState().dialogue };

    for (const key of ['Escape', 'Enter', 'ArrowRight', 'a', 's', 'l']) {
      await act(async () => {
        fireEvent.keyDown(window, { key });
        await Promise.resolve();
      });

      const state = kernel.getState();
      expect(state.activeModal, `after ${key}`).toBe('runtime_error');
      expect(state.runtimeError, `after ${key}`).toBeTruthy();
      expect(state.playbackMode, `after ${key}`).toBe('NORMAL');
      expect(state.dialogue.rawText, `after ${key}`).toBe(dialogueBefore.rawText);
      expect(state.dialogue, `after ${key}`).toEqual(dialogueBefore);
      expect(container.querySelector('#modal-runtime-error'), `after ${key}`).not.toBeNull();
    }
  });
});

// Task: docs/tasks/TASK-beginner-usability.md, Phase 1 (AC-07).
describe('RuntimeErrorModal: file line (TASK-beginner-usability)', () => {
  const PROJECT_FILE_ID = 'file-abc123';

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function renderModal(runtimeError: RuntimeErrorInfo): HTMLElement {
    const state = createMockState({ activeModal: 'runtime_error', runtimeError });
    return render(
      <PlayerUIProvider state={state} actions={createMockActions()}>
        <RuntimeErrorModal />
      </PlayerUIProvider>,
    ).container as HTMLElement;
  }

  /** Text of every element in the box that reads as a "File" line, whatever its markup. */
  function fileLines(container: HTMLElement): string[] {
    return [...container.querySelectorAll('#modal-runtime-error *')]
      .map(element => element.textContent?.trim() ?? '')
      .filter(content => content.startsWith('File'));
  }

  /** Plays a failing program of a real kernel, loaded with or without the file names. */
  async function renderKernelError(fileNames?: Record<string, string>): Promise<HTMLElement> {
    const program = buildFailingAssignProgram().map(ins => ({
      ...ins,
      loc: { fileId: PROJECT_FILE_ID, line: ins.loc?.line ?? 0 },
    }));
    const kernel = new VNRuntimeKernel(program, createAdapters(), { initialMode: 'TITLE' });
    const { container } = render(
      <PlayerUIProvider kernel={kernel}>
        <PlayerApp />
      </PlayerUIProvider>,
    );
    await act(async () => {
      await kernel.loadProgram(program, {
        restart: true,
        ...(fileNames !== undefined ? { fileNames } : {}),
      });
    });
    await act(async () => {
      kernel.completeDialogue();
      await kernel.advance();
    });
    // The details are shown, so a missing File line is not just a hidden box.
    expect(container.querySelector('#modal-runtime-error')?.textContent).toContain('Line: 5');
    return container as HTMLElement;
  }

  it('TC-08: shows "File: <name>" when the error has a fileName', () => {
    const container = renderModal({
      ...SAMPLE_ERROR,
      fileName: 'chuong_1.vns',
      showDetails: true,
    });

    expect(fileLines(container)).toEqual(['File: chuong_1.vns']);
  });

  it('TC-08: has no File line when the error has no fileName', () => {
    const { fileName: _fileName, ...withoutName } = SAMPLE_ERROR;
    void _fileName;
    const container = renderModal({ ...withoutName, showDetails: true });

    expect(container.textContent).toContain('Line: 42');
    expect(fileLines(container)).toEqual([]);
  });

  it('TC-08: showDetails false does not show the file name', () => {
    const container = renderModal({
      ...SAMPLE_ERROR,
      fileName: 'chuong_1.vns',
      showDetails: false,
    });

    expect(container.textContent).toContain(GENERIC_SENTENCE);
    expect(fileLines(container)).toEqual([]);
    expect(container.innerHTML).not.toContain('chuong_1.vns');
  });

  it('TC-08: real kernel without fileNames: no File line and no file id anywhere', async () => {
    const container = await renderKernelError();

    expect(fileLines(container)).toEqual([]);
    expect(container.innerHTML).not.toContain(PROJECT_FILE_ID);
  });

  it('TC-08: real kernel with fileNames: the File line has the name, never the id', async () => {
    const container = await renderKernelError({ [PROJECT_FILE_ID]: 'chuong_1.vns' });

    expect(fileLines(container)).toEqual(['File: chuong_1.vns']);
    expect(container.innerHTML).not.toContain(PROJECT_FILE_ID);
  });
});
