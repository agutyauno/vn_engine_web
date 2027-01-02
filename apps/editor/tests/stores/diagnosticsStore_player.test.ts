// TASK-beginner-usability, Phase 1: TC-01 (AC-01, AC-02); Phase 3: TC-22 (AC-16).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EngineDiagnostic } from '@vn-engine/shared-types';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { setupTestStore } from '../testStoreHelpers';

function diag(
  id: string,
  category: EngineDiagnostic['category'],
  severity: EngineDiagnostic['severity'],
  code?: string,
): EngineDiagnostic {
  return {
    id,
    timestamp: 1000,
    category,
    severity,
    message: `message of ${id}`,
    ...(code !== undefined ? { code } : {}),
  };
}

const COMPILER = [
  diag('compiler-error', 'compiler', 'error', 'E101'),
  diag('compiler-warning', 'compiler', 'warning', 'W102'),
];
const RECONCILIATION = [diag('reconciliation-warning', 'asset', 'warning', 'W201')];
const SAVE_ERROR = diag('save-error', 'storage', 'error', 'E_STORAGE_SAVE');

describe('diagnosticsStore.clearPlayerDiagnostics (TASK-beginner-usability)', () => {
  beforeEach(() => {
    setupTestStore();
  });

  it('TC-01: drops every player diagnostic, keeps E_STORAGE_SAVE, compiler and reconciliation, and recounts', () => {
    const store = useDiagnosticsStore.getState();
    store.setAllDiagnostics(COMPILER, RECONCILIATION);
    store.addRuntimeDiagnostic(diag('runtime-error', 'runtime', 'error', 'EmptyCallStackError'));
    store.addRuntimeDiagnostic(diag('asset-warning', 'asset', 'warning', 'ASSET_NOT_FOUND'));
    store.addRuntimeDiagnostic(SAVE_ERROR);
    store.addRuntimeDiagnostic(diag('asset-error', 'asset', 'error'));
    // A storage problem of the player itself is not the editor's save error.
    store.addRuntimeDiagnostic(diag('player-storage', 'storage', 'warning', 'E_PLAYER_STORAGE'));
    expect(useDiagnosticsStore.getState()).toMatchObject({ errorCount: 4, warningCount: 4 });

    useDiagnosticsStore.getState().clearPlayerDiagnostics();

    const state = useDiagnosticsStore.getState();
    expect(state.runtimeDiagnostics).toEqual([SAVE_ERROR]);
    expect(state.compilerDiagnostics).toEqual(COMPILER);
    expect(state.reconciliationDiagnostics).toEqual(RECONCILIATION);
    expect(state.errorCount).toBe(2);
    expect(state.warningCount).toBe(2);
  });

  it('TC-01: a diagnostic added after the clear is kept and counted', () => {
    useDiagnosticsStore.getState().addRuntimeDiagnostic(diag('old', 'runtime', 'error'));
    useDiagnosticsStore.getState().clearPlayerDiagnostics();
    expect(useDiagnosticsStore.getState()).toMatchObject({
      runtimeDiagnostics: [],
      errorCount: 0,
      warningCount: 0,
    });

    const fresh = diag('fresh', 'runtime', 'error');
    useDiagnosticsStore.getState().addRuntimeDiagnostic(fresh);

    expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([fresh]);
    expect(useDiagnosticsStore.getState().errorCount).toBe(1);
  });
});

describe('diagnosticsStore.clearStorageDiagnostics (TASK-beginner-usability)', () => {
  const PLAYER_ERROR = diag('runtime-error', 'runtime', 'error', 'EmptyCallStackError');
  // A storage problem of the player itself is not the editor's save error.
  const PLAYER_STORAGE = diag('player-storage', 'storage', 'warning', 'E_PLAYER_STORAGE');

  beforeEach(() => {
    setupTestStore();
    const store = useDiagnosticsStore.getState();
    store.setAllDiagnostics(COMPILER, RECONCILIATION);
    store.addRuntimeDiagnostic(PLAYER_ERROR);
    store.addRuntimeDiagnostic(PLAYER_STORAGE);
  });

  it('TC-22: drops every E_STORAGE_SAVE, keeps all other diagnostics, and recounts', () => {
    const store = useDiagnosticsStore.getState();
    store.addRuntimeDiagnostic(SAVE_ERROR);
    store.addRuntimeDiagnostic({ ...SAVE_ERROR, id: 'save-error-2', category: 'runtime' });
    expect(useDiagnosticsStore.getState()).toMatchObject({ errorCount: 4, warningCount: 3 });

    store.clearStorageDiagnostics();

    const state = useDiagnosticsStore.getState();
    expect(state.runtimeDiagnostics).toEqual([PLAYER_ERROR, PLAYER_STORAGE]);
    expect(state.compilerDiagnostics).toEqual(COMPILER);
    expect(state.reconciliationDiagnostics).toEqual(RECONCILIATION);
    expect(state.errorCount).toBe(2);
    expect(state.warningCount).toBe(3);
  });

  it('TC-22: without E_STORAGE_SAVE it does not notify subscribers', () => {
    const before = useDiagnosticsStore.getState();
    const listener = vi.fn();
    const unsubscribe = useDiagnosticsStore.subscribe(listener);

    useDiagnosticsStore.getState().clearStorageDiagnostics();
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
    expect(useDiagnosticsStore.getState()).toBe(before);
  });
});
