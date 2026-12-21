# Core Services

## Overview

Core application services powering compilation, sandboxed runtime communication, asset usage indexing, compiler diagnostic mapping, Monaco editor marker synchronization, and VNS language context provision.

## Interface

- `CompilerService`: Web Worker and synchronous fallback DSL compilation coordinator with sequence guards and a watchdog timer (10000ms for the first compile on a newly created worker, 2000ms for subsequent compiles) (`compile`, `terminate`, `getLatestRequestId`)
- `CompilerWorkerRequest`, `CompilerWorkerResponse`: Message contracts for worker compilation (`options.entryScene?: string`, `assetReferences?: AssetReference[]`, `routeMap?: RouteMap`, `routeLayout?: RouteLayout`)
- `CompileExecutionOptions`, `CompileOutput`: Public compilation interfaces (`entryScene?: string`, `assetReferences?: AssetReference[]`, `routeMap?: RouteMap`, `routeLayout?: RouteLayout`)
- `toEngineDiagnostics(result: CompileResult, requestId: number): EngineDiagnostic[]` (`compilerDiagnostics.ts`): Shared compiler diagnostic and quick-fix mapper (`W_ASSET_MISSING` → `create_asset` with inferred category, `E_ASSET_WRONG_CATEGORY` → no quick-fix, other diagnostics with `targetId` → `define_variable`)
- `buildAssetUsageIndex(refs: readonly AssetReference[], assets, titleSettings?): AssetUsageIndex` (`assetUsage.ts`): Builds `exactById`, `resolvedById`, `bySprite`, and `unused` from the latest compiler `assetReferences`
- `applyScriptTextEdits(files, edits): ScriptFile[]`, `ScriptTextEdit` (`assetRename.ts`): Pure helper applying line/col script text edits in reverse order (descending line, then column) while preserving each line's exact ending (`\r\n` or `\n`), bumping `version` on modified files, and keeping untouched file objects by reference
- `commitCompileOutput(project: Project, output: CompileOutput): void` (`compileOutput.ts`): Commits compiler diagnostics (with `[]` reconciliation slice), updated `AssetUsageIndex`, `SceneIndex`, and `RouteMap`/`RouteLayout` (`useRouteMapStore.getState().apply(output)`) to stores if `project.id` matches the currently open project; shared by `useCompilerPipeline`, Play, and Export
- `PreviewBridge` (asset requests are answered for `getProjectId()` only, `NOT_FOUND` without an open project): Bidirectional `postMessage` bridge between Editor and the pop-out player window (`probeReady`, `hotReload`, `sendVariable`, `handleMessage`, `dispose`, `buildPreviewUrl`, `resolvePreviewUrl`, `isAllowedPreviewOrigin`); records connection, variable injection/queuing, watchdog timeout, and `ENGINE_DIAGNOSTIC` events to `usePreviewStore.consoleLogs`
- `EditorDiagnostic`, `DiagnosticSeverity`, `DiagnosticCategory` (`reconciliation.ts`): Diagnostic type contracts shared by editor quick-fixes, diagnostics drawer, and Monaco markers
- `resolveQuickFixActions`, `calculateVariableInsertion`, `QuickFixContext`, `QuickFixAction`, `VariableInsertionResult` (`quickFixService.ts`): Resolves Monaco and Problems drawer quick-fix actions (`Import '<id>'…` for `create_asset` passing `[targetId, category]` or `[targetId]`, ID-based typo suggestions, variable declarations)
- `syncMonacoMarkers(options: MonacoMarkerSyncOptions): void`: Synchronizes diagnostics into Monaco editor markers
- `extractScenesFromFile(fileName: string, content: string): SceneItem[]`: AST/regex scene and subscene extractor
- `createVnsProjectContext(getProject: () => Project | null, fallback?: Project): VnsProjectContext`: Dynamic project context provider for Monaco language features
- `buildHotReloadPayload(project: Project, program: Instruction[], extra?: HotReloadPayloadExtra): HotReloadPayload`: Constructs preview hot reload payload preserving branding settings without undefined keys
- `resolveEntrySceneName(project: Pick<Project, 'entryScene' | 'files'>, program: Instruction[]): string | undefined`: Moved to `../utils/entryScene` and re-exported by `publishedBundle.ts` for existing callers; resolves entry scene name against compiled program or first declared scene in matching VNS file
- `buildPublishedGameZip(options: BuildPublishedGameZipOptions): Promise<BuildPublishedGameZipResult>`: Generates the published ZIP: `project.json`, hashed asset files in `game-assets/` (`GAME_ASSETS_DIR`) and, when `runtimeFiles` is given, the runtime player (`index.html` with the published marker, `assets/`) plus `README.txt`. The result reports `includesRuntime` and itch.io `limitWarnings`.
- `runtimePackage.ts`: `loadRuntimeFiles({ fetchFn, baseUrl })` reads `public/runtime/manifest.json` and every listed file (`ok` / `missing` / `error`), `parseRuntimeManifest`, `injectPublishedMarker`, `checkPublishedPackageLimits` with `ITCH_HTML5_LIMITS` (1000 files, 500 MB extracted, 200 MB per file, 240-character paths), `PUBLISHED_PACKAGE_README`.

