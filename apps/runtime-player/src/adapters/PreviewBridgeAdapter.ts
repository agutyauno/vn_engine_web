// ============================================================================
// PREVIEW BRIDGE ADAPTER (SAD §3.3, §3.6)
// Cầu nối giao tiếp postMessage giữa Web Studio Editor và Runtime Player Sandbox
// Throttling 60ms cho State Updates, Origin Sanitization & Diagnostic Forwarding
// ============================================================================

import type {
  Instruction,
  EngineDiagnostic,
  AssetRef,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectTitleSettings,
  RouteWaypoint,
} from '@vn-engine/shared-types';
import { sanitizeProjectDisplay, sanitizeProjectGameplay } from './projectSettings';

/** Origin mặc định của editor khi chạy dev (`pnpm dev:editor`). */
export const DEFAULT_EDITOR_ORIGIN = 'http://localhost:3001';

/**
 * Lấy origin của editor từ `VITE_EDITOR_ORIGIN` (chấp nhận URL đầy đủ, chỉ giữ origin).
 * Trống thì dùng mặc định; không phải URL http(s) thì cảnh báo và dùng mặc định.
 */
export function resolveEditorOrigin(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  if (!value) {
    return DEFAULT_EDITOR_ORIGIN;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // rơi xuống cảnh báo bên dưới
  }
  console.warn(
    `[PreviewBridge] VITE_EDITOR_ORIGIN "${value}" is not a valid http(s) URL; using ${DEFAULT_EDITOR_ORIGIN}.`,
  );
  return DEFAULT_EDITOR_ORIGIN;
}

