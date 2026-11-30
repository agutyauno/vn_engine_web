// ============================================================================
// TASK-preview-reload-and-save-backlog, Pha 2: Play/F5 chơi lại từ đầu (TC-09, TC-10; AC-06, AC-07).
// Kernel thật + StorageAdapter thật trên localStorage của jsdom (để dựng quick save / save lệch).
// Pha 3 (cuối file): hot reload giữ vị trí, TC-11..TC-15, TC-11b.
// Cờ `restart` chưa có trên LoadProgramOptions: truyền qua kiểu mở rộng cục bộ `RestartOptions`,
// để test typecheck được cả trước khi contract có trường này.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import type {
  EngineDiagnostic,
  ExpressionAST,
  Instruction,
  PlayInstruction,
  SourceLocation,
} from '@vn-engine/shared-types';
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

// ============================================================================
// Pha 3: hot reload khi đang chơi giữ vị trí (TC-11, TC-11b, TC-12..TC-15; AC-08..AC-12).
// `loadProgram(program)` không có `line`/`scene`/`restart` khi kernel đang GAMEPLAY.
// ============================================================================

function dlg(text: string, line: number, speaker: string | null = null): Instruction {
  return { type: 'DIALOGUE', character: speaker, speaker, text, loc: loc(line) };
}

function assignGlobal(variable: string, value: number, line: number): Instruction {
  return {
    type: 'ASSIGN',
    variable,
    value: { type: 'Literal', value },
    scope: 'global',
    loc: loc(line),
  };
}

/**
 * Preamble `gold = 10` (+ `extraPreamble`); scene `s1`: nền `bg_hall`, sprite `alice`, nhạc `bgm_hall`,
 * rồi "A", "B" (Alice nói), "C", "D". Đổi chữ không đổi số lệnh trong scene, nên vị trí neo theo
 * scene + số lệnh vẫn trỏ đúng câu.
 */
function buildStageProgram(options?: {
  b?: string;
  bSpeaker?: string;
  c?: string;
  extraPreamble?: Instruction[];
  goldInit?: number;
  afterB?: Instruction[];
}): Instruction[] {
  return [
    assignGlobal('gold', options?.goldInit ?? 10, 1),
    ...(options?.extraPreamble ?? []),
    { type: 'SCENE', name: 's1', loc: loc(3) },
    { type: 'BACKGROUND', assetId: 'bg_hall', loc: loc(4) },
    { type: 'SHOW', targetId: 'alice', loc: loc(5) },
    { type: 'PLAY', channel: 'music', assetId: 'bgm_hall', loop: true, loc: loc(6) },
    dlg('A', 7),
    dlg(options?.b ?? 'B', 8, options?.bSpeaker ?? 'Alice'),
    ...(options?.afterB ?? []),
    dlg(options?.c ?? 'C', 9),
    dlg('D', 10),
    { type: 'HALT', loc: loc(11) },
  ];
}

/** Scene `s1`: "Before choice", rồi lựa chọn sang `left`/`right`. */
function buildChoiceProgram(options?: {
  suffix?: string;
  leftCondition?: ExpressionAST;
}): Instruction[] {
  const suffix = options?.suffix ?? '';
  return [
    assignGlobal('gold', 10, 1),
    { type: 'SCENE', name: 's1', loc: loc(2) },
    dlg('Before choice', 3),
    {
      type: 'CHOICE',
      choices: [
        {
          text: `Go left${suffix}`,
          targetScene: 'left',
          ...(options?.leftCondition ? { condition: options.leftCondition } : {}),
        },
        { text: `Go right${suffix}`, targetScene: 'right' },
      ],
      loc: loc(4),
    },
    { type: 'SCENE', name: 'left', loc: loc(6) },
    dlg('Left side', 7),
    { type: 'HALT', loc: loc(8) },
    { type: 'SCENE', name: 'right', loc: loc(10) },
    dlg('Right side', 11),
    { type: 'HALT', loc: loc(12) },
  ];
}

/** Scene `s1`: "Before input", ô nhập `name`, rồi "Hi {name}". */
function buildInputProgram(prompt = 'Your name?'): Instruction[] {
  return [
    { type: 'SCENE', name: 's1', loc: loc(1) },
    dlg('Before input', 2),
    { type: 'INPUT', variable: 'name', prompt, scope: 'global', loc: loc(3) },
    dlg('Hi {name}', 4),
    { type: 'HALT', loc: loc(5) },
  ];
}

/**
 * Scene `s1`: "Clue intro", khối inspect `clue` chứa "Inside", rồi "After".
 * `withInspect: false` thay INSPECT_BEGIN/END bằng hai lệnh nền (giữ số lệnh trong scene).
 */