- `projectBackup.ts`: `buildProjectBackup({ project, getAssetBlob })` writes `manifest.json`, `project.json` and content-addressed `assets/<sha256>` (warns by `asset.id` about missing files, keeps `http(s)`/`data:` URLs, never stores `blob:` URLs). It re-reads the finished archive with `parseProjectBackup` and throws, with the reason, instead of returning a backup that Import would refuse (blank title, over `limits`, ...). `parseProjectBackup(data, { newProjectId, existingTitles, limits? })` treats the file as untrusted: only those paths, `BACKUP_LIMITS` checked before inflating, size and SHA-256 verified per file, assets validated with `isCurrentAssetRef` (rejecting legacy assets with `'legacy_asset_format'` and `LegacyAssetFormatError` message), `Project` and `AssetRef` rebuilt from known keys only (`id`, `category`, `ext`, `storageUrl`, `sizeBytes`, optional `version`), new project identity and an "(imported)" title suffix, while `gameId` is kept from the file (or derived from the old `id` for earlier backups) so player saves still match. Returns `{ ok: false, error: BackupError, message }` instead of writing anything.
- `storagePersistence.ts`: `PersistenceStatus = 'persisted' | 'denied' | 'unsupported'`, `PersistableStorage` (optional `persisted` / `persist`), `getPersistentStorageStatus(storage?)` and `requestPersistentStorage(storage?)`. Without an argument both read `navigator.storage` at call time.
- `draftSnapshot.ts`: Pure emergency draft snapshot helpers: `DRAFT_SNAPSHOT_DEBOUNCE_MS` (`1000`), `buildDraftSnapshot(project, now?)`, `shouldOfferDraft(saved, snapshot)`, and `changedDraftFileIds(savedFiles, draftFiles)`.

- `sceneIndex.ts`: `buildSceneIndex(ast: ProgramAST): SceneIndex` lists scenes (`SceneEntry`: `name`, `displayName`, `isLocal`, `fileId`, `line`) and jump/call targets (`SceneReference`); used by Scene Outline, the Entry label and Safe Delete script
- `routeLayout.ts`: `RouteLayoutBox`, `RouteLayout`, `layoutRouteMap(map: RouteMap): RouteLayout`, `routeStructureKey(map: RouteMap): string` — pure deterministic orthogonal layout of `RouteMap` clusters (grouped by `fileId`, entry file first, then BFS discovery order, unreachable-only files last), BFS-depth rows compressed per cluster with 2-pass barycenter horizontal ordering and max-4-per-row unreachable tail, adjacent-row same-cluster downward routing and right-lane routing for all other edges, and structural cache key (`entryScene`, node `name`/`fileId`, edge `id`)
- `routeOutput.ts`: `RouteLayoutCache`, `RouteOutputResult`, `buildRouteOutput(program, files, entryScene, previousCache)`, `tryBuildRouteOutput(program, files, entryScene, previousCache)` — shared helper used by `compiler.worker.ts` and `CompilerService.compileSync` (via `tryBuildRouteOutput`) to resolve `entryScene` via `resolveEntrySceneName`, build `RouteMap` via `buildRouteMap`, and compute or reuse `RouteLayout` when `routeStructureKey(routeMap)` matches; `tryBuildRouteOutput` catches any throw, logs `console.error('[route map] Failed to build the route map:', error)`, and returns `null` without modifying the cache

## Invariants

