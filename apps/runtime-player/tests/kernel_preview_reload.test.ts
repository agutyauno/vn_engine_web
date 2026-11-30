// ============================================================================
// TASK-preview-reload-and-save-backlog, Pha 2: Play/F5 chơi lại từ đầu (TC-09, TC-10; AC-06, AC-07).
// Kernel thật + StorageAdapter thật trên localStorage của jsdom (để dựng quick save / save lệch).
// Cờ `restart` chưa có trên LoadProgramOptions: truyền qua kiểu mở rộng cục bộ `RestartOptions`,
// để test typecheck được cả trước khi contract có trường này.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction, PlayInstruction, SourceLocation } from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters, LoadProgramOptions } from '../src/core/contracts';

type RestartOptions = LoadProgramOptions & { restart?: boolean };

const PROJECT_ID = 'kernel-preview-reload';
const FILE_ID = 'main.vns';
const loc = (line: number): SourceLocation => ({ fileId: FILE_ID, line });

/**
 * Preamble `gold = 10`; scene `s1`: L1, rồi nền `bg_x` + nhạc `bgm_a`, rồi L2..L4.
 * Scene `alt` (dùng làm entryScene): "ALT first".
 * Nền và nhạc nằm sau L1, nên chơi lại tới L1 thì sân khấu phải trống và không có nhạc.
 * `variant` đổi chữ L4 để lệch script hash (dựng hộp desync).
 */
function buildProgram(variant = ''): Instruction[] {
  return [
    {
      type: 'ASSIGN',
      variable: 'gold',
      value: { type: 'Literal', value: 10 },
      scope: 'global',
      loc: loc(1),
    },
    { type: 'SCENE', name: 's1', loc: loc(2) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'L1', loc: loc(3) },
    { type: 'BACKGROUND', assetId: 'bg_x', loc: loc(4) },
    { type: 'PLAY', channel: 'music', assetId: 'bgm_a', loop: true, loc: loc(5) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'L2', loc: loc(6) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'L3', loc: loc(7) },
    {
      type: 'DIALOGUE',
      character: null,
      speaker: null,
      text: variant ? `L4 ${variant}` : 'L4',
      loc: loc(8),
    },
    { type: 'HALT', loc: loc(9) },
    { type: 'SCENE', name: 'alt', loc: loc(11) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'ALT first', loc: loc(12) },
    { type: 'HALT', loc: loc(13) },
  ];
}

function createAdapters() {
  return {
    renderer: {
      applySideEffect: vi.fn<(instr: Instruction) => Promise<void>>().mockResolvedValue(undefined),
      syncStateCatchUp: vi
        .fn<(catchUp: CatchUpVisualState) => Promise<void>>()
        .mockResolvedValue(undefined),
      captureThumbnail: vi.fn<() => Promise<string>>().mockResolvedValue(''),
    },
    audio: {
      applySideEffect: vi.fn<(instr: Instruction) => void>(),
      syncStateCatchUp: vi.fn<(activeAudio: Map<string, PlayInstruction>) => void>(),
      stopVoice: vi.fn<() => void>(),
      stopAll: vi.fn<() => void>(),
      setVolume: vi.fn<(channel: string, volume: number) => void>(),
      setMute: vi.fn<(muted: boolean) => void>(),
      playVoice: vi.fn<(assetId: string) => void>(),
      playMusic: vi
        .fn<(track: string, options?: { loop?: boolean; fadeInMs?: number }) => Promise<void>>()
        .mockResolvedValue(undefined),
      stopMusic: vi.fn<(fadeOutMs?: number) => Promise<void>>().mockResolvedValue(undefined),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID, isPreview: false }),
  };
}

type TestAdapters = ReturnType<typeof createAdapters>;

