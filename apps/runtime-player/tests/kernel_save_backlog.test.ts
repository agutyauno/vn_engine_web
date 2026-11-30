// ============================================================================
// TASK-preview-reload-and-save-backlog, Pha 1: backlog trong save (TC-01..TC-05, AC-01..AC-04).
// Kernel thật + StorageAdapter thật trên localStorage của jsdom (gắn trong tests/setup.ts).
// Trường `backlog` trên SaveSlotData được đọc qua kiểu mở rộng cục bộ `SlotWithBacklog`,
// để test typecheck được cả trước khi contract có trường này.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { BacklogEntry, KernelAdapters, SaveSlotData } from '../src/core/contracts';

type SlotWithBacklog = SaveSlotData & { backlog?: BacklogEntry[] };

const PROJECT_ID = 'kernel-save-backlog';
const SLOTS_KEY = `vn_engine_player_${PROJECT_ID}_save_slots`;
const QUICK_KEY = `vn_engine_player_${PROJECT_ID}_quicksave`;

/** Scene `intro` với `count` câu thoại "L1".."Ln". `variant` đổi chữ câu cuối để lệch script hash. */
function buildProgram(count: number, variant = ''): Instruction[] {
  const program: Instruction[] = [{ type: 'SCENE', name: 'intro' }];
  for (let i = 1; i <= count; i++) {
    const text = i === count && variant ? `L${i} ${variant}` : `L${i}`;
    program.push({ type: 'DIALOGUE', character: null, speaker: null, text });
  }
  return program;
}

function createAdapters(): KernelAdapters {
  return {
    renderer: {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      captureThumbnail: vi.fn().mockResolvedValue('data:image/jpeg;base64,kernelthumb'),
    },
    audio: {
      applySideEffect: vi.fn(),
      syncStateCatchUp: vi.fn(),
      stopVoice: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
      stopAll: vi.fn(),
      stopMusic: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID, isPreview: false }),
  };
}

function createKernel(program: Instruction[]): VNRuntimeKernel {
  return new VNRuntimeKernel(program, createAdapters(), { initialMode: 'TITLE' });
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** New Game rồi tiến tới câu thứ `line` (1-based). */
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

function slotBacklog(slot: SaveSlotData | null | undefined): BacklogEntry[] | undefined {
  const withBacklog: SlotWithBacklog | null | undefined = slot;
  return withBacklog?.backlog;
}

function storedSlots(): SlotWithBacklog[] {
  const raw = localStorage.getItem(SLOTS_KEY);
  expect(raw).not.toBeNull();
  const parsed: unknown = JSON.parse(raw ?? 'null');
  expect(Array.isArray(parsed)).toBe(true);
  return parsed as SlotWithBacklog[];
}

function storedQuick(): SlotWithBacklog {
  const raw = localStorage.getItem(QUICK_KEY);
  expect(raw).not.toBeNull();
  return JSON.parse(raw ?? 'null') as SlotWithBacklog;
}

/** setItem ném QuotaExceededError ở lần gọi đầu, sau đó ghi thật (như storage_adapter.test.ts). */
function failFirstSetItemWithQuota(): void {
  const originalSetItem = Storage.prototype.setItem;
  let calls = 0;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    calls += 1;
    if (calls === 1) {
      throw new DOMException('quota', 'QuotaExceededError');
    }
    originalSetItem.call(this, key, value);
  });
}