function buildInspectProgram(options?: { inside?: string; withInspect?: boolean }): Instruction[] {
  const withInspect = options?.withInspect ?? true;
  return [
    { type: 'SCENE', name: 's1', loc: loc(1) },
    dlg('Clue intro', 2),
    withInspect
      ? { type: 'INSPECT_BEGIN', assetId: 'clue', title: 'Clue', loc: loc(3) }
      : { type: 'BACKGROUND', assetId: 'bg_plain', loc: loc(3) },
    dlg(options?.inside ?? 'Inside', 4),
    withInspect
      ? { type: 'INSPECT_END', loc: loc(5) }
      : { type: 'BACKGROUND', assetId: 'bg_plain', loc: loc(5) },
    dlg('After', 6),
    { type: 'HALT', loc: loc(7) },
  ];
}

/** Scene `s1`: "S1 first", GOTO `s2`; scene `s2`: "S2 first", "S2 second". */
function buildTwoSceneProgram(): Instruction[] {
  return [
    assignGlobal('gold', 10, 1),
    { type: 'SCENE', name: 's1', loc: loc(2) },
    dlg('S1 first', 3),
    { type: 'GOTO', targetScene: 's2', loc: loc(4) },
    { type: 'SCENE', name: 's2', loc: loc(6) },
    dlg('S2 first', 7),
    dlg('S2 second', 8),
    { type: 'HALT', loc: loc(9) },
  ];
}

/** Như trên nhưng scene `s2` đã bị xoá và chữ câu đầu đổi. */
function buildTwoSceneProgramWithoutS2(): Instruction[] {
  return [
    assignGlobal('gold', 10, 1),
    { type: 'SCENE', name: 's1', loc: loc(2) },
    dlg('S1 first (new)', 3),
    dlg('S1 second (new)', 4),
    { type: 'HALT', loc: loc(5) },
  ];
}

/** `buildProgram(variant)` với chữ câu L3 đổi thành `l3` (cùng số lệnh). */
function buildProgramWithL3(l3: string, variant: string): Instruction[] {
  return buildProgram(variant).map(instr =>
    instr.type === 'DIALOGUE' && instr.text === 'L3' ? { ...instr, text: l3 } : instr,
  );
}

/** New Game rồi tiến tới khi `dialogue.rawText === text`. */
async function playUntil(kernel: VNRuntimeKernel, text: string, maxSteps = 10): Promise<void> {
  await kernel.startNewGame();
  for (let i = 0; i < maxSteps && kernel.getState().dialogue.rawText !== text; i++) {
    await advanceLine(kernel);
  }
  expect(kernel.getState().dialogue.rawText).toBe(text);
}

function lastRendererCatchUp(adapters: TestAdapters): CatchUpVisualState | undefined {
  const calls = adapters.renderer.syncStateCatchUp.mock.calls;
  return calls[calls.length - 1]?.[0];
}

function lastAudioCatchUp(adapters: TestAdapters): Map<string, PlayInstruction> | undefined {
  const calls = adapters.audio.syncStateCatchUp.mock.calls;
  return calls[calls.length - 1]?.[0];
}

function choiceTexts(kernel: VNRuntimeKernel): string[] | null {
  return kernel.getState().activeChoices?.map(c => c.text) ?? null;
}

function createKernelWithErrorSpy(
  program: Instruction[],
  adapters: TestAdapters,
  onRuntimeError: (diagnostic: EngineDiagnostic) => void,
): VNRuntimeKernel {
  return new VNRuntimeKernel(program, adapters satisfies KernelAdapters, {
    initialMode: 'TITLE',
    onRuntimeError,
  });
}

