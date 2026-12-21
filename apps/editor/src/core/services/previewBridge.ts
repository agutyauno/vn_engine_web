import type {
  DiagnosticCategory,
  DiagnosticSeverity,
  EngineDiagnostic,
} from '@vn-engine/shared-types';
import type { ConsoleLogLevel, HotReloadPayload } from '../stores/livePreviewStore';
import { usePreviewStore } from '../stores/livePreviewStore';
import { useDiagnosticsStore } from '../stores/diagnosticsStore';
import type { ProjectRepository } from '../contracts/repository';

export interface PreviewBridgeOptions {
  targetWindow: () => Window | null;
  /** Origin cụ thể của player (ví dụ `resolvePreviewUrl(...).origin`), không dùng `'*'`. */
  previewOrigin: string;
  repository?: ProjectRepository;
  /** Project đang mở; file asset được đọc theo project này. Không có thì trả NOT_FOUND. */
  getProjectId?: () => string | undefined;
  watchdogTimeoutMs?: number;
  getProgramPayload?: () => HotReloadPayload | null;
}

export interface AssetBlobResponsePayload {
  type: 'ASSET_BLOB_RESPONSE';
  assetId: string;
  requestId?: string;
  mimeType?: string;
  buffer?: ArrayBuffer;
  error?: 'NOT_FOUND' | 'READ_ERROR';
}

export type InboundPreviewMessage =
  | { type: 'PLAYER_READY' }
  | {
      type: 'PREVIEW_STATE_UPDATE';
      variables?: Record<string, unknown>;
      vars?: Record<string, unknown>;
      localVariables?: Record<string, unknown>;
    }
  | { type: 'ENGINE_DIAGNOSTIC'; diagnostic: EngineDiagnostic }
  | { type: 'GET_ASSET_BLOB'; assetId: string; requestId?: string }
  | { type: 'ASSET_BLOB_REQUEST'; assetId: string; requestId?: string };

export type OutboundPreviewMessage =
  | { type: 'QUERY_READY' }
  | { type: 'PLAYER_READY_ACK' }
  | { type: 'HOT_RELOAD_PROGRAM'; payload: HotReloadPayload }
  | { type: 'SET_VM_VARIABLE'; name: string; value: unknown }
  | AssetBlobResponsePayload;

/** Player dev server, dùng khi `VITE_PREVIEW_URL` không được đặt hoặc không hợp lệ. */
export const DEFAULT_PREVIEW_URL = 'http://localhost:3000';

export interface PreviewTarget {
  /** URL gốc mở player (cửa sổ pop-out hoặc iframe). */
  url: string;
  /** Origin của player; bridge chỉ nhận và gửi tin với đúng origin này. */
  origin: string;
}

/**
 * Đọc URL preview từ cấu hình (`VITE_PREVIEW_URL`). Rỗng thì dùng `DEFAULT_PREVIEW_URL`;
 * không phải URL http(s) hợp lệ thì cảnh báo trên console và cũng dùng mặc định.
 */
export function resolvePreviewUrl(raw: string | undefined): PreviewTarget {
  const fallback: PreviewTarget = {
    url: DEFAULT_PREVIEW_URL,
    origin: new URL(DEFAULT_PREVIEW_URL).origin,
  };
  const value = raw?.trim() ?? '';
  if (!value) {
    return fallback;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { url: value, origin: parsed.origin };
    }
  } catch {
    // rơi xuống cảnh báo bên dưới
  }
  console.warn(
    `[PreviewBridge] VITE_PREVIEW_URL "${value}" is not a valid http(s) URL; using ${DEFAULT_PREVIEW_URL}.`,
  );
  return fallback;
}

/** Chỉ chấp nhận đúng origin của player đã cấu hình; `'*'` không khớp với origin nào. */
export function isAllowedPreviewOrigin(origin: string, previewOrigin: string): boolean {
  return previewOrigin !== '*' && origin === previewOrigin;
}

export function buildPreviewUrl(
  baseUrl: string,
  projectId?: string | null,
  options?: { isPopout?: boolean },
): string {
  const cleanBase = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
  const params = new URLSearchParams();
  if (options?.isPopout) {
    params.set('popout', 'true');
  } else {
    params.set('embedded', 'true');
  }
  params.set('mode', 'preview');
  if (projectId) {
    params.set('projectId', projectId);
  }
  return `${cleanBase}/?${params.toString()}`;
}

const VALID_DIAGNOSTIC_CATEGORIES: ReadonlySet<string> = new Set<DiagnosticCategory>([
  'compiler',
  'asset',
  'character',
  'runtime',
  'storage',
]);

