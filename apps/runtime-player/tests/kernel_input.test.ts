// TASK-dsl-input-command, Pha 5: kernel giữ `activeInput` khi VM dừng ở INPUT và nhận giá trị qua
// `submitInput`. Chương trình dựng bằng tay (compiler chưa nhận `input`).
// Dùng kernel thật + StorageAdapter thật (localStorage của jsdom, gắn trong tests/setup.ts).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction, InputInstruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-input-test';

const loc = (line: number) => ({ fileId: 'main.vns', line });

/** Chương trình: D1 -> input name -> D2 "Chào {name}" -> D3. */
function buildProgram(options?: { withDefault?: boolean; secondLine?: string }): Instruction[] {
  const input: InputInstruction = {
    type: 'INPUT',
    variable: 'name',
    prompt: 'Tên của {who}?',
    scope: 'global',
    loc: loc(5),
  };
  if (options?.withDefault ?? true) {
    input.defaultValue = 'Hero';
  }
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'ASSIGN', variable: 'name', value: { type: 'Literal', value: '' }, loc: loc(2) },
    { type: 'ASSIGN', variable: 'who', value: { type: 'Literal', value: 'bạn' }, loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(4) },
    input,
    {
      type: 'DIALOGUE',
      character: 'narrator',
      text: options?.secondLine ?? 'Chào {name}',
      loc: loc(6),
    },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(7) },
  ];
}

/** Chương trình không có input, dùng cho hot-reload. */
function buildPlainProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Plain one', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Plain two', loc: loc(3) },
  ];
}

const EXPECTED_INPUT = { prompt: 'Tên của bạn?', defaultValue: 'Hero' };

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
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