function createKernel(
  program: Instruction[],
  adapters: TestAdapters,
  options?: { initialMode?: 'TITLE' | 'STANDBY'; entryScene?: string },
): VNRuntimeKernel {
  return new VNRuntimeKernel(program, adapters satisfies KernelAdapters, {
    initialMode: options?.initialMode ?? 'TITLE',
    ...(options?.entryScene !== undefined ? { entryScene: options.entryScene } : {}),
  });
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** New Game rồi tiến tới câu thứ `line` (1-based) của scene `s1`. */
async function playTo(kernel: VNRuntimeKernel, line: number): Promise<void> {
  await kernel.startNewGame();
  for (let i = 1; i < line; i++) {
    await advanceLine(kernel);
  }
  expect(kernel.getState().dialogue.rawText).toBe(`L${line}`);
}

function backlogTexts(kernel: VNRuntimeKernel): string[] {
  return kernel.getState().backlog.map(e => e.text);
}

function resetAdapterMocks(adapters: TestAdapters): void {
  adapters.renderer.syncStateCatchUp.mockClear();
  adapters.renderer.applySideEffect.mockClear();
  adapters.audio.stopAll.mockClear();
  adapters.audio.stopVoice.mockClear();
  adapters.audio.syncStateCatchUp.mockClear();
}

/**
 * Kernel GAMEPLAY ở câu 3: đã qua nền `bg_x` và nhạc `bgm_a`, `gold` đổi thành 50,
 * Auto bật, hộp Backlog đang mở.
 */
async function setupMidGame(
  adapters: TestAdapters,
  options?: { entryScene?: string },
): Promise<VNRuntimeKernel> {
  const kernel = createKernel(buildProgram(), adapters);
  await playTo(kernel, 3);
  kernel.setVariable('gold', 50);
  kernel.toggleAuto();
  kernel.openModal('backlog');
  if (options?.entryScene !== undefined) {
    kernel.setEntryScene(options.entryScene);
  }

  const before = kernel.getState();
  expect(before.mode).toBe('GAMEPLAY');
  expect(kernel.getVariables().gold).toBe(50);
  expect(before.playbackMode).toBe('AUTO');
  expect(before.activeModal).toBe('backlog');
  expect(before.audio.currentTracks.music).toBe('bgm_a');
  expect(backlogTexts(kernel)).toEqual(['L1', 'L2', 'L3']);
  expect(
    adapters.renderer.applySideEffect.mock.calls.some(
      ([instr]) => instr.type === 'BACKGROUND' && instr.assetId === 'bg_x',
    ) ||
      adapters.renderer.syncStateCatchUp.mock.calls.some(
        ([catchUp]) => catchUp.background?.assetId === 'bg_x',
      ),
  ).toBe(true);

  resetAdapterMocks(adapters);
  return kernel;
}

/** Kernel B (L4 đổi chữ) đang ở câu 3 và đang mở hộp desync khi tải slot 1 do kernel A lưu ở câu 2. */
async function setupDesyncOpen(adapters: TestAdapters): Promise<VNRuntimeKernel> {
  const saver = createKernel(buildProgram(), createAdapters());
  await playTo(saver, 2);
  await saver.saveSlot(1);

  const kernel = createKernel(buildProgram('edited'), adapters);
  await playTo(kernel, 3);
  await kernel.loadSlot(1);
  const state = kernel.getState();
  expect(state.activeModal).toBe('desync');
  expect(state.desyncData).toBeDefined();
  resetAdapterMocks(adapters);
  return kernel;
}

describe('VNRuntimeKernel: Play/F5 restarts the preview (TASK-preview-reload-and-save-backlog, Pha 2)', () => {
  let adapters: TestAdapters;

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    adapters = createAdapters();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('TC-09: restart while playing starts a new game (AC-06)', () => {
    it('TC-09: GAMEPLAY at line 3 + restart/startGameplay -> first line, default variables, empty backlog, clean stage, audio stopped, NORMAL, no modal', async () => {
      const kernel = await setupMidGame(adapters);

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.isVisible).toBe(true);
      expect(state.dialogue.rawText).toBe('L1');
      expect(kernel.getVariables().gold).toBe(10);
      // Backlog của lượt cũ bị xoá; chỉ còn câu đầu vừa hiện của lượt mới.
      expect(backlogTexts(kernel)).toEqual(['L1']);
      expect(state.playbackMode).toBe('NORMAL');
      expect(state.activeModal).toBe('none');
      expect(state.activeInspectModal).toBeNull();
      expect(state.pendingConfirm).toBeNull();
      expect(state.audio.currentTracks).toEqual({});

      expect(adapters.audio.stopAll).toHaveBeenCalled();
      expect(adapters.audio.stopVoice).toHaveBeenCalled();

      // Renderer nhận catch-up rỗng trước khi chạy: không còn nền của lượt trước.
      const catchUps = adapters.renderer.syncStateCatchUp.mock.calls;
      expect(catchUps.length).toBeGreaterThan(0);
      expect(catchUps[0]?.[0].background?.assetId).not.toBe('bg_x');
      expect(catchUps.some(([catchUp]) => catchUp.background?.assetId === 'bg_x')).toBe(false);
      expect(
        adapters.renderer.applySideEffect.mock.calls.some(
          ([instr]) => instr.type === 'BACKGROUND' && instr.assetId === 'bg_x',
        ),
      ).toBe(false);
    });

    it('TC-09: advance() after restart continues with the second line of the new game', async () => {
      const kernel = await setupMidGame(adapters);

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);
      await advanceLine(kernel);

      expect(kernel.getState().dialogue.rawText).toBe('L2');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
    });

    it('TC-09: restart clears a pending quick-load confirmation', async () => {
      const kernel = createKernel(buildProgram(), adapters);
      await playTo(kernel, 2);
      await kernel.quickSave();
      await advanceLine(kernel);
      await kernel.quickLoad();
      expect(kernel.getState().pendingConfirm).toBe('quick_load_overwrite');

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.pendingConfirm).toBeNull();
      expect(state.dialogue.rawText).toBe('L1');
    });

    it('TC-09: restart while the desync modal is open clears the desync data, and a later Cancel does not bring back the old run', async () => {
      const kernel = await setupDesyncOpen(adapters);

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram('edited'), opts);

      const state = kernel.getState();
      expect(state.activeModal).toBe('none');
      expect(state.desyncData ?? null).toBeNull();
      expect(state.dialogue.rawText).toBe('L1');
      expect(backlogTexts(kernel)).toEqual(['L1']);

      // pendingRestoreSnapshot / pendingDesyncSlot đã bị xoá: Cancel không khôi phục lượt cũ (câu 3).
      kernel.resolveDesync('cancel');
      expect(kernel.getState().dialogue.rawText).toBe('L1');
      expect(kernel.getVariables().gold).toBe(10);
    });

    it('TC-09: with an entryScene, restart starts at the first line of the entry scene', async () => {
      const kernel = await setupMidGame(adapters, { entryScene: 'alt' });

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.rawText).toBe('ALT first');
      expect(kernel.getVariables().gold).toBe(10);
      expect(backlogTexts(kernel)).toEqual(['ALT first']);
      expect(state.playbackMode).toBe('NORMAL');
      expect(state.activeModal).toBe('none');
    });

    it('TC-09: from TITLE (after playing a run), restart/startGameplay enters GAMEPLAY at the first line with an empty backlog', async () => {
      const kernel = createKernel(buildProgram(), adapters);
      await playTo(kernel, 3);
      kernel.setVariable('gold', 50);
      kernel.returnToTitle();
      expect(kernel.getState().mode).toBe('TITLE');
      resetAdapterMocks(adapters);

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.rawText).toBe('L1');
      expect(kernel.getVariables().gold).toBe(10);
      expect(backlogTexts(kernel)).toEqual(['L1']);
      expect(state.activeModal).toBe('none');
    });
  });

  describe('TC-10: restart with startAtTitle (AC-06, AC-07)', () => {
    it('TC-10: GAMEPLAY + restart/startAtTitle -> TITLE, modal closed, NORMAL, audio stopped', async () => {
      const kernel = await setupMidGame(adapters);

      const opts: RestartOptions = { restart: true, startAtTitle: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('TITLE');
      expect(state.activeModal).toBe('none');
      expect(state.activeInspectModal).toBeNull();
      expect(state.pendingConfirm).toBeNull();
      expect(state.playbackMode).toBe('NORMAL');
      expect(state.audio.currentTracks).toEqual({});
      expect(adapters.audio.stopAll).toHaveBeenCalled();
    });

    it('TC-10: GAMEPLAY with the desync modal open + restart/startAtTitle -> TITLE with the desync data cleared', async () => {
      const kernel = await setupDesyncOpen(adapters);

      const opts: RestartOptions = { restart: true, startAtTitle: true };
      await kernel.loadProgram(buildProgram('edited'), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('TITLE');
      expect(state.activeModal).toBe('none');
      expect(state.desyncData ?? null).toBeNull();

      // Cancel sau đó không kéo lại lượt chơi cũ ra khỏi title.
      kernel.resolveDesync('cancel');
      expect(kernel.getState().mode).toBe('TITLE');
    });

    it('TC-10: STANDBY + restart/startAtTitle -> TITLE (unchanged behaviour)', async () => {
      const kernel = createKernel([], adapters, { initialMode: 'STANDBY' });

      const opts: RestartOptions = { restart: true, startAtTitle: true };
      await kernel.loadProgram(buildProgram(), opts);

      expect(kernel.getState().mode).toBe('TITLE');
    });

    it('TC-10: STANDBY + restart without startAtTitle -> GAMEPLAY at the first line (unchanged behaviour)', async () => {
      const kernel = createKernel([], adapters, { initialMode: 'STANDBY' });

      const opts: RestartOptions = { restart: true, startGameplay: true };
      await kernel.loadProgram(buildProgram(), opts);

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.rawText).toBe('L1');
      expect(kernel.getVariables().gold).toBe(10);
    });
  });
});
