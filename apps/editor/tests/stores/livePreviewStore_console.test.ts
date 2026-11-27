import { describe, it, expect, beforeEach } from 'vitest';
import type { HotReloadPayload } from '../../src/core/stores/livePreviewStore';
import { usePreviewStore, initialPreviewState } from '../../src/core/stores/livePreviewStore';
import { setupTestStore } from '../testStoreHelpers';

describe('livePreviewStore console logs (TASK-STUDIO-CHEAT-INJECTOR-CONSOLE Phase 1)', () => {
  beforeEach(() => {
    setupTestStore();
  });

  const samplePayload: HotReloadPayload = {
    program: [{ type: 'DIALOGUE', character: null, text: 'Hello' }],
    projectId: 'proj-console',
    assets: [],
  };

  it('TC-01: appendConsoleLog adds entries in order with unique ids, numeric timestamps, level and message', () => {
    const store = usePreviewStore.getState();
    store.appendConsoleLog('info', 'a');
    usePreviewStore.getState().appendConsoleLog('warn', 'b');

    const logs = usePreviewStore.getState().consoleLogs;
    expect(logs).toHaveLength(2);

    const first = logs[0];
    const second = logs[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (!first || !second) return;

    expect(first.level).toBe('info');
    expect(first.message).toBe('a');
    expect(second.level).toBe('warn');
    expect(second.message).toBe('b');

    expect(typeof first.timestamp).toBe('number');
    expect(typeof second.timestamp).toBe('number');

    expect(typeof first.id).toBe('string');
    expect(typeof second.id).toBe('string');
    expect(first.id).not.toBe(second.id);
  });

  it('TC-02: keeps at most 500 entries and drops the oldest when exceeded', () => {
    for (let i = 1; i <= 501; i += 1) {
      usePreviewStore.getState().appendConsoleLog('info', `line ${i}`);
    }

    const logs = usePreviewStore.getState().consoleLogs;
    expect(logs).toHaveLength(500);
    expect(logs[0]?.message).toBe('line 2');
    expect(logs[logs.length - 1]?.message).toBe('line 501');
  });

  it('TC-03: clearConsoleLogs empties the log list without touching watchedVariables', () => {
    usePreviewStore.getState().syncVariables({ affection: 10 });
    usePreviewStore.getState().appendConsoleLog('info', 'a');
    usePreviewStore.getState().appendConsoleLog('error', 'b');

    usePreviewStore.getState().clearConsoleLogs();

    expect(usePreviewStore.getState().consoleLogs).toEqual([]);
    expect(usePreviewStore.getState().watchedVariables).toEqual({ affection: 10 });
  });

  it('TC-04: resetPreviewSession restores initialPreviewState without sharing the consoleLogs array', () => {
    const store = usePreviewStore.getState();
    store.syncVariables({ affection: 10 });
    store.setVariableOverride('gold', 5);
    store.appendConsoleLog('info', 'old log');
    store.setPendingProgram(samplePayload);
    store.setConnectionStatus('connected');
    store.setIsPlaying(true);

    usePreviewStore.getState().resetPreviewSession();

    const state = usePreviewStore.getState();
    expect(state).toMatchObject(initialPreviewState);
    expect(state.watchedVariables).toEqual({});
    expect(state.pendingVariableOverrides).toEqual({});
    expect(state.consoleLogs).toEqual([]);
    expect(state.pendingProgram).toBeNull();
    expect(state.connectionStatus).toBe('standby');
    expect(state.isPlaying).toBe(false);

    usePreviewStore.getState().appendConsoleLog('info', 'after reset');

    expect(usePreviewStore.getState().consoleLogs).toHaveLength(1);
    expect(initialPreviewState.consoleLogs).toEqual([]);
  });
});