describe('VNRuntimeKernel: hot reload while playing keeps the position (TASK-preview-reload-and-save-backlog, Pha 3)', () => {
  let adapters: TestAdapters;
  let warnSpy: MockInstance<typeof console.warn>;

  beforeEach(() => {
    localStorage.clear();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    adapters = createAdapters();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('TC-11: hot reload at line "B" keeps the run and shows the edited text (AC-08, AC-09)', () => {
    async function setupAtB(): Promise<VNRuntimeKernel> {
      const kernel = createKernel(buildStageProgram(), adapters);
      await playUntil(kernel, 'B');
      kernel.setVariable('gold', 99);
      expect(kernel.getState().audio.currentTracks.music).toBe('bgm_hall');
      resetAdapterMocks(adapters);
      return kernel;
    }

    const editedProgram = (): Instruction[] =>
      buildStageProgram({ b: 'B edited', bSpeaker: 'Alicia', c: 'C edited' });

    it('TC-11: stays in GAMEPLAY with no desync modal, catch-up restores bg_hall/alice/music, the dialogue shows the new text, variables are kept', async () => {
      const kernel = await setupAtB();

      await kernel.loadProgram(editedProgram());

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).toBe('none');
      expect(state.desyncData ?? null).toBeNull();
      expect(state.runtimeError ?? null).toBeNull();

      const catchUp = lastRendererCatchUp(adapters);
      expect(catchUp?.background?.assetId).toBe('bg_hall');
      expect(catchUp?.sprites.has('alice')).toBe(true);
      expect(lastAudioCatchUp(adapters)?.get('music')?.assetId).toBe('bgm_hall');

      expect(state.dialogue.isVisible).toBe(true);
      expect(state.dialogue.rawText).toBe('B edited');
      expect(state.dialogue.speakerName).toBe('Alicia');
      expect(kernel.getVariables().gold).toBe(99);
    });

    it('TC-11: the kernel does not run on to the next line by itself after the reload', async () => {
      const kernel = await setupAtB();

      await kernel.loadProgram(editedProgram());
      await Promise.resolve();

      const state = kernel.getState();
      expect(state.dialogue.rawText).toBe('B edited');
      // Không có câu mới nào được đẩy vào backlog do reload.
      expect(backlogTexts(kernel)).toEqual(['A', 'B']);
    });

    it('TC-11: a save made right after the reload has the previewText/speakerName of the new line', async () => {
      const kernel = await setupAtB();

      await kernel.loadProgram(editedProgram());
      await kernel.saveSlot(1);

      const slot = kernel.getState().saveSlots[0];
      expect(slot?.previewText).toBe('B edited');
      expect(slot?.speakerName).toBe('Alicia');
    });

    it('TC-11: advance() after the reload runs the line after "B" in the new script', async () => {
      const kernel = await setupAtB();

      await kernel.loadProgram(editedProgram());
      await advanceLine(kernel);

      expect(kernel.getState().dialogue.rawText).toBe('C edited');
      expect(kernel.getVariables().gold).toBe(99);
    });
  });

  describe('TC-11b: hot reload with the desync modal or an inspect block open (AC-08)', () => {
    it('TC-11b: desync modal open -> modal closed, state is the run before the load, desync data cleared', async () => {
      // Kernel ở L3 của buildProgram('edited'), đang mở hộp desync khi tải slot lưu ở L2.
      const kernel = await setupDesyncOpen(adapters);

      await kernel.loadProgram(buildProgramWithL3('L3 v2', 'edited again'));

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).toBe('none');
      expect(state.desyncData ?? null).toBeNull();
      // Lượt chơi trước khi tải (L3, chữ mới), không phải trạng thái của save (L2).
      expect(state.dialogue.rawText).toBe('L3 v2');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2', 'L3']);
    });

    it('TC-11b: a later resolveDesync("cancel") does not overwrite the hot-reloaded state', async () => {
      const kernel = await setupDesyncOpen(adapters);

      await kernel.loadProgram(buildProgramWithL3('L3 v2', 'edited again'));
      expect(kernel.getState().dialogue.rawText).toBe('L3 v2');
      kernel.resolveDesync('cancel');

      // Cancel không khôi phục ảnh chụp trước khi tải (câu "L3" của kịch bản cũ) đè lên.
      const state = kernel.getState();
      expect(state.activeModal).toBe('none');
      expect(state.dialogue.rawText).toBe('L3 v2');

      // Kịch bản đang chạy là kịch bản mới: câu kế là L4 đã sửa.
      await advanceLine(kernel);
      expect(kernel.getState().dialogue.rawText).toBe('L4 edited again');
    });

    it('TC-11b: inside an inspect block, a reload that keeps the block keeps activeModal "inspect" in sync with activeInspectModal', async () => {
      const kernel = createKernel(buildInspectProgram(), adapters);
      await playUntil(kernel, 'Inside');
      expect(kernel.getState().activeModal).toBe('inspect');

      await kernel.loadProgram(buildInspectProgram({ inside: 'Inside edited' }));

      const state = kernel.getState();
      expect(state.activeInspectModal).not.toBeNull();
      expect(state.activeModal).toBe('inspect');
      expect(state.dialogue.rawText).toBe('Inside edited');
    });

    // Spec 7.3: inspect đang mở được giữ từ trạng thái lượt chơi (như nền/sprite), không tính lại
    // theo kịch bản mới; chỉ kiểm activeModal đồng bộ với activeInspectModal.
    it('TC-11b: inside an inspect block, a reload whose script drops the inspect block keeps activeModal in sync with activeInspectModal', async () => {
      const kernel = createKernel(buildInspectProgram(), adapters);
      await playUntil(kernel, 'Inside');
      expect(kernel.getState().activeModal).toBe('inspect');

      await kernel.loadProgram(
        buildInspectProgram({ inside: 'Inside edited', withInspect: false }),
      );

      const state = kernel.getState();
      expect(state.dialogue.rawText).toBe('Inside edited');
      expect(state.activeModal === 'inspect').toBe(state.activeInspectModal !== null);
    });
  });

  describe('TC-12: hot reload at a choice / an input reopens it from the new script (AC-09)', () => {
    it('TC-12: at a choice, activeChoices show the edited choice texts and choosing still works', async () => {
      const kernel = createKernel(buildChoiceProgram(), adapters);
      await playUntil(kernel, 'Before choice');
      await advanceLine(kernel);
      expect(choiceTexts(kernel)).toEqual(['Go left', 'Go right']);

      await kernel.loadProgram(buildChoiceProgram({ suffix: ' (edited)' }));

      expect(kernel.getState().mode).toBe('GAMEPLAY');
      expect(choiceTexts(kernel)).toEqual(['Go left (edited)', 'Go right (edited)']);

      await kernel.selectChoice(1);
      expect(kernel.getState().dialogue.rawText).toBe('Right side');
    });

    it('TC-12: at an input, activeInput is reopened with the edited prompt and submitting continues the new script', async () => {
      const kernel = createKernel(buildInputProgram(), adapters);
      await playUntil(kernel, 'Before input');
      await advanceLine(kernel);
      expect(kernel.getState().activeInput?.prompt).toBe('Your name?');

      await kernel.loadProgram(buildInputProgram('What is your name?'));

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeInput).not.toBeNull();
      expect(state.activeInput?.prompt).toBe('What is your name?');

      await kernel.submitInput('Bob');
      expect(kernel.getState().dialogue.rawText).toBe('Hi Bob');
    });
  });

  describe('TC-13: new preamble variables are added, existing ones kept (AC-10)', () => {
    it('TC-13: newVar = 7 added to the preamble -> getVariables().newVar === 7, gold keeps its played value, advance() reaches "{newVar}" without error', async () => {
      const kernel = createKernel(buildStageProgram(), adapters);
      await playUntil(kernel, 'B');
      kernel.setVariable('gold', 99);

      await kernel.loadProgram(
        buildStageProgram({
          goldInit: 20,
          extraPreamble: [assignGlobal('newVar', 7, 2)],
          afterB: [dlg('Value {newVar}', 8)],
        }),
      );

      expect(kernel.getVariables().newVar).toBe(7);
      expect(kernel.getVariables().gold).toBe(99);
      expect(kernel.getState().dialogue.rawText).toBe('B');

      await advanceLine(kernel);
      const state = kernel.getState();
      expect(state.runtimeError ?? null).toBeNull();
      expect(state.activeModal).toBe('none');
      expect(state.dialogue.rawText).toBe('Value 7');
    });
  });

  describe('TC-14: the current scene was deleted / a hot-reload step fails (AC-11)', () => {
    it('TC-14: scene deleted -> new game at the first line with default variables, exactly one console.warn, no runtime error', async () => {
      const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
      const kernel = createKernelWithErrorSpy(buildTwoSceneProgram(), adapters, onRuntimeError);
      await playUntil(kernel, 'S2 second');
      kernel.setVariable('gold', 99);
      warnSpy.mockClear();

      await kernel.loadProgram(buildTwoSceneProgramWithoutS2());

      const state = kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.rawText).toBe('S1 first (new)');
      expect(kernel.getVariables().gold).toBe(10);
      expect(backlogTexts(kernel)).toEqual(['S1 first (new)']);
      expect(state.activeModal).toBe('none');
      expect(state.runtimeError ?? null).toBeNull();
      expect(onRuntimeError).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('TC-14: at a choice whose condition uses a variable missing in the new script -> runtime_error and onRuntimeError called', async () => {
      const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
      const kernel = createKernelWithErrorSpy(buildChoiceProgram(), adapters, onRuntimeError);
      await playUntil(kernel, 'Before choice');
      await advanceLine(kernel);
      expect(kernel.getState().activeChoices).not.toBeNull();

      await kernel.loadProgram(
        buildChoiceProgram({ leftCondition: { type: 'Identifier', name: 'missingVar' } }),
      );

      expect(kernel.getState().activeModal).toBe('runtime_error');
      expect(onRuntimeError).toHaveBeenCalledTimes(1);
    });
  });

  describe('TC-15: timers, Auto and rollback history on hot reload (AC-12)', () => {
    it('TC-15: Auto on at a completed normal line -> old timer cancelled, Auto stays on, the next line runs after autoDelayMs (not before)', async () => {
      vi.useFakeTimers();
      const kernel = createKernel(buildStageProgram(), adapters);
      await playUntil(kernel, 'B');
      kernel.completeDialogue();
      kernel.toggleAuto();
      const delay = kernel.getState().settings.autoDelayMs;
      expect(delay).toBeGreaterThan(1);

      // Nửa chừng hẹn giờ cũ thì hot reload.
      await vi.advanceTimersByTimeAsync(Math.floor(delay / 2));
      expect(kernel.getState().dialogue.rawText).toBe('B');
      await kernel.loadProgram(buildStageProgram({ b: 'B edited', c: 'C edited' }));

      expect(kernel.getState().playbackMode).toBe('AUTO');
      expect(kernel.getState().dialogue.rawText).toBe('B edited');

      // Qua mốc của hẹn giờ cũ nhưng chưa đủ autoDelayMs tính từ lúc reload: chưa chạy.
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(kernel.getState().dialogue.rawText).toBe('B edited');

      await vi.advanceTimersByTimeAsync(1);
      expect(kernel.getState().dialogue.rawText).toBe('C edited');
      expect(kernel.getState().playbackMode).toBe('AUTO');
    });

    it('TC-15: Auto on while standing at a choice -> no auto timer after the reload, the menu stays open', async () => {
      vi.useFakeTimers();
      const kernel = createKernel(buildChoiceProgram(), adapters);
      await playUntil(kernel, 'Before choice');
      await advanceLine(kernel);
      kernel.toggleAuto();
      const delay = kernel.getState().settings.autoDelayMs;

      await kernel.loadProgram(buildChoiceProgram({ suffix: ' (edited)' }));
      expect(choiceTexts(kernel)).toEqual(['Go left (edited)', 'Go right (edited)']);

      await vi.advanceTimersByTimeAsync(delay * 3);
      expect(choiceTexts(kernel)).toEqual(['Go left (edited)', 'Go right (edited)']);
      expect(kernel.getState().dialogue.rawText).toBe('Before choice');
    });

    it('TC-15: rollback() right after the hot reload returns false', async () => {
      const kernel = createKernel(buildStageProgram(), adapters);
      await playUntil(kernel, 'C');

      await kernel.loadProgram(buildStageProgram({ c: 'C edited' }));

      expect(kernel.rollback()).toBe(false);
      expect(kernel.getState().dialogue.rawText).toBe('C edited');
    });
  });
});

