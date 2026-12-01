import { describe, it, expect } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters, SaveSlotData } from '../src/core/contracts';

function makeProgram(): Instruction[] {
  return [
    {
      type: 'ASSIGN',
      variable: 'gold',
      value: { type: 'Literal', value: 10 },
      scope: 'global',
    },
    { type: 'SCENE', name: 'start' },
    {
      type: 'DIALOGUE',
      character: null,
      speaker: null,
      text: 'gold is {gold}',
    },
    { type: 'SCENE_END', sceneName: 'start' },
  ];
}

function createMemoryStorage(): NonNullable<KernelAdapters['storage']> {
  const slots: Array<SaveSlotData | null> = [null, null, null, null, null, null];
  const seen = new Set<string>();

  return {
    getSeenDialogues: () => seen,
    saveSeenDialogue: (key: string) => {
      seen.add(key);
    },
    getSlots: () => slots,
    saveSlot: async (data: SaveSlotData) => {
      if (data.slotIndex >= 1 && data.slotIndex <= 6) {
        slots[data.slotIndex - 1] = data;
      }
    },
    loadSlot: async (slotIndex: number) => {
      if (slotIndex >= 1 && slotIndex <= 6) {
        return slots[slotIndex - 1] ?? null;
      }
      return null;
    },
  };
}

describe('VNRuntimeKernel — Title variable overrides', () => {
  it('TO-01: keeps variable override set in TITLE mode, applies after preamble on startNewGame(), and interpolates first line', async () => {
    const program = makeProgram();
    const kernel = new VNRuntimeKernel(program, undefined, { initialMode: 'TITLE' });

    kernel.setVariable('gold', 99);
    await kernel.startNewGame();

    expect(kernel.getVariables().gold).toBe(99);
    expect(kernel.getState().dialogue.rawText).toBe('gold is 99');
  });

  it('TO-02: applies multiple overrides for the same variable in TITLE mode with last-write-wins', async () => {
    const program = makeProgram();
    const kernel = new VNRuntimeKernel(program, undefined, { initialMode: 'TITLE' });

    kernel.setVariable('gold', 99);
    kernel.setVariable('gold', 99);
    kernel.setVariable('gold', 7);
    await kernel.startNewGame();

    expect(kernel.getVariables().gold).toBe(7);
    expect(kernel.getState().dialogue.rawText).toBe('gold is 7');
  });

  it('TO-03: discards pending TITLE overrides when continueGame() loads a save, so a later startNewGame() uses preamble default', async () => {
    const program = makeProgram();
    const storage = createMemoryStorage();

    // Seed slot 1 with gold = 50
    const seedKernel = new VNRuntimeKernel(program, { storage }, { initialMode: 'TITLE' });
    await seedKernel.startNewGame();
    seedKernel.setVariable('gold', 50);
    await seedKernel.saveSlot(1);

    const kernel = new VNRuntimeKernel(program, { storage }, { initialMode: 'TITLE' });
    kernel.setVariable('gold', 99);

    await kernel.continueGame();
    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(kernel.getVariables().gold).toBe(50);

    kernel.returnToTitle();
    await kernel.startNewGame();
    expect(kernel.getVariables().gold).toBe(10);
  });

  it('TO-04: discards pending TITLE overrides on loadProgram() with restart: true and startGameplay: true', async () => {
    const program = makeProgram();
    const kernel = new VNRuntimeKernel(program, undefined, { initialMode: 'TITLE' });

    kernel.setVariable('gold', 99);
    await kernel.loadProgram(program, { restart: true, startGameplay: true });

    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(kernel.getVariables().gold).toBe(10);

    kernel.returnToTitle();
    await kernel.startNewGame();
    expect(kernel.getVariables().gold).toBe(10);
  });

  it('TO-05: sets variable immediately during GAMEPLAY without retaining it for the next startNewGame()', async () => {
    const program = makeProgram();
    const kernel = new VNRuntimeKernel(program, undefined, { initialMode: 'TITLE' });

    await kernel.startNewGame();
    expect(kernel.getState().mode).toBe('GAMEPLAY');

    kernel.setVariable('gold', 42);
    expect(kernel.getVariables().gold).toBe(42);

    kernel.returnToTitle();
    await kernel.startNewGame();
    expect(kernel.getVariables().gold).toBe(10);
  });
});