const VALID_DIAGNOSTIC_SEVERITIES: ReadonlySet<string> = new Set<DiagnosticSeverity>([
  'error',
  'warning',
  'info',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidEngineDiagnostic(value: unknown): value is EngineDiagnostic {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.message === 'string' &&
    typeof value.category === 'string' &&
    VALID_DIAGNOSTIC_CATEGORIES.has(value.category) &&
    typeof value.severity === 'string' &&
    VALID_DIAGNOSTIC_SEVERITIES.has(value.severity)
  );
}

function mapDiagnosticSeverityToLogLevel(severity: unknown): ConsoleLogLevel {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warn';
  return 'info';
}

function hasNavigationFields(payload: HotReloadPayload): boolean {
  return (
    payload.restart !== undefined ||
    payload.startMode !== undefined ||
    payload.line !== undefined ||
    payload.scene !== undefined
  );
}

export class PreviewBridge {
  private options: PreviewBridgeOptions;
  private messageListener: ((event: MessageEvent) => void) | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: PreviewBridgeOptions) {
    this.options = options;

    if (typeof window !== 'undefined') {
      this.messageListener = (event: MessageEvent) => {
        void this.handleMessage(event);
      };
      window.addEventListener('message', this.messageListener);
    }
  }

  public probeReady(): void {
    const target = this.options.targetWindow();
    if (target) {
      target.postMessage({ type: 'QUERY_READY' }, this.options.previewOrigin);
    }

    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    const timeoutMs = this.options.watchdogTimeoutMs ?? 3000;
    this.watchdogTimer = setTimeout(() => {
      const store = usePreviewStore.getState();
      if (store.connectionStatus !== 'connected') {
        store.setConnectionStatus('disconnected');
        store.appendConsoleLog('warn', `Player did not respond within ${timeoutMs} ms`);
      }
      this.watchdogTimer = null;
    }, timeoutMs);
  }

  public hotReload(payload: HotReloadPayload): void {
    const store = usePreviewStore.getState();
    const isConnected = store.connectionStatus === 'connected';
    const target = this.options.targetWindow();

    if (isConnected && target) {
      target.postMessage(
        {
          type: 'HOT_RELOAD_PROGRAM',
          payload,
        },
        this.options.previewOrigin,
      );
    } else {
      const pending = store.pendingProgram;
      // Tự biên dịch lại khi preview chưa kết nối không được làm mất ý định Play / Run this line đang chờ.
      if (pending && !hasNavigationFields(payload) && hasNavigationFields(pending)) {
        const merged: HotReloadPayload = { ...payload };
        if (pending.restart !== undefined) merged.restart = pending.restart;
        if (pending.startMode !== undefined) merged.startMode = pending.startMode;
        if (pending.line !== undefined) merged.line = pending.line;
        if (pending.fileId !== undefined) merged.fileId = pending.fileId;
        if (pending.scene !== undefined) merged.scene = pending.scene;
        if (pending.preserveState !== undefined) merged.preserveState = pending.preserveState;
        // Chỉ số lệnh trong routeWaypoints chỉ khớp với đúng bản bytecode đã sinh ra chúng.
        if (
          pending.routeWaypoints !== undefined &&
          JSON.stringify(payload.program) === JSON.stringify(pending.program)
        ) {
          merged.routeWaypoints = pending.routeWaypoints;
        }
        store.setPendingProgram(merged);
      } else {
        store.setPendingProgram(payload);
      }
    }
  }

  public sendVariable(name: string, value: unknown): void {
    const previewStore = usePreviewStore.getState();
    const isConnected = previewStore.connectionStatus === 'connected';
    const target = this.options.targetWindow();

    if (isConnected && target) {
      target.postMessage(
        {
          type: 'SET_VM_VARIABLE',
          name,
          value,
        },
        this.options.previewOrigin,
      );
      previewStore.appendConsoleLog('info', `Set variable ${name} = ${JSON.stringify(value)}`);
    } else {
      previewStore.setVariableOverride(name, value);
      previewStore.appendConsoleLog(
        'info',
        `Queued variable ${name} = ${JSON.stringify(value)} (player not connected)`,
      );
    }
  }

  public async handleMessage(event: MessageEvent): Promise<void> {
    if (!isAllowedPreviewOrigin(event.origin, this.options.previewOrigin)) {
      return;
    }

    const data = event.data;
    if (!data || typeof data !== 'object') {
      return;
    }

    switch (data.type) {
      case 'PLAYER_READY': {
        if (this.watchdogTimer) {
          clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }

        const sender = (event.source as Window) || null;
        const target = sender || this.options.targetWindow();
        if (target) {
          target.postMessage({ type: 'PLAYER_READY_ACK' }, this.options.previewOrigin);
        }

        const previewStore = usePreviewStore.getState();
        // Đọc trạng thái trước khi cập nhật để tránh log lặp khi PLAYER_READY đến nhiều lần
        const wasConnected = previewStore.connectionStatus === 'connected';
        previewStore.setConnectionStatus('connected');
        if (!wasConnected) {
          previewStore.appendConsoleLog('info', 'Player connected');
        }

        // 1. Flush pendingProgram or fallback to getProgramPayload
        const programToSend =
          previewStore.pendingProgram || this.options.getProgramPayload?.() || null;
        if (programToSend && target) {
          target.postMessage(
            {
              type: 'HOT_RELOAD_PROGRAM',
              payload: programToSend,
            },
            this.options.previewOrigin,
          );
        }
        previewStore.clearPendingProgram();

        // 2. Flush pending variable overrides if any
        const overrides = previewStore.pendingVariableOverrides;
        const entries = Object.entries(overrides);
        if (entries.length > 0) {
          if (target) {
            for (const [name, value] of entries) {
              target.postMessage(
                {
                  type: 'SET_VM_VARIABLE',
                  name,
                  value,
                },
                this.options.previewOrigin,
              );
            }
            previewStore.appendConsoleLog('info', `Applied ${entries.length} queued variable(s)`);
          }
          previewStore.clearVariableOverrides();
        }
        break;
      }

      case 'GET_ASSET_BLOB':
      case 'ASSET_BLOB_REQUEST': {
        const assetId = data.assetId;
        const requestId = data.requestId;

        if (typeof assetId !== 'string') {
          return;
        }

        const target = this.options.targetWindow();
        if (!target) return;

        const projectId = this.options.getProjectId?.();
        if (!this.options.repository || !projectId) {
          const errorResponse: AssetBlobResponsePayload = {
            type: 'ASSET_BLOB_RESPONSE',
            assetId,
            error: 'NOT_FOUND',
          };
          if (requestId !== undefined) {
            errorResponse.requestId = requestId;
          }
          target.postMessage(errorResponse, this.options.previewOrigin);
          return;
        }

        try {
          const blob = await this.options.repository.getAssetBlob(projectId, assetId);
          if (!blob) {
            const notFoundResponse: AssetBlobResponsePayload = {
              type: 'ASSET_BLOB_RESPONSE',
              assetId,
              error: 'NOT_FOUND',
            };
            if (requestId !== undefined) {
              notFoundResponse.requestId = requestId;
            }
            target.postMessage(notFoundResponse, this.options.previewOrigin);
            return;
          }

          const buffer = await blob.arrayBuffer();
          const successResponse: AssetBlobResponsePayload = {
            type: 'ASSET_BLOB_RESPONSE',
            assetId,
            mimeType: blob.type,
            buffer,
          };
          if (requestId !== undefined) {
            successResponse.requestId = requestId;
          }
          target.postMessage(successResponse, this.options.previewOrigin, [buffer]);
        } catch {
          const errorResponse: AssetBlobResponsePayload = {
            type: 'ASSET_BLOB_RESPONSE',
            assetId,
            error: 'READ_ERROR',
          };
          if (requestId !== undefined) {
            errorResponse.requestId = requestId;
          }
          target.postMessage(errorResponse, this.options.previewOrigin);
        }
        break;
      }

      case 'PREVIEW_STATE_UPDATE': {
        const rawVars: unknown = data.variables ?? data.vars;
        if (isRecord(rawVars)) {
          const rawLocals: unknown = data.localVariables;
          usePreviewStore
            .getState()
            .syncVariables(rawVars, isRecord(rawLocals) ? rawLocals : undefined);
        }
        break;
      }

      case 'ENGINE_DIAGNOSTIC': {
        const rawDiag: unknown = data.diagnostic;
        if (isValidEngineDiagnostic(rawDiag)) {
          useDiagnosticsStore.getState().addRuntimeDiagnostic(rawDiag);
          const level = mapDiagnosticSeverityToLogLevel(rawDiag.severity);
          usePreviewStore
            .getState()
            .appendConsoleLog(level, `${rawDiag.category}: ${rawDiag.message}`);
        }
        break;
      }
    }
  }

  public dispose(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (typeof window !== 'undefined' && this.messageListener) {
      window.removeEventListener('message', this.messageListener);
      this.messageListener = null;
    }
  }
}
