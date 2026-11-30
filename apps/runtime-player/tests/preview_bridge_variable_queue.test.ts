import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import {
  PreviewBridgeAdapter,
  DEFAULT_EDITOR_ORIGIN,
  type PreviewBridgeOptions,
} from '../src/adapters/PreviewBridgeAdapter';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters } from '../src/core/contracts';

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

function createDeferred(): Deferred {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

const sampleProgram: Instruction[] = [
  { type: 'SCENE', name: 'main', loc: { fileId: 'main.vns', line: 1 } },
];

function sendHotReload(
  adapter: PreviewBridgeAdapter,
  program: Instruction[] = sampleProgram,
): void {
  adapter.handleMessage(
    new MessageEvent('message', {
      origin: DEFAULT_EDITOR_ORIGIN,
      data: {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program },
      },
    }),
  );
}

function sendSetVariable(adapter: PreviewBridgeAdapter, name: string, value: unknown): void {
  adapter.handleMessage(
    new MessageEvent('message', {
      origin: DEFAULT_EDITOR_ORIGIN,
      data: {
        type: 'SET_VM_VARIABLE',
        name,
        value,
      },
    }),
  );
}

describe('PreviewBridgeAdapter SET_VM_VARIABLE queue during HOT_RELOAD_PROGRAM', () => {
  let mockTargetWindow: Window;
  let activeAdapters: PreviewBridgeAdapter[];

  beforeEach(() => {
    activeAdapters = [];
    mockTargetWindow = {
      postMessage: vi.fn(),
    } as unknown as Window;
  });

  afterEach(() => {
    for (const adapter of activeAdapters) {
      adapter.dispose();
    }
    vi.clearAllMocks();
  });

  function createAdapter(options?: PreviewBridgeOptions): PreviewBridgeAdapter {
    const adapter = new PreviewBridgeAdapter({
      targetWindow: () => mockTargetWindow,
      ...options,
    });
    adapter.init();
    activeAdapters.push(adapter);
    return adapter;
  }

  it('VQ-01: queues SET_VM_VARIABLE while onHotReload is pending and applies it after resolve', async () => {
    const deferred = createDeferred();
    const onHotReload = vi.fn(() => deferred.promise);
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onHotReload, onSetVariable });

    sendHotReload(adapter);
    sendSetVariable(adapter, 'gold', 5);

    expect(onSetVariable).not.toHaveBeenCalled();

    deferred.resolve();
    await flushMicrotasks();

    expect(onSetVariable).toHaveBeenCalledTimes(1);
    expect(onSetVariable).toHaveBeenCalledWith('gold', 5);
  });

  it('VQ-02: preserves FIFO order for queued SET_VM_VARIABLE messages during hot reload', async () => {
    const deferred = createDeferred();
    const onHotReload = vi.fn(() => deferred.promise);
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onHotReload, onSetVariable });

    sendHotReload(adapter);
    sendSetVariable(adapter, 'gold', 1);
    sendSetVariable(adapter, 'hp', 3);
    sendSetVariable(adapter, 'gold', 2);

    expect(onSetVariable).not.toHaveBeenCalled();

    deferred.resolve();
    await flushMicrotasks();

    expect(onSetVariable).toHaveBeenCalledTimes(3);
    expect(onSetVariable.mock.calls).toEqual([
      ['gold', 1],
      ['hp', 3],
      ['gold', 2],
    ]);
  });

  it('VQ-03: applies SET_VM_VARIABLE synchronously when no hot reload is in progress', () => {
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onSetVariable });

    sendSetVariable(adapter, 'gold', 42);

    expect(onSetVariable).toHaveBeenCalledTimes(1);
    expect(onSetVariable).toHaveBeenCalledWith('gold', 42);
  });

  it('VQ-04: applies queued variables when onHotReload rejects without throwing', async () => {
    const deferred = createDeferred();
    const onHotReload = vi.fn(() => deferred.promise);
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onHotReload, onSetVariable });

    expect(() => sendHotReload(adapter)).not.toThrow();
    sendSetVariable(adapter, 'gold', 77);

    expect(onSetVariable).not.toHaveBeenCalled();

    deferred.reject(new Error('asset hydration failed'));
    await flushMicrotasks();

    expect(onSetVariable).toHaveBeenCalledTimes(1);
    expect(onSetVariable).toHaveBeenCalledWith('gold', 77);
  });

  it('VQ-05: waits until all overlapping HOT_RELOAD_PROGRAM promises settle before flushing queue', async () => {
    const first = createDeferred();
    const second = createDeferred();
    const onHotReload = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onHotReload, onSetVariable });

    sendHotReload(adapter);
    sendSetVariable(adapter, 'gold', 10);
    sendHotReload(adapter);
    sendSetVariable(adapter, 'hp', 20);

    expect(onSetVariable).not.toHaveBeenCalled();

    first.resolve();
    await flushMicrotasks();
    expect(onSetVariable).not.toHaveBeenCalled();

    second.resolve();
    await flushMicrotasks();

    expect(onSetVariable).toHaveBeenCalledTimes(2);
    expect(onSetVariable.mock.calls).toEqual([
      ['gold', 10],
      ['hp', 20],
    ]);
  });

  it('VQ-06: applies new SET_VM_VARIABLE synchronously after queued reload finishes', async () => {
    const deferred = createDeferred();
    const onHotReload = vi.fn(() => deferred.promise);
    const onSetVariable = vi.fn((_name: string, _value: unknown) => {});
    const adapter = createAdapter({ onHotReload, onSetVariable });

    sendHotReload(adapter);
    sendSetVariable(adapter, 'gold', 1);
    expect(onSetVariable).not.toHaveBeenCalled();

    deferred.resolve();
    await flushMicrotasks();
    expect(onSetVariable).toHaveBeenCalledTimes(1);
    expect(onSetVariable).toHaveBeenCalledWith('gold', 1);

    sendSetVariable(adapter, 'hp', 50);
    expect(onSetVariable).toHaveBeenCalledTimes(2);
    expect(onSetVariable).toHaveBeenNthCalledWith(2, 'hp', 50);
  });

  it('VQ-07: preserves SET_VM_VARIABLE sent right after HOT_RELOAD_PROGRAM with real VNRuntimeKernel from STANDBY', async () => {
    const initialProgram: Instruction[] = [
      {
        type: 'ASSIGN',
        variable: 'gold',
        value: { type: 'Literal', value: 0 },
        scope: 'global',
        loc: { fileId: 'main.vns', line: 1 },
      },
      { type: 'SCENE', name: 'intro', loc: { fileId: 'main.vns', line: 2 } },
      {
        type: 'DIALOGUE',
        character: 'alice',
        text: 'Welcome to the village.',
        loc: { fileId: 'main.vns', line: 3 },
      },
      {
        type: 'DIALOGUE',
        character: 'alice',
        text: 'Check your gold.',
        loc: { fileId: 'main.vns', line: 4 },
      },
    ];

    const mockRenderer: NonNullable<KernelAdapters['renderer']> = {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      captureThumbnail: vi.fn().mockResolvedValue('data:image/jpeg;base64,mockthumb'),
    };

    const mockAudio: NonNullable<KernelAdapters['audio']> = {
      applySideEffect: vi.fn(),
      syncStateCatchUp: vi.fn(),
      stopVoice: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    };

    const mockStorage: NonNullable<KernelAdapters['storage']> = {
      getSeenDialogues: vi.fn(() => new Set<string>()),
      saveSeenDialogue: vi.fn(),
      saveSeenDialogues: vi.fn(),
      getSlots: vi.fn(() => [null, null, null, null, null, null]),
      getQuickSave: vi.fn(() => null),
      saveSlot: vi.fn().mockResolvedValue(undefined),
      loadSlot: vi.fn().mockResolvedValue(null),
    };

    const kernel = new VNRuntimeKernel(
      initialProgram,
      { renderer: mockRenderer, audio: mockAudio, storage: mockStorage },
      { initialMode: 'STANDBY' },
    );

    let reloadPromise: Promise<void> | undefined;
    const bridge = createAdapter({
      onHotReload: program => {
        const work = (async () => {
          await Promise.resolve();
          await kernel.loadProgram(program);
          if (kernel.getState().mode === 'STANDBY') {
            await kernel.startNewGame();
          }
        })();
        reloadPromise = work;
        return work;
      },
      onSetVariable: (name, value) => kernel.setVariable(name, value),
    });

    sendHotReload(bridge, initialProgram);
    sendSetVariable(bridge, 'gold', 99);

    expect(reloadPromise).toBeDefined();
    await reloadPromise;
    await flushMicrotasks();

    expect(kernel.getVariables().gold).toBe(99);
  });
});