- `CompilerService` sequence guard discards responses with `requestId < latestRequestId` to prevent race conditions.
- Both `compiler.worker.ts` (module-level cache) and `CompilerService.compileSync` (instance-level cache) populate `routeMap` and `routeLayout` via `tryBuildRouteOutput` only when compilation succeeds with bytecode (omitting both fields on failure or if `tryBuildRouteOutput` returns `null`, while keeping `success: true` and the previous layout cache intact on route map errors), and reuse the previous `RouteLayout` object reference when `routeStructureKey(routeMap)` is unchanged.
- `CompilerService` enforces a watchdog timer (10000ms for the first compilation sent to a newly created worker, 2000ms for subsequent compilations on the same worker) terminating the worker if unresponsive.
- `PreviewBridge` accepts a message only when `event.origin` equals the configured `previewOrigin` exactly, and posts every message to that origin. `'*'` matches nothing, and there is no extra allowlist (not the editor's own origin, not `localhost`/`127.0.0.1`). `event.source` is not checked, so `PLAYER_READY` can still reconnect through it when `targetWindow()` is null.
- `resolvePreviewUrl(import.meta.env.VITE_PREVIEW_URL)` returns `{ url, origin }`: `DEFAULT_PREVIEW_URL` (`http://localhost:3000`) when unset or blank; a value that is not an http(s) URL logs `console.warn` and also falls back to the default.
- `buildHotReloadPayload` omits `titleSettings`, `startMode`, and `restart` when undefined (Play/F5 passes `restart: true`; "Run this line" and automatic compilation omit it so runtime state is not reset).
- When disconnected, `PreviewBridge.hotReload()` preserves navigation fields (`restart`, `startMode`, `line`, `fileId`, `scene`, `preserveState`) from `pendingProgram` if the incoming payload has none of `restart`/`startMode`/`line`/`scene`; a payload with navigation fields replaces `pendingProgram` as-is.
- `buildHotReloadPayload` adds `entryScene` (resolved with `resolveEntrySceneName`: an entry file becomes the first scene declared in it) on every hot reload, and omits it when the project has no entry or it cannot be resolved.
- `buildPublishedGameZip` preserves remote HTTP/HTTPS assets without fetching blobs; packages local blobs into `game-assets/<sha256-16>.<ext>` (resolving `<ext>` from `asset.ext` when matching `^[a-z0-9]{1,5}$`, falling back to MIME map, then `bin`) with content-hash deduplication; omits missing blobs with warnings naming `asset.id`; preserves `data:` URLs.
- `buildPublishedGameZip` sets `bundle.projectId` to `resolveGameId(project)`.
- `buildHotReloadPayload` and `buildPublishedGameZip` copy `author` and `gameVersion` next to `title` when the project has them (no key otherwise); `titleSettings.credits` travels inside `titleSettings`. `parseProjectBackup` reads all three as optional strings and rejects a non-string value as `invalid_project`.
- `buildHotReloadPayload` and `buildPublishedGameZip` always attach `displaySettings` and `gameplaySettings` normalized with `normalizeDisplaySettings` / `normalizeGameplaySettings` (fresh copies, §4 defaults when the project has none), so the player always receives canonical units.
- `buildPublishedGameZip` omits `entryScene` if unresolvable and omits `titleSettings` if absent from project.
- Runtime manifest is untrusted: every path must be relative POSIX made of `[A-Za-z0-9._-]` segments (no `.`/`..`, `\`, `:`, empty segments), unique, must include `index.html`, and must not touch the reserved paths `project.json`, `README.txt`, `manifest.json`, `game-assets/`. Any bad entry rejects the whole manifest (`error`), so nothing is exported. A missing manifest (404, network error, or the dev server's `text/html` fallback) is `missing`, and the caller exports a game-only ZIP.
- `buildPublishedGameZip` throws if `runtimeFiles` lacks `index.html` or uses a reserved path. Limit warnings never block the export.
- `getPersistentStorageStatus` only calls `persisted()` and never `persist()`, so it never prompts. `requestPersistentStorage` calls `persisted()` first and `persist()` only when not yet persisted (`'persisted'` when granted, `'denied'` otherwise).
- Neither storage persistence function throws: no `navigator`/`navigator.storage`, a missing method or a rejected promise all resolve to `'unsupported'`.
- `buildDraftSnapshot` copies `project.files` element-by-element (`{ ...f }`) and falls back `projectUpdatedAt` to `now` when `project.updatedAt` is absent.
- `shouldOfferDraft` returns `true` only when `snapshot.projectId === saved.id`, `snapshot.projectUpdatedAt > (saved.updatedAt ?? 0)`, and the file sets differ by `id`, `name`, or `content` (ignoring array order, `version`, and `order`).
- `changedDraftFileIds` returns IDs of files in `draftFiles` that are new or have different `name` or `content` compared to `savedFiles`.
- `layoutRouteMap` is pure and deterministic without mutating `map`: clusters are left-aligned and stacked vertically without overlap, every node (`190x60`) sits inside its file cluster without overlap, and every edge is an orthogonal polyline starting/ending on source/target node borders without entering any node's interior or having self-overlapping segments. `routeStructureKey` ignores `line` and `label` so dialogue/blank-line edits reuse the cached layout.

## Side Effects

- Spawns and terminates dedicated browser Web Workers (`compiler.worker.ts`).
- Sends and receives `window.postMessage` events across origins.
- Interacts with `useDiagnosticsStore` and `usePreviewStore` (including appending preview console logs on `sendVariable`, `PLAYER_READY`, watchdog expiry, and `ENGINE_DIAGNOSTIC`).
- Mutates Monaco editor model markers via `monaco.editor.setModelMarkers`.
- `requestPersistentStorage` may call `navigator.storage.persist()`, which can show a browser permission prompt.
- `draftSnapshot.ts` is pure and performs no I/O or store mutations.
- `routeLayout.ts` is pure (no DOM, React, I/O, or store mutations) so it can run inside `compiler.worker.ts`.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
