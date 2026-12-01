import { describe, it, expect } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters } from '../src/core/contracts';

function makeProgram(d1Text: string, d2Text: string): Instruction[] {
  return [
    { type: 'SCENE', name: 'start' },
    { type: 'DIALOGUE', character: null, speaker: null, text: d1Text },
    { type: 'BACKGROUND', assetId: 'bg_x' },
    { type: 'DIALOGUE', character: null, speaker: null, text: d2Text },
    { type: 'SCENE_END', sceneName: 'start' },
  ];
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

function createDeferredBackgroundRenderer(deferred: {
  promise: Promise<void>;
}): NonNullable<KernelAdapters['renderer']> {
  let activeGate: { promise: Promise<void> } | null = deferred;

  return {
    applySideEffect: async (instr: Instruction) => {
      if (instr.type === 'BACKGROUND' && activeGate) {
        const gate = activeGate;
        activeGate = null;
        await gate.promise;
      }
    },
    syncStateCatchUp: async () => {},
  };
}

describe('VNRuntimeKernel — Reload generation guard during runForward()', () => {
  it('RG-01: aborts stale advance() after hot reload in GAMEPLAY so post-reload dialogue is not overwritten by old D2', async () => {
    const p1 = makeProgram('D1', 'D2');
    const p2 = makeProgram('D1 edited', 'D2 edited');
    const deferred = createDeferred();
    const renderer = createDeferredBackgroundRenderer(deferred);

    const kernel = new VNRuntimeKernel(p1, { renderer }, { initialMode: 'TITLE' });
    await kernel.startNewGame();
    expect(kernel.getState().dialogue.rawText).toBe('D1');

    const advancePromise = kernel.advance();

    await kernel.loadProgram(p2);
    const stateAfterHotReload = kernel.getState();

    deferred.resolve();
    await advancePromise;

    const finalState = kernel.getState();
    expect(finalState.dialogue.rawText).toBe(stateAfterHotReload.dialogue.rawText);
    expect(finalState.dialogue.rawText).not.toBe('D2');
    expect(finalState.backlog.length).toBe(stateAfterHotReload.backlog.length);
  });

  it('RG-02: aborts stale advance() after restart loadProgram() so first line stays "D1" and subsequent advance() works normally', async () => {
    const p1 = makeProgram('D1', 'D2');
    const deferred = createDeferred();
    const renderer = createDeferredBackgroundRenderer(deferred);

    const kernel = new VNRuntimeKernel(p1, { renderer }, { initialMode: 'TITLE' });
    await kernel.startNewGame();
    expect(kernel.getState().dialogue.rawText).toBe('D1');

    const advancePromise = kernel.advance();

    await kernel.loadProgram(p1, { restart: true, startGameplay: true });
    expect(kernel.getState().dialogue.rawText).toBe('D1');

    deferred.resolve();
    await advancePromise;

    expect(kernel.getState().dialogue.rawText).toBe('D1');

    await kernel.advance();
    expect(kernel.getState().dialogue.rawText).toBe('D2');
  });
});