function createKernel(program: Instruction[], adapters: KernelAdapters = createAdapters()) {
  return new VNRuntimeKernel(program, adapters, { initialMode: 'TITLE' });
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** New Game -> D1 -> tiến một lần để chạm INPUT. */
async function reachInput(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.startNewGame();
  expect(kernel.getState().dialogue.rawText).toBe('D1');
  await advanceLine(kernel);
}

describe('VNRuntimeKernel: input state (TASK-dsl-input-command, Pha 5)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('TC-16: reaching input', () => {
    it('TC-16: exposes activeInput with the interpolated prompt and the default value', async () => {
      const kernel = createKernel(buildProgram());
      await kernel.startNewGame();
      expect(kernel.getState().activeInput).toBeNull();

      await advanceLine(kernel);

      expect(kernel.getState().mode).toBe('GAMEPLAY');
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);
    });

    it('TC-16: uses an empty defaultValue when the instruction has no default', async () => {
      const kernel = createKernel(buildProgram({ withDefault: false }));
      await reachInput(kernel);

      expect(kernel.getState().activeInput).toEqual({ prompt: 'Tên của bạn?', defaultValue: '' });
    });

    it('TC-16: publishes activeInput to subscribers', async () => {
      const kernel = createKernel(buildProgram());
      const listener = vi.fn();
      kernel.subscribe(listener);

      await reachInput(kernel);

      const lastState = listener.mock.calls.at(-1)?.[0] as
        ReturnType<VNRuntimeKernel['getState']> | undefined;
      expect(lastState?.activeInput).toEqual(EXPECTED_INPUT);
    });

    it('TC-16: advance() does nothing while the input overlay is open', async () => {
      const adapters = createAdapters();
      const kernel = createKernel(buildProgram(), adapters);
      await reachInput(kernel);
      if (!adapters.audio) throw new Error('audio adapter missing');
      const stopVoice = vi.mocked(adapters.audio.stopVoice);
      const stopVoiceCalls = stopVoice.mock.calls.length;
      const variablesBefore = kernel.getVariables();

      kernel.completeDialogue();
      await kernel.advance();
      await kernel.advance();

      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);
      expect(kernel.getState().dialogue.rawText).toBe('D1');
      expect(kernel.getState().backlog.map(entry => entry.text)).toEqual(['D1']);
      expect(kernel.getVariables()).toEqual(variablesBefore);
      expect(stopVoice.mock.calls.length).toBe(stopVoiceCalls);
    });
  });

  describe('TC-17: submitting a value', () => {
    it('TC-17: submitInput clears activeInput and continues to the next line with the value', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);

      await kernel.submitInput('Ren');

      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getVariables().name).toBe('Ren');
      expect(kernel.getState().dialogue.isVisible).toBe(true);
      expect(kernel.getState().dialogue.rawText).toBe('Chào Ren');
    });

    it('TC-17: emits activeInput = null before continuing', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      const seen: Array<ReturnType<VNRuntimeKernel['getState']>['activeInput']> = [];
      kernel.subscribe(state => {
        seen.push(state.activeInput);
      });

      await kernel.submitInput('Ren');

      expect(seen.length).toBeGreaterThan(0);
      expect(seen.at(-1)).toBeNull();
    });

    it('TC-17: submitInput does nothing when no input is active', async () => {
      const kernel = createKernel(buildProgram());
      await kernel.startNewGame();
      expect(kernel.getState().activeInput).toBeNull();

      await expect(kernel.submitInput('X')).resolves.toBeUndefined();

      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().dialogue.rawText).toBe('D1');
      expect(kernel.getVariables().name).toBe('');
    });

    it('TC-17: submitInput does nothing outside gameplay', async () => {
      const kernel = createKernel(buildProgram());
      expect(kernel.getState().mode).toBe('TITLE');

      await expect(kernel.submitInput('X')).resolves.toBeUndefined();

      expect(kernel.getState().mode).toBe('TITLE');
      expect(kernel.getVariables().name).toBeUndefined();
    });

    it('TC-17: two calls in a row without await send only the first value', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);

      const first = kernel.submitInput('A');
      const second = kernel.submitInput('B');
      await Promise.all([first, second]);

      expect(kernel.getVariables().name).toBe('A');
      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().dialogue.rawText).toBe('Chào A');
      expect(kernel.getState().backlog.map(entry => entry.text)).toEqual(['D1', 'Chào A']);
    });
  });

  describe('TC-18: Skip and Auto', () => {
    it('TC-18: SKIP stops at input and falls back to NORMAL', async () => {
      const kernel = createKernel(buildProgram());
      await kernel.startNewGame();
      kernel.toggleSkip();
      expect(kernel.getState().playbackMode).toBe('SKIP');

      await advanceLine(kernel);

      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);
      expect(kernel.getState().playbackMode).toBe('NORMAL');
    });

    it('TC-18: AUTO pauses at input and resumes AUTO after submitInput', async () => {
      vi.useFakeTimers();
      const kernel = createKernel(buildProgram());
      await kernel.startNewGame();
      kernel.toggleAuto();
      expect(kernel.getState().playbackMode).toBe('AUTO');

      // D1 xong -> Auto tự tiến tới INPUT
      kernel.completeDialogue();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);

      // Auto không tự chạy tiếp khi overlay đang mở
      await vi.advanceTimersByTimeAsync(30_000);
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);
      expect(kernel.getState().backlog.map(entry => entry.text)).toEqual(['D1']);
      expect(kernel.getVariables().name).toBe('');

      await kernel.submitInput('Ren');

      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().playbackMode).toBe('AUTO');
      expect(kernel.getState().dialogue.rawText).toBe('Chào Ren');
    });
  });

  describe('TC-19: rollback', () => {
    it('TC-19: rolling back from the line after input shows the input overlay again', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      await kernel.submitInput('Ren');
      expect(kernel.getState().dialogue.rawText).toBe('Chào Ren');

      expect(kernel.rollback()).toBe(true);

      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);
    });

    it('TC-19: rolling back while the overlay is open clears activeInput and shows the previous line', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);

      expect(kernel.rollback()).toBe(true);

      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().dialogue.isVisible).toBe(true);
      expect(kernel.getState().dialogue.rawText).toBe('D1');
    });

    it('TC-19: two rollbacks from the line after input go input -> D1', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      await kernel.submitInput('Ren');

      kernel.rollback();
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);

      kernel.rollback();
      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().dialogue.rawText).toBe('D1');
    });
  });

  describe('TC-20: save/load and reset', () => {
    it('TC-20: a save made at the input restores activeInput in a new kernel', async () => {
      const kernelA = createKernel(buildProgram());
      await reachInput(kernelA);
      await kernelA.saveSlot(1);

      const kernelB = createKernel(buildProgram());
      expect(kernelB.getState().activeInput).toBeNull();
      await kernelB.loadSlot(1);

      expect(kernelB.getState().mode).toBe('GAMEPLAY');
      expect(kernelB.getState().activeInput).toEqual(EXPECTED_INPUT);

      await kernelB.submitInput('Ren');
      expect(kernelB.getState().activeInput).toBeNull();
      expect(kernelB.getState().dialogue.rawText).toBe('Chào Ren');
    });

    it('TC-20: loading a save made on a normal line clears a stale activeInput', async () => {
      const kernelA = createKernel(buildProgram());
      await kernelA.startNewGame();
      await kernelA.saveSlot(2);

      const kernelB = createKernel(buildProgram());
      await reachInput(kernelB);
      expect(kernelB.getState().activeInput).toEqual(EXPECTED_INPUT);

      await kernelB.loadSlot(2);

      expect(kernelB.getState().activeInput).toBeNull();
      expect(kernelB.getState().dialogue.rawText).toBe('D1');
    });

    it("TC-20: resolveDesync('continue') sets activeInput from the VM position", async () => {
      const kernelA = createKernel(buildProgram());
      await reachInput(kernelA);
      await kernelA.saveSlot(1);

      // Cùng bố cục lệnh nhưng khác nội dung -> script hash lệch
      const kernelB = createKernel(buildProgram({ secondLine: 'Xin chào {name}' }));
      await kernelB.loadSlot(1);
      expect(kernelB.getState().activeModal).toBe('desync');

      kernelB.resolveDesync('continue');

      expect(kernelB.getState().mode).toBe('GAMEPLAY');
      expect(kernelB.getState().activeModal).toBe('none');
      expect(kernelB.getState().activeInput).toEqual(EXPECTED_INPUT);
    });

    it("TC-20: resolveDesync('cancel') restores activeInput of the pre-load position", async () => {
      const kernelA = createKernel(buildProgram());
      await kernelA.startNewGame();
      await kernelA.saveSlot(1);

      const kernelB = createKernel(buildProgram({ secondLine: 'Xin chào {name}' }));
      await reachInput(kernelB);
      await kernelB.loadSlot(1);
      expect(kernelB.getState().activeModal).toBe('desync');

      kernelB.resolveDesync('cancel');

      expect(kernelB.getState().activeModal).toBe('none');
      expect(kernelB.getState().activeInput).toEqual(EXPECTED_INPUT);
    });

    it("TC-20: resolveDesync('restart') clears activeInput", async () => {
      const kernelA = createKernel(buildProgram());
      await reachInput(kernelA);
      await kernelA.saveSlot(1);

      const kernelB = createKernel(buildProgram({ secondLine: 'Xin chào {name}' }));
      await reachInput(kernelB);
      await kernelB.loadSlot(1);
      expect(kernelB.getState().activeModal).toBe('desync');

      kernelB.resolveDesync('restart');

      expect(kernelB.getState().activeInput).toBeNull();
    });

    it('TC-20: startNewGame clears activeInput', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);

      await kernel.startNewGame();

      expect(kernel.getState().activeInput).toBeNull();
      expect(kernel.getState().dialogue.rawText).toBe('D1');
    });

    it('TC-20: returnToTitle clears activeInput', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);

      kernel.returnToTitle();

      expect(kernel.getState().mode).toBe('TITLE');
      expect(kernel.getState().activeInput).toBeNull();
    });

    it('TC-20: loadProgram (hot-reload) with a program without input clears activeInput', async () => {
      const kernel = createKernel(buildProgram());
      await reachInput(kernel);
      expect(kernel.getState().activeInput).toEqual(EXPECTED_INPUT);

      await kernel.loadProgram(buildPlainProgram());

      expect(kernel.getState().mode).toBe('GAMEPLAY');
      expect(kernel.getState().activeInput).toBeNull();
    });
  });
});
