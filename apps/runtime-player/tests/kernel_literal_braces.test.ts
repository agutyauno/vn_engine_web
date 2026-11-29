// TASK-reserved-variables-literal-braces, Pha 4: player decode ký tự đánh dấu ngoặc nhọn
// (`LITERAL_LBRACE`/`LITERAL_RBRACE` do `interpolate()` sinh ra) ở mọi chỗ hiển thị.
// Kernel thật + StorageAdapter thật (localStorage của jsdom, gắn trong tests/setup.ts);
// chương trình Instruction[] dựng tay.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LITERAL_LBRACE, LITERAL_RBRACE } from '@vn-engine/core-vm';
import type { Instruction, InputInstruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';
import { parseBacklogSegments, parseTypewriterSegments } from '../src/core/typewriter';

const PROJECT_ID = 'kernel-literal-braces-test';

const loc = (line: number) => ({ fileId: 'main.vns', line });

function hasMarker(text: string | undefined): boolean {
  if (text === undefined) return false;
  return text.includes(LITERAL_LBRACE) || text.includes(LITERAL_RBRACE);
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
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

function createKernel(program: Instruction[]): VNRuntimeKernel {
  return new VNRuntimeKernel(program, createAdapters(), { initialMode: 'TITLE' });
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** TC-19: D1 -> input name -> "Chào {name}" -> D3. */
function buildGreetingProgram(): Instruction[] {
  const input: InputInstruction = {
    type: 'INPUT',
    variable: 'name',
    prompt: 'Tên?',
    scope: 'global',
    loc: loc(4),
  };
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'ASSIGN', variable: 'name', value: { type: 'Literal', value: '' }, loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(3) },
    input,
    { type: 'DIALOGUE', character: 'narrator', text: 'Chào {name}', loc: loc(5) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(6) },
  ];
}

/** New Game -> D1 -> INPUT -> submitInput(value) -> dừng ở "Chào {name}". */
async function reachGreeting(kernel: VNRuntimeKernel, value: string): Promise<void> {
  await kernel.startNewGame();
  expect(kernel.getState().dialogue.rawText).toBe('D1');
  await advanceLine(kernel);
  expect(kernel.getState().activeInput).not.toBeNull();
  await kernel.submitInput(value);
  expect(kernel.getState().activeInput).toBeNull();
}

const NAME_WITH_TAG = '{color:red}X';

/**
 * TC-20: inspect có title `{name}` -> D1 -> INPUT có prompt chứa `\{thật\}` và `{who}`
 * -> D2 -> CHOICE "Chọn {name}".
 */
function buildInteractiveProgram(): Instruction[] {
  const input: InputInstruction = {
    type: 'INPUT',
    variable: 'answer',
    prompt: 'Tên \\{thật\\} của {who}?',
    scope: 'global',
    loc: loc(7),
  };
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    {
      type: 'ASSIGN',
      variable: 'name',
      value: { type: 'Literal', value: NAME_WITH_TAG },
      loc: loc(2),
    },
    { type: 'ASSIGN', variable: 'who', value: { type: 'Literal', value: 'Ren' }, loc: loc(3) },
    { type: 'ASSIGN', variable: 'answer', value: { type: 'Literal', value: '' }, loc: loc(4) },
    { type: 'INSPECT_BEGIN', assetId: 'photo', title: '{name}', loc: loc(5) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(6) },
    input,
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(8) },
    {
      type: 'CHOICE',
      choices: [{ text: 'Chọn {name}', targetScene: 'end' }],
      loc: loc(9),
    },
    { type: 'SCENE', name: 'end', loc: loc(10) },
    { type: 'DIALOGUE', character: 'narrator', text: 'End', loc: loc(11) },
  ];
}

const EXPECTED_PROMPT = 'Tên {thật} của Ren?';
const EXPECTED_CHOICE = `Chọn ${NAME_WITH_TAG}`;

/** New Game (INSPECT_BEGIN chạy, dừng ở D1) -> INPUT. */
async function reachInteractiveInput(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.startNewGame();
  expect(kernel.getState().dialogue.rawText).toBe('D1');
  await advanceLine(kernel);
  expect(kernel.getState().activeInput).not.toBeNull();
}

/** Từ INPUT -> D2 -> CHOICE. */
async function reachInteractiveChoice(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.submitInput('A');
  expect(kernel.getState().dialogue.rawText).toBe('D2');
  await advanceLine(kernel);
  expect(kernel.getState().activeChoices).not.toBeNull();
}

function expectInspectTitle(kernel: VNRuntimeKernel): void {
  const title = kernel.getState().activeInspectModal?.title;
  expect(hasMarker(title)).toBe(false);
  expect(title).toBe(NAME_WITH_TAG);
}

function expectInputPrompt(kernel: VNRuntimeKernel): void {
  const prompt = kernel.getState().activeInput?.prompt;
  expect(hasMarker(prompt)).toBe(false);
  expect(prompt).toBe(EXPECTED_PROMPT);
}