describe('VNRuntimeKernel: backlog in save slots (TASK-preview-reload-and-save-backlog, Pha 1)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('TC-01: saving writes the backlog (AC-01)', () => {
    it('TC-01: saveSlot(1) after 3 lines stores 3 backlog entries in order with all fields', async () => {
      const kernel = createKernel(buildProgram(5));
      await playTo(kernel, 3);
      const liveBacklog = kernel.getState().backlog;
      expect(liveBacklog.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);

      await kernel.saveSlot(1);

      const saved = slotBacklog(kernel.getState().saveSlots[0]);
      expect(saved).toBeDefined();
      expect(saved?.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);
      expect(saved).toEqual(liveBacklog);
      expect(saved).not.toBe(liveBacklog);

      // Đã ghi xuống localStorage, đọc lại được bằng adapter mới.
      expect(storedSlots()[0]?.backlog?.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);
      const fresh = new StorageAdapter({ projectId: PROJECT_ID, isPreview: false });
      expect(slotBacklog(fresh.getSlots()[0])).toEqual(liveBacklog);
    });

    it('TC-01: quickSave() stores the backlog too', async () => {
      const kernel = createKernel(buildProgram(5));
      await playTo(kernel, 3);

      await kernel.quickSave();

      expect(slotBacklog(kernel.getState().quickSaveSlot)).toEqual(kernel.getState().backlog);
      expect(storedQuick().backlog?.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);
    });

    it('TC-01: after 105 lines the slot keeps only the last 100 entries', async () => {
      const kernel = createKernel(buildProgram(110));
      await playTo(kernel, 105);
      expect(kernel.getState().backlog).toHaveLength(105);

      await kernel.saveSlot(1);

      const saved = slotBacklog(kernel.getState().saveSlots[0]);
      expect(saved).toHaveLength(100);
      expect(saved?.[0]?.text).toBe('L6');
      expect(saved?.[99]?.text).toBe('L105');
      expect(saved).toEqual(kernel.getState().backlog.slice(-100));
    });
  });

  describe('TC-02: loading restores the saved backlog (AC-02)', () => {
    it('TC-02: loadSlot restores the saved backlog', async () => {
      const kernel = createKernel(buildProgram(8));
      await playTo(kernel, 2);
      await kernel.saveSlot(1);
      for (let i = 2; i < 6; i++) await advanceLine(kernel);
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5', 'L6']);

      await kernel.loadSlot(1);

      expect(kernel.getState().dialogue.rawText).toBe('L2');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
      expect(kernel.getState().backlog).toEqual(slotBacklog(kernel.getState().saveSlots[0]));
    });

    it('TC-02: quickSave then quickLoad (after confirmation) restores the saved backlog', async () => {
      const kernel = createKernel(buildProgram(8));
      await playTo(kernel, 2);
      await kernel.quickSave();
      for (let i = 2; i < 6; i++) await advanceLine(kernel);

      await kernel.quickLoad();
      expect(kernel.getState().pendingConfirm).toBe('quick_load_overwrite');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5', 'L6']);

      await kernel.confirmPending();

      expect(kernel.getState().dialogue.rawText).toBe('L2');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
    });

    it('TC-02: continueGame from the title restores the saved backlog', async () => {
      const kernel = createKernel(buildProgram(8));
      await playTo(kernel, 2);
      await kernel.saveSlot(1);
      for (let i = 2; i < 6; i++) await advanceLine(kernel);
      kernel.returnToTitle();
      expect(kernel.getState().mode).toBe('TITLE');

      await kernel.continueGame();

      expect(kernel.getState().mode).toBe('GAMEPLAY');
      expect(kernel.getState().dialogue.rawText).toBe('L2');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
    });

    it('TC-02: continueGame in a fresh kernel restores the persisted backlog', async () => {
      const first = createKernel(buildProgram(8));
      await playTo(first, 2);
      await first.saveSlot(1);

      const second = createKernel(buildProgram(8));
      await second.continueGame();

      expect(second.getState().dialogue.rawText).toBe('L2');
      expect(backlogTexts(second)).toEqual(['L1', 'L2']);
    });
  });

  describe('TC-03: legacy slots and copy semantics (AC-02)', () => {
    it('TC-03: loading a slot without a backlog field empties a non-empty backlog', async () => {
      const program = buildProgram(6);
      const source = createKernel(program);
      await playTo(source, 1);
      await source.saveSlot(1);
      const real = source.getState().saveSlots[0];
      expect(real).toBeTruthy();
      if (!real) return;

      // Slot dựng tay, không có trường backlog (save cũ).
      const legacy: SaveSlotData = {
        slotIndex: 2,
        timestamp: real.timestamp,
        thumbnailDataUrl: '',
        currentScene: real.currentScene,
        previewText: real.previewText,
        dialogueCounter: real.dialogueCounter,
        serializedState: real.serializedState,
        scriptHash: real.scriptHash,
      };
      await new StorageAdapter({ projectId: PROJECT_ID, isPreview: false }).saveSlot(legacy);

      const kernel = createKernel(program);
      expect(slotBacklog(kernel.getState().saveSlots[1])).toBeUndefined();
      await playTo(kernel, 2);
      expect(kernel.getState().backlog.length).toBeGreaterThan(0);

      await kernel.loadSlot(2);

      expect(kernel.getState().dialogue.rawText).toBe('L1');
      expect(kernel.getState().backlog).toEqual([]);
    });

    it('TC-03: loading the same slot twice gives the saved backlog both times (no growth)', async () => {
      const kernel = createKernel(buildProgram(8));
      await playTo(kernel, 2);
      await kernel.saveSlot(1);
      const savedCopy = structuredClone(slotBacklog(kernel.getState().saveSlots[0]));
      expect(savedCopy?.map(e => e.text)).toEqual(['L1', 'L2']);
      for (let i = 2; i < 4; i++) await advanceLine(kernel);

      await kernel.loadSlot(1);
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
      // Backlog đang chơi là bản sao, không phải mảng của slot.
      expect(kernel.getState().backlog).not.toBe(slotBacklog(kernel.getState().saveSlots[0]));

      await advanceLine(kernel);
      await advanceLine(kernel);
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2', 'L3', 'L4']);
      // Chơi tiếp không làm đổi backlog của slot trong bộ nhớ.
      expect(slotBacklog(kernel.getState().saveSlots[0])).toEqual(savedCopy);

      await kernel.loadSlot(1);
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
      expect(kernel.getState().backlog).toEqual(savedCopy);
    });
  });

  describe('TC-04: desynced save (AC-03)', () => {
    /**
     * Kernel A (kịch bản gốc) lưu ở câu 2. Kernel B (câu cuối đổi chữ -> hash lệch) chơi tới câu 4,
     * rồi tải slot 1 -> hộp desync mở.
     */
    async function openDesync(): Promise<{ kernel: VNRuntimeKernel; before: BacklogEntry[] }> {
      const saver = createKernel(buildProgram(8));
      await playTo(saver, 2);
      await saver.saveSlot(1);

      const kernel = createKernel(buildProgram(8, 'edited'));
      await playTo(kernel, 4);
      const before = structuredClone(kernel.getState().backlog);
      expect(before.map(e => e.text)).toEqual(['L1', 'L2', 'L3', 'L4']);

      await kernel.loadSlot(1);
      expect(kernel.getState().activeModal).toBe('desync');
      return { kernel, before };
    }

    it('TC-04: the backlog is unchanged while the desync modal is open', async () => {
      const { kernel, before } = await openDesync();
      expect(kernel.getState().backlog).toEqual(before);
    });

    it("TC-04: resolveDesync('continue') restores the slot backlog", async () => {
      const { kernel } = await openDesync();

      kernel.resolveDesync('continue');

      expect(kernel.getState().activeModal).toBe('none');
      expect(backlogTexts(kernel)).toEqual(['L1', 'L2']);
    });

    it("TC-04: resolveDesync('restart') empties the backlog", async () => {
      const { kernel } = await openDesync();

      kernel.resolveDesync('restart');

      expect(kernel.getState().activeModal).toBe('none');
      expect(kernel.getState().backlog).toEqual([]);
    });

    it("TC-04: resolveDesync('cancel') keeps the backlog from before the load", async () => {
      const { kernel, before } = await openDesync();

      kernel.resolveDesync('cancel');

      expect(kernel.getState().activeModal).toBe('none');
      expect(kernel.getState().backlog).toEqual(before);
    });
  });

  describe('TC-05: quota retry keeps the backlog (AC-04)', () => {
    it('TC-05: saveSlot quota retry drops the thumbnail but keeps the backlog', async () => {
      const kernel = createKernel(buildProgram(5));
      await playTo(kernel, 3);
      failFirstSetItemWithQuota();

      await kernel.saveSlot(1);

      const stored = storedSlots()[0];
      expect(stored?.thumbnailDataUrl).toBe('');
      expect(stored?.backlog?.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);
    });

    it('TC-05: quickSave quota retry drops the thumbnail but keeps the backlog', async () => {
      const kernel = createKernel(buildProgram(5));
      await playTo(kernel, 3);
      failFirstSetItemWithQuota();

      await kernel.quickSave();

      const stored = storedQuick();
      expect(stored.thumbnailDataUrl).toBe('');
      expect(stored.backlog?.map(e => e.text)).toEqual(['L1', 'L2', 'L3']);
    });
  });
});
