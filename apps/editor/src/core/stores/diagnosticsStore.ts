import { create } from 'zustand';
import type { EngineDiagnostic } from '@vn-engine/shared-types';

export interface DiagnosticsStoreState {
  compilerDiagnostics: EngineDiagnostic[];
  runtimeDiagnostics: EngineDiagnostic[];
  reconciliationDiagnostics: EngineDiagnostic[];
  errorCount: number;
  warningCount: number;

  setCompilerDiagnostics: (diags: EngineDiagnostic[]) => void;
  setReconciliationDiagnostics: (diags: EngineDiagnostic[]) => void;
  setAllDiagnostics: (compiler: EngineDiagnostic[], reconciliation: EngineDiagnostic[]) => void;
  addRuntimeDiagnostic: (diag: EngineDiagnostic) => void;
  /** Bỏ chẩn đoán của player ở các lần chạy trước; giữ E_STORAGE_SAVE. */
  clearPlayerDiagnostics: () => void;
  /** Bỏ mọi E_STORAGE_SAVE khi project đã ghi được; không đổi gì khi không có. */
  clearStorageDiagnostics: () => void;
  clearDiagnostics: () => void;
}

const STORAGE_SAVE_ERROR_CODE = 'E_STORAGE_SAVE';

export const initialDiagnosticsState: Omit<
  DiagnosticsStoreState,
  | 'setCompilerDiagnostics'
  | 'setReconciliationDiagnostics'
  | 'setAllDiagnostics'
  | 'addRuntimeDiagnostic'
  | 'clearPlayerDiagnostics'
  | 'clearStorageDiagnostics'
  | 'clearDiagnostics'
> = {
  compilerDiagnostics: [],
  runtimeDiagnostics: [],
  reconciliationDiagnostics: [],
  errorCount: 0,
  warningCount: 0,
};

function calculateCounts(
  compiler: EngineDiagnostic[],
  runtime: EngineDiagnostic[],
  reconciliation: EngineDiagnostic[],
): { errorCount: number; warningCount: number } {
  let errorCount = 0;
  let warningCount = 0;

  for (const d of compiler) {
    if (d.severity === 'error') errorCount++;
    else if (d.severity === 'warning') warningCount++;
  }
  for (const d of runtime) {
    if (d.severity === 'error') errorCount++;
    else if (d.severity === 'warning') warningCount++;
  }
  for (const d of reconciliation) {
    if (d.severity === 'error') errorCount++;
    else if (d.severity === 'warning') warningCount++;
  }

  return { errorCount, warningCount };
}

export const useDiagnosticsStore = create<DiagnosticsStoreState>(set => ({
  ...initialDiagnosticsState,

  setCompilerDiagnostics: diags =>
    set(state => {
      const counts = calculateCounts(
        diags,
        state.runtimeDiagnostics,
        state.reconciliationDiagnostics,
      );
      return {
        compilerDiagnostics: diags,
        ...counts,
      };
    }),

  setReconciliationDiagnostics: diags =>
    set(state => {
      const counts = calculateCounts(state.compilerDiagnostics, state.runtimeDiagnostics, diags);
      return {
        reconciliationDiagnostics: diags,
        ...counts,
      };
    }),

  setAllDiagnostics: (compiler, reconciliation) =>
    set(state => {
      const counts = calculateCounts(compiler, state.runtimeDiagnostics, reconciliation);
      return {
        compilerDiagnostics: compiler,
        reconciliationDiagnostics: reconciliation,
        ...counts,
      };
    }),

  addRuntimeDiagnostic: diag =>
    set(state => {
      const updatedRuntime = [...state.runtimeDiagnostics, diag];
      const counts = calculateCounts(
        state.compilerDiagnostics,
        updatedRuntime,
        state.reconciliationDiagnostics,
      );
      return {
        runtimeDiagnostics: updatedRuntime,
        ...counts,
      };
    }),

  clearPlayerDiagnostics: () =>
    set(state => {
      const keptRuntime = state.runtimeDiagnostics.filter(d => d.code === STORAGE_SAVE_ERROR_CODE);
      const counts = calculateCounts(
        state.compilerDiagnostics,
        keptRuntime,
        state.reconciliationDiagnostics,
      );
      return {
        runtimeDiagnostics: keptRuntime,
        ...counts,
      };
    }),

  clearStorageDiagnostics: () =>
    set(state => {
      const remainingRuntime = state.runtimeDiagnostics.filter(
        d => d.code !== STORAGE_SAVE_ERROR_CODE,
      );
      if (remainingRuntime.length === state.runtimeDiagnostics.length) {
        return state;
      }
      const counts = calculateCounts(
        state.compilerDiagnostics,
        remainingRuntime,
        state.reconciliationDiagnostics,
      );
      return {
        runtimeDiagnostics: remainingRuntime,
        ...counts,
      };
    }),

  clearDiagnostics: () =>
    set({
      ...initialDiagnosticsState,
    }),
}));