// ============================================================================
// Pha 3, sửa theo goldfish-diff (spec 7.3): F1 snapshot desync sót lại, F3 dòng lỗi của `define` mới.
// ============================================================================
describe('VNRuntimeKernel: hot reload fixes from the Pha 3 diff review (spec 7.3)', () => {
  let adapters: TestAdapters;

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    adapters = createAdapters();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('TC-11b: a snapshot left over from a failed save load (no desync modal) is not restored by a later hot reload', async () => {
    const kernel = createKernel(buildStageProgram(), adapters);
    await playUntil(kernel, 'A');
    await adapters.storage.saveSlot({
      slotIndex: 2,
      timestamp: Date.now(),
      thumbnailDataUrl: '',
      currentScene: 's1',
      previewText: 'broken',
      dialogueCounter: 0,
      serializedState: 'not json',
    });
    await expect(kernel.loadSlot(2)).rejects.toThrow();
    expect(kernel.getState().activeModal).not.toBe('desync');

    await advanceLine(kernel);
    expect(kernel.getState().dialogue.rawText).toBe('B');

    await kernel.loadProgram(buildStageProgram({ b: 'B edited' }));

    expect(kernel.getState().dialogue.rawText).toBe('B edited');
  });

  it('TC-14: an error in a newly added preamble define reports the line of that define', async () => {
    const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
    const kernel = createKernelWithErrorSpy(buildStageProgram(), adapters, onRuntimeError);
    await playUntil(kernel, 'B');

    await kernel.loadProgram(
      buildStageProgram({
        extraPreamble: [
          {
            type: 'ASSIGN',
            variable: 'broken',
            value: { type: 'Identifier', name: 'missingVar' },
            scope: 'global',
            loc: loc(2),
          },
        ],
      }),
    );

    expect(kernel.getState().activeModal).toBe('runtime_error');
    expect(onRuntimeError).toHaveBeenCalledTimes(1);
    expect(onRuntimeError.mock.calls[0]?.[0]).toMatchObject({ fileId: FILE_ID, line: 2 });
  });
});