function expectChoiceText(kernel: VNRuntimeKernel): void {
  const text = kernel.getState().activeChoices?.[0]?.text;
  expect(hasMarker(text)).toBe(false);
  expect(text).toBe(EXPECTED_CHOICE);
}

describe('VNRuntimeKernel: literal braces (TASK-reserved-variables-literal-braces, Pha 4)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('TC-19: input value with braces through dialogue, backlog and save preview', () => {
    const VALUE = '{pause:999}Ren';
    const EXPECTED = 'Chào {pause:999}Ren';

    it('TC-19: typewriter segments of dialogue.rawText show the value literally with no pause', async () => {
      const kernel = createKernel(buildGreetingProgram());
      await reachGreeting(kernel, VALUE);

      const segments = parseTypewriterSegments(kernel.getState().dialogue.rawText);
      expect(segments).toEqual([{ text: EXPECTED }]);
      expect(segments.some(seg => seg.pauseAfterMs !== undefined)).toBe(false);
    });

    it('TC-19: backlog segments of the last entry show the same text', async () => {
      const kernel = createKernel(buildGreetingProgram());
      await reachGreeting(kernel, VALUE);

      const last = kernel.getState().backlog.at(-1);
      expect(last).toBeDefined();
      const segments = parseBacklogSegments(last?.text ?? '');
      expect(segments).toEqual([{ text: EXPECTED, color: undefined }]);
    });

    it('TC-19: saveSlot(1) stores previewText with literal braces', async () => {
      const kernel = createKernel(buildGreetingProgram());
      await reachGreeting(kernel, VALUE);

      await kernel.saveSlot(1);

      expect(kernel.getState().saveSlots[0]?.previewText).toBe(EXPECTED);
      const stored = new StorageAdapter({ projectId: PROJECT_ID }).getSlots()[0];
      expect(stored?.previewText).toBe(EXPECTED);
    });

    it('TC-19: quickSave() stores previewText with literal braces', async () => {
      const kernel = createKernel(buildGreetingProgram());
      await reachGreeting(kernel, VALUE);

      await kernel.quickSave();

      expect(kernel.getState().quickSaveSlot?.previewText).toBe(EXPECTED);
      const stored = new StorageAdapter({ projectId: PROJECT_ID }).getQuickSave();
      expect(stored?.previewText).toBe(EXPECTED);
    });

    it('TC-19: with a plain name, saveSlot and quickSave previewText is the interpolated line', async () => {
      const kernel = createKernel(buildGreetingProgram());
      await reachGreeting(kernel, 'Ren');

      await kernel.saveSlot(1);
      await kernel.quickSave();

      expect(kernel.getState().saveSlots[0]?.previewText).toBe('Chào Ren');
      expect(kernel.getState().quickSaveSlot?.previewText).toBe('Chào Ren');
      const storage = new StorageAdapter({ projectId: PROJECT_ID });
      expect(storage.getSlots()[0]?.previewText).toBe('Chào Ren');
      expect(storage.getQuickSave()?.previewText).toBe('Chào Ren');
    });
  });

  describe('TC-20: choice text, input prompt and inspect title show braces literally', () => {
    it('TC-20: inspect title from INSPECT_BEGIN shows the interpolated value literally', async () => {
      const kernel = createKernel(buildInteractiveProgram());
      await kernel.startNewGame();

      expect(kernel.getState().activeModal).toBe('inspect');
      expectInspectTitle(kernel);
    });

    it('TC-20: activeInput.prompt shows escaped braces literally', async () => {
      const kernel = createKernel(buildInteractiveProgram());
      await reachInteractiveInput(kernel);

      expectInputPrompt(kernel);
    });

    it('TC-20: activeChoices[0].text shows the interpolated value literally', async () => {
      const kernel = createKernel(buildInteractiveProgram());
      await reachInteractiveInput(kernel);
      await reachInteractiveChoice(kernel);

      expectChoiceText(kernel);
    });

    it('TC-20: loadSlot of a save at the input restores the same prompt and inspect title', async () => {
      const kernelA = createKernel(buildInteractiveProgram());
      await reachInteractiveInput(kernelA);
      await kernelA.saveSlot(1);

      const kernelB = createKernel(buildInteractiveProgram());
      await kernelB.loadSlot(1);

      expect(kernelB.getState().mode).toBe('GAMEPLAY');
      expectInputPrompt(kernelB);
      expectInspectTitle(kernelB);
    });

    it('TC-20: loadSlot of a save at the choice restores the same choice text and inspect title', async () => {
      const kernelA = createKernel(buildInteractiveProgram());
      await reachInteractiveInput(kernelA);
      await reachInteractiveChoice(kernelA);
      await kernelA.saveSlot(2);

      const kernelB = createKernel(buildInteractiveProgram());
      await kernelB.loadSlot(2);

      expect(kernelB.getState().mode).toBe('GAMEPLAY');
      expectChoiceText(kernelB);
      expectInspectTitle(kernelB);
    });
  });
});
