import { create } from 'zustand';
import type {
  Instruction,
  AssetRef,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectTitleSettings,
  RouteWaypoint,
} from '@vn-engine/shared-types';

export interface HotReloadPayload {
  program: Instruction[];
  projectId: string;
  assets: AssetRef[];
  scene?: string;
  line?: number;
  /** ID file kịch bản chứa `line` (Run from cursor). */
  fileId?: string;
  preserveState?: boolean;
  /** Chơi lại từ đầu (Play/F5). */
  restart?: boolean;
  title?: string;
  author?: string;
  gameVersion?: string;
  titleSettings?: ProjectTitleSettings;
  startMode?: 'title' | 'scene';
  /** Tên scene bắt đầu New Game (đã phân giải từ project.entryScene). */
  entryScene?: string;
  /** Display của dự án, đã chuẩn hoá (TASK-APPLY-SETTINGS AC-03). */
  displaySettings?: ProjectDisplaySettings;
  /** Gameplay của dự án, đã chuẩn hoá (TASK-APPLY-SETTINGS AC-03). */
  gameplaySettings?: ProjectGameplaySettings;
  /** Các điểm dừng dẫn đường trên Route Map (TASK-route-map-ui AC-19). */
  routeWaypoints?: RouteWaypoint[];
  /** Tên file theo id, chỉ để hiển thị trong hộp lỗi. */
  fileNames?: Record<string, string>;
}

export type ConsoleLogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface ConsoleLogEntry {
  id?: string;
  timestamp: number;
  level: ConsoleLogLevel;
  message: string;
}

export const MAX_CONSOLE_LOGS = 500;

let consoleLogSeq = 0;

export interface LivePreviewStoreState {
  isPlaying: boolean;
  connectionStatus: 'standby' | 'connected' | 'disconnected';
  pendingProgram: HotReloadPayload | null;
  pendingVariableOverrides: Record<string, unknown>;
  watchedVariables: Record<string, unknown>;
  watchedLocalVariables: Record<string, unknown>;
  consoleLogs: ConsoleLogEntry[];

  setIsPlaying: (isPlaying: boolean) => void;
  togglePlay: () => void;
  setConnectionStatus: (status: 'standby' | 'connected' | 'disconnected') => void;
  setPendingProgram: (payload: HotReloadPayload | null) => void;
  clearPendingProgram: () => void;
  setVariableOverride: (name: string, value: unknown) => void;
  clearVariableOverrides: () => void;
  syncVariables: (vars: Record<string, unknown>, localVars?: Record<string, unknown>) => void;
  /** Thêm một dòng log (id, timestamp tự sinh); giữ tối đa MAX_CONSOLE_LOGS dòng mới nhất. */
  appendConsoleLog: (level: ConsoleLogLevel, message: string) => void;
  clearConsoleLogs: () => void;
  /** Đưa toàn bộ state về initialPreviewState (AC-10). */
  resetPreviewSession: () => void;
}

export const initialPreviewState: Omit<
  LivePreviewStoreState,
  | 'setIsPlaying'
  | 'togglePlay'
  | 'setConnectionStatus'
  | 'setPendingProgram'
  | 'clearPendingProgram'
  | 'setVariableOverride'
  | 'clearVariableOverrides'
  | 'syncVariables'
  | 'appendConsoleLog'
  | 'clearConsoleLogs'
  | 'resetPreviewSession'
> = {
  isPlaying: false,
  connectionStatus: 'standby',
  pendingProgram: null,
  pendingVariableOverrides: {},
  watchedVariables: {},
  watchedLocalVariables: {},
  consoleLogs: [],
};

export const usePreviewStore = create<LivePreviewStoreState>(set => ({
  ...initialPreviewState,

  setIsPlaying: isPlaying => set({ isPlaying }),

  togglePlay: () => set(state => ({ isPlaying: !state.isPlaying })),

  setConnectionStatus: connectionStatus => set({ connectionStatus }),

  setPendingProgram: payload => set({ pendingProgram: payload }),

  clearPendingProgram: () => set({ pendingProgram: null }),

  setVariableOverride: (name, value) =>
    set(state => ({
      pendingVariableOverrides: {
        ...state.pendingVariableOverrides,
        [name]: value,
      },
    })),

  clearVariableOverrides: () => set({ pendingVariableOverrides: {} }),

  syncVariables: (vars, localVars) =>
    set({
      watchedVariables: vars,
      watchedLocalVariables: localVars ?? {},
    }),

  appendConsoleLog: (level, message) =>
    set(state => {
      const timestamp = Date.now();
      const entry: ConsoleLogEntry = {
        id: `log-${timestamp}-${++consoleLogSeq}`,
        timestamp,
        level,
        message,
      };
      const next = [...state.consoleLogs, entry];
      return {
        consoleLogs:
          next.length > MAX_CONSOLE_LOGS ? next.slice(next.length - MAX_CONSOLE_LOGS) : next,
      };
    }),

  clearConsoleLogs: () => set({ consoleLogs: [] }),

  resetPreviewSession: () =>
    set({
      ...initialPreviewState,
      pendingVariableOverrides: {},
      watchedVariables: {},
      watchedLocalVariables: {},
      consoleLogs: [],
    }),
}));