/** Chỉ chấp nhận đúng origin editor đã cấu hình; `'*'` không khớp với origin nào. */
export function isAllowedEditorOrigin(origin: string, editorOrigin: string): boolean {
  return editorOrigin !== '*' && origin === editorOrigin;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Chỉ giữ các cặp chuỗi từ map tên file; không phải object thường thì bỏ qua. */
function sanitizeFileNames(raw: unknown): Record<string, string> | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return Object.fromEntries(entries);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Chỉ nhận mảng `RouteWaypoint` hợp lệ (AC-19); sai bất kỳ phần tử nào thì bỏ cả mảng. */
function sanitizeRouteWaypoints(raw: unknown): RouteWaypoint[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const items: readonly unknown[] = raw;
  const result: RouteWaypoint[] = [];
  for (const item of items) {
    if (!isPlainRecord(item)) {
      return undefined;
    }
    const instructionIndex = Object.prototype.hasOwnProperty.call(item, 'instructionIndex')
      ? item['instructionIndex']
      : undefined;
    if (!isNonNegativeInt(instructionIndex)) {
      return undefined;
    }
    const optionIndex = Object.prototype.hasOwnProperty.call(item, 'optionIndex')
      ? item['optionIndex']
      : undefined;
    if (optionIndex !== undefined && !isNonNegativeInt(optionIndex)) {
      return undefined;
    }
    result.push(
      optionIndex !== undefined ? { instructionIndex, optionIndex } : { instructionIndex },
    );
  }
  return result;
}

export interface HotReloadOptions {
  scene?: string;
  line?: number;
  /** ID file kịch bản cho đích `line`. */
  fileId?: string;
  /** Tên file theo id, chỉ để hiển thị trong hộp lỗi. */
  fileNames?: Record<string, string>;
  /** Các điểm dừng cần đi qua theo thứ tự khi chạy tới đích. */
  routeWaypoints?: RouteWaypoint[];
  preserveState?: boolean;
  restart?: boolean;
  projectId?: string;
  assets?: AssetRef[];
  title?: string;
  titleSettings?: ProjectTitleSettings;
  /** Tác giả (ProjectMetadata.author), chỉ nhận chuỗi. */
  author?: string;
  /** Phiên bản game (ProjectMetadata.gameVersion), chỉ nhận chuỗi. */
  gameVersion?: string;
  startMode?: 'title' | 'scene';
  entryScene?: string;
  /** Đã sanitize theo §4 (TASK-APPLY-SETTINGS AC-10). */
  displaySettings?: ProjectDisplaySettings;
  /** Đã sanitize theo §4 (TASK-APPLY-SETTINGS AC-10). */
  gameplaySettings?: ProjectGameplaySettings;
}

export interface PreviewBridgeOptions {
  targetWindow?: () => Window | null;
  /** Origin của editor; mặc định `DEFAULT_EDITOR_ORIGIN`. */
  editorOrigin?: string;
  onHotReload?: (program: Instruction[], options?: HotReloadOptions) => void | Promise<void>;
  onSetVariable?: (name: string, value: unknown) => void;
}

export class PreviewBridgeAdapter {
  private options: PreviewBridgeOptions;
  private editorOrigin: string;
  private connected = false;
  private activeHotReloadCount = 0;
  private queuedVariables: Array<{ name: string; value: unknown }> = [];
  private throttleTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingVariables: Record<string, unknown> | null = null;
  private pendingLocalVariables: Record<string, unknown> | undefined = undefined;
  private messageListener: ((event: MessageEvent) => void) | null = null;
  private pendingBlobRequests = new Map<
    string,
    {
      resolve: (blob: Blob | null) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(options?: PreviewBridgeOptions) {
    this.options = options ?? {};
    this.editorOrigin = this.options.editorOrigin ?? DEFAULT_EDITOR_ORIGIN;
  }

  public init(): void {
    this.messageListener = (event: MessageEvent) => {
      this.handleMessage(event);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.messageListener);
    }

    this.postToEditor({
      type: 'PLAYER_READY',
      capabilities: {
        liveReload: true,
        variableWatch: true,
      },
    });
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public handleMessage(event: MessageEvent): void {
    if (!isAllowedEditorOrigin(event.origin, this.editorOrigin)) {
      return;
    }

    const data = event.data;
    if (!data || typeof data !== 'object') {
      return;
    }

    switch (data.type) {
      case 'QUERY_READY': {
        this.postToEditor({
          type: 'PLAYER_READY',
          capabilities: {
            liveReload: true,
            variableWatch: true,
          },
        });
        break;
      }
      case 'PLAYER_READY_ACK': {
        this.connected = true;
        break;
      }
      case 'HOT_RELOAD_PROGRAM': {
        const payload = data.payload ?? data;
        const program = (payload?.program ?? data.program) as Instruction[] | undefined;
        const scene = (payload?.scene ?? data.scene) as string | undefined;
        const line = (payload?.line ?? data.line) as number | undefined;
        const rawFileId = payload?.fileId ?? data.fileId;
        const fileId = typeof rawFileId === 'string' ? rawFileId : undefined;
        const fileNames = sanitizeFileNames(payload?.fileNames ?? data.fileNames);
        const routeWaypoints = sanitizeRouteWaypoints(
          payload?.routeWaypoints ?? data.routeWaypoints,
        );
        const preserveState = (payload?.preserveState ?? data.preserveState) as boolean | undefined;
        const rawRestart = payload?.restart ?? data.restart;
        const restart = typeof rawRestart === 'boolean' ? rawRestart : undefined;
        const projectId = (payload?.projectId ?? data.projectId) as string | undefined;
        const assets = (payload?.assets ?? data.assets) as AssetRef[] | undefined;
        const title = (payload?.title ?? data.title) as string | undefined;
        const titleSettings = (payload?.titleSettings ?? data.titleSettings) as
          ProjectTitleSettings | undefined;
        const rawAuthor = payload?.author ?? data.author;
        const author = typeof rawAuthor === 'string' ? rawAuthor : undefined;
        const rawGameVersion = payload?.gameVersion ?? data.gameVersion;
        const gameVersion = typeof rawGameVersion === 'string' ? rawGameVersion : undefined;
        const startMode = (payload?.startMode ?? data.startMode) as 'title' | 'scene' | undefined;

        const rawEntryScene = payload?.entryScene ?? data.entryScene;
        const entryScene =
          typeof rawEntryScene === 'string' && rawEntryScene !== '' ? rawEntryScene : undefined;
        const displaySettings = sanitizeProjectDisplay(
          payload?.displaySettings ?? data.displaySettings,
        );
        const gameplaySettings = sanitizeProjectGameplay(
          payload?.gameplaySettings ?? data.gameplaySettings,
        );

        if (program && this.options.onHotReload) {
          const opts: HotReloadOptions = {};
          if (scene !== undefined) opts.scene = scene;
          if (line !== undefined) opts.line = line;
          if (fileId !== undefined) opts.fileId = fileId;
          if (fileNames !== undefined) opts.fileNames = fileNames;
          if (routeWaypoints !== undefined) opts.routeWaypoints = routeWaypoints;
          if (preserveState !== undefined) opts.preserveState = preserveState;
          if (restart !== undefined) opts.restart = restart;
          if (projectId !== undefined) opts.projectId = projectId;
          if (assets !== undefined) opts.assets = assets;
          if (title !== undefined) opts.title = title;
          if (titleSettings !== undefined) opts.titleSettings = titleSettings;
          if (author !== undefined) opts.author = author;
          if (gameVersion !== undefined) opts.gameVersion = gameVersion;
          if (startMode !== undefined) opts.startMode = startMode;
          if (entryScene !== undefined) opts.entryScene = entryScene;
          if (displaySettings !== undefined) opts.displaySettings = displaySettings;
          if (gameplaySettings !== undefined) opts.gameplaySettings = gameplaySettings;

          const reloadOpts = Object.keys(opts).length > 0 ? opts : undefined;
          this.activeHotReloadCount++;
          let reloadResult: void | Promise<void> = undefined;
          try {
            reloadResult = this.options.onHotReload(program, reloadOpts);
          } catch (err) {
            console.error('[PreviewBridge] Hot reload failed synchronously:', err);
          }
          Promise.resolve(reloadResult)
            .catch((err: unknown) => {
              console.error('[PreviewBridge] Hot reload failed:', err);
            })
            .finally(() => {
              this.finishHotReload();
            });
        }
        break;
      }
      case 'SET_VM_VARIABLE': {
        if (typeof data.name === 'string') {
          if (this.activeHotReloadCount > 0) {
            this.queuedVariables.push({ name: data.name, value: data.value });
          } else {
            this.options.onSetVariable?.(data.name, data.value);
          }
        }
        break;
      }
      case 'ASSET_BLOB_RESPONSE': {
        const requestId = data.requestId;
        if (typeof requestId === 'string' && this.pendingBlobRequests.has(requestId)) {
          const entry = this.pendingBlobRequests.get(requestId)!;
          clearTimeout(entry.timer);
          this.pendingBlobRequests.delete(requestId);

          if (data.error || !data.buffer) {
            entry.resolve(null);
          } else {
            const blob = new Blob([data.buffer], {
              type: data.mimeType || 'application/octet-stream',
            });
            entry.resolve(blob);
          }
        }
        break;
      }
      default:
        break;
    }
  }

  private finishHotReload(): void {
    this.activeHotReloadCount = Math.max(0, this.activeHotReloadCount - 1);
    if (this.activeHotReloadCount === 0 && this.queuedVariables.length > 0) {
      const queued = this.queuedVariables;
      this.queuedVariables = [];
      for (const entry of queued) {
        this.options.onSetVariable?.(entry.name, entry.value);
      }
    }
  }

  public sendStateUpdate(
    variables: Record<string, unknown>,
    localVariables?: Record<string, unknown>,
  ): void {
    this.pendingVariables = {
      ...this.pendingVariables,
      ...variables,
    };
    this.pendingLocalVariables = localVariables !== undefined ? { ...localVariables } : undefined;

    if (!this.throttleTimer) {
      this.throttleTimer = setTimeout(() => {
        const vars = this.pendingVariables;
        const localVars = this.pendingLocalVariables;
        this.pendingVariables = null;
        this.pendingLocalVariables = undefined;
        this.throttleTimer = null;
        if (vars) {
          const message: {
            type: 'PREVIEW_STATE_UPDATE';
            variables: Record<string, unknown>;
            localVariables?: Record<string, unknown>;
          } = {
            type: 'PREVIEW_STATE_UPDATE',
            variables: vars,
          };
          if (localVars !== undefined) {
            message.localVariables = localVars;
          }
          this.postToEditor(message);
        }
      }, 60);
    }
  }

  public sendDiagnostic(diagnostic: EngineDiagnostic): void {
    this.postToEditor({
      type: 'ENGINE_DIAGNOSTIC',
      diagnostic,
    });
  }

  public requestAssetBlob(assetId: string, timeoutMs = 5000): Promise<Blob | null> {
    return new Promise(resolve => {
      const requestId = 'blob_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
      const timer = setTimeout(() => {
        this.pendingBlobRequests.delete(requestId);
        resolve(null);
      }, timeoutMs);

      this.pendingBlobRequests.set(requestId, { resolve, timer });

      this.postToEditor({
        type: 'ASSET_BLOB_REQUEST',
        assetId,
        requestId,
      });
    });
  }

  private postToEditor(message: unknown): void {
    const targetWin = this.options.targetWindow
      ? this.options.targetWindow()
      : typeof window !== 'undefined'
        ? window.parent !== window
          ? window.parent
          : window.opener
        : null;

    targetWin?.postMessage(message, this.editorOrigin);
  }

  public dispose(): void {
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
    }
    this.pendingVariables = null;
    this.pendingLocalVariables = undefined;

    for (const entry of this.pendingBlobRequests.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingBlobRequests.clear();

    if (this.messageListener && typeof window !== 'undefined') {
      window.removeEventListener('message', this.messageListener);
      this.messageListener = null;
    }
  }
}

export interface AssetBlobBridge {
  requestAssetBlob(assetId: string): Promise<Blob | null>;
}

function buildLocalBlobPrefix(currentOrigin: string): string {
  if (!currentOrigin) return '';
  return currentOrigin.startsWith('blob:') ? currentOrigin : 'blob:' + currentOrigin;
}

function isForeignBlobUrl(url: string | undefined, localBlobPrefix: string): url is string {
  return (
    typeof url === 'string' &&
    url.startsWith('blob:') &&
    (!localBlobPrefix || !url.startsWith(localBlobPrefix))
  );
}

function makeAssetCacheKey(assetId: string, storageUrl: string): string {
  return JSON.stringify([assetId, storageUrl]);
}

async function fetchLocalBlobUrl(
  assetId: string,
  bridge: AssetBlobBridge,
  logContext: string,
): Promise<string | null> {
  try {
    const blob = await bridge.requestAssetBlob(assetId);
    if (blob) {
      return URL.createObjectURL(blob);
    }
  } catch (err) {
    console.warn(`[${logContext}] Failed to hydrate asset ${assetId}:`, err);
  }
  return null;
}

export async function hydrateForeignAssetBlobs(
  assets: AssetRef[],
  bridge: AssetBlobBridge,
  currentOrigin: string = typeof window !== 'undefined' ? window.location.origin : '',
): Promise<AssetRef[]> {
  if (!assets || assets.length === 0) return [];
  const localBlobPrefix = buildLocalBlobPrefix(currentOrigin);

  return Promise.all(
    assets.map(async asset => {
      if (isForeignBlobUrl(asset.storageUrl, localBlobPrefix)) {
        const localUrl = await fetchLocalBlobUrl(asset.id, bridge, 'hydrateForeignAssetBlobs');
        if (localUrl !== null) {
          return { ...asset, storageUrl: localUrl };
        }
      }
      return asset;
    }),
  );
}

/** Bộ nhớ đệm URL cục bộ cho asset blob từ origin khác, tự thu hồi URL không còn dùng. */
export class ForeignAssetBlobCache {
  private cache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string | null>>();
  private hydrateSeq = 0;

  public async hydrate(
    assets: AssetRef[],
    bridge: AssetBlobBridge,
    currentOrigin: string = typeof window !== 'undefined' ? window.location.origin : '',
  ): Promise<AssetRef[]> {
    const seq = ++this.hydrateSeq;
    const localBlobPrefix = buildLocalBlobPrefix(currentOrigin);
    const activeKeys = new Set<string>();

    const hydrated =
      !assets || assets.length === 0
        ? []
        : await Promise.all(
            assets.map(async asset => {
              const url = asset.storageUrl;
              if (!isForeignBlobUrl(url, localBlobPrefix)) {
                return asset;
              }

              const key = makeAssetCacheKey(asset.id, url);
              activeKeys.add(key);

              const cachedUrl = this.cache.get(key);
              if (cachedUrl !== undefined) {
                return { ...asset, storageUrl: cachedUrl };
              }

              let pending = this.inFlight.get(key);
              if (!pending) {
                const created = fetchLocalBlobUrl(asset.id, bridge, 'ForeignAssetBlobCache').then(
                  localUrl => {
                    if (localUrl !== null) {
                      this.cache.set(key, localUrl);
                    }
                    return localUrl;
                  },
                );
                this.inFlight.set(key, created);
                void created.finally(() => {
                  if (this.inFlight.get(key) === created) {
                    this.inFlight.delete(key);
                  }
                });
                pending = created;
              }

              const localUrl = await pending;
              if (localUrl !== null) {
                return { ...asset, storageUrl: localUrl };
              }
              return asset;
            }),
          );

    // Chỉ lần gọi mới nhất mới thu hồi các mục không còn trong danh sách asset của lượt đó.
    if (seq === this.hydrateSeq) {
      for (const [key, localUrl] of this.cache.entries()) {
        if (!activeKeys.has(key)) {
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(localUrl);
          }
          this.cache.delete(key);
        }
      }
    }

    return hydrated;
  }
}
