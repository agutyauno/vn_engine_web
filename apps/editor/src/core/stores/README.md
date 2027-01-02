# Core Stores

## Overview

Centralized state management stores built with Zustand. Manages active project data and auto-save timers (`projectStore`), responsive UI layout dimensions and modal visibility (`uiStore`), multi-source diagnostics and error counts (`diagnosticsStore`), and live preview connection and state overrides (`livePreviewStore`).

## Interface

- `useProjectStore`: Zustand store for project model, files, characters, assets, and dirty state
- `ProjectStoreState`: State and actions interface for projectStore (including `restoreDraftFiles`, `assetUsage`, `assetUsageStale`, `applyAssetUsage`, `renameAsset`, `renameSprite`, `deleteAsset`, `deleteSprite`, `deleteAssets`, `setAssetsCategory`, `clearProject`, `RenameAssetResult`, and `DeleteAssetsResult`)
- `useEditorUIStore`: Zustand store for layout panel dimensions, stage mode, active tabs, and modals
- `EditorUIStoreState`, `PendingNavigationTarget`, `StageMode`: State and actions interface for uiStore (including `previewStartMode`, `setPreviewStartMode`, `stageMode` `'code' | 'split' | 'route'`, `setStageMode`, `routePaneWidth`, and `setRoutePaneWidth`)
- `useToastStore`, `ToastState`, `Toast`, `ToastVariant` (`success | info | error`), `ToastAction`, `TOAST_AUTO_HIDE_MS` (4000), `TOAST_MAX_VISIBLE` (3): toast queue; `show({ variant, message, action? })` returns the id, a duplicate variant+message reuses the existing toast, non-error toasts auto-hide, error toasts stay until dismissed, the oldest toast is evicted past the limit
- `useSceneIndexStore`, `SceneIndexState`, `SceneIndexStatus` (`ready | stale | unavailable`): latest `SceneIndex` from the compiler; `apply(index, compiledFiles)` marks it `stale` when the project files changed since that compile, `markStale()` on edits, `reset()`
- `useRouteMapStore`, `RouteMapStoreState`, `RouteMapStatus` (`ready | stale | empty`), `RoutePin`, `initialRouteMapState`: compiled `RouteMap` and `RouteLayout`, `selectedScene`, ordered `pins` (`scene` / `edge`), `showPath` (default `true`), `fileFilter` (`'all'` or `fileId`), and `zoom` (default `0.9`); `apply(output)` accepts `Pick<CompileOutput, 'routeMap'>` and schedules layout via `createRouteLayoutQueue`, `select`, `togglePin`, `removePin`, `clearPins`, `setShowPath`, `setFileFilter`, `setZoom`, `reset()`
- `useDiagnosticsStore`: Zustand store for compiler, reconciliation, and runtime diagnostics
- `DiagnosticsStoreState`: State and actions interface for diagnosticsStore; `clearPlayerDiagnostics()` drops what the player reported in earlier runs and keeps the editor's own `E_STORAGE_SAVE`; `clearStorageDiagnostics()` drops those and is called by `projectStore` after every successful write of the open project (save, asset rename, asset delete), without notifying subscribers when there is none
- `usePreviewStore`: Zustand store for live preview playback, variables, and preview console logs
- `LivePreviewStoreState`, `HotReloadPayload`, `ConsoleLogLevel`, `ConsoleLogEntry`, `MAX_CONSOLE_LOGS`: State and actions interface for previewStore (with `fileId`, branding `title`, `titleSettings`, `startMode`, resolved `entryScene`, normalized `displaySettings` / `gameplaySettings`, `routeWaypoints`, `fileNames`, plus `consoleLogs`, `appendConsoleLog`, `clearConsoleLogs`, `resetPreviewSession`)

## Invariants

- `isDirty` in `useProjectStore` accurately tracks whether unsaved modifications exist in scripts or metadata.
- `updateFileContent` is a no-op when the new content equals the stored content: no `set`, no version bump, no dirty flag, no auto-save.
- `updateDisplaySettings` / `updateGameplaySettings` merge the patch over the project's current settings, or over `DEFAULT_PROJECT_DISPLAY_SETTINGS` / `DEFAULT_PROJECT_GAMEPLAY_SETTINGS` (copied) when the project has none.
- `saveProject` uses snapshot subtraction: on success a file ID is marked clean only if it was dirty at save start and the file object is still the one that was saved, so edits made during an in-flight save (to any file, including one already being saved) stay dirty. `isDirty` also stays `true` if the project object changed during the save (metadata, settings, assets), and a project loaded with `initProject`/`setProject` during the save keeps its fresh clean state and gets no `E_STORAGE_SAVE` diagnostic if that save fails (the error toast is still shown).
- `restoreDraftFiles` replaces `project.files` with shallow-copied draft files, bumps `updatedAt`, marks `isDirty: true`, and computes `dirtyFileIds` via `changedDraftFileIds` without scheduling auto-save or calling `ProjectRepository`.
- `assetUsage` and `assetUsageStale` in `useProjectStore`: `initProject` and `setProject` reset `assetUsage: null` and `assetUsageStale: true`; any file-mutating action (`updateFileContent`, `createFile`, `renameFile`, `deleteFile`, `restoreDraftFiles`) immediately sets `assetUsageStale: true`; `applyAssetUsage(null, compiledFiles)` retains the previous `assetUsage` with `assetUsageStale: true`, while a non-null index updates `assetUsage` and sets `assetUsageStale = (project.files !== compiledFiles)`.
- `renameAsset` / `renameSprite`: Rejects missing project/asset/sprite (`not_found`), null or stale usage index (`stale_index`), and invalid IDs via `validateAssetId`. Rewrites script references from `exactById` / `bySprite` locations via `applyScriptTextEdits`, updates `assets` and `titleSettings`, and persists via `saveProjectWithAssetRenames` when a repository is active (returning `storage_error` without mutating store on failure; guarding against `projectLoadGeneration` changes and merging concurrent edits over unchanged files while preserving `isDirty: true` and `dirtyFileIds`, or marking clean + `assetUsageStale: true` when no concurrent change occurred), or marks `isDirty: true` and `assetUsageStale: true` without a repository.
- `deleteAsset(id)`, `deleteSprite(name)` (all sprite assets whose `parseAssetId(id).sprite === name`) and `deleteAssets(ids)` share one path: remove the files, the metadata and the `titleSettings` references (dropping `titleSettings` if no roles remain) and save the project through `saveProjectWithAssetDeletions`. Scripts are not changed, unknown ids are ignored, and nothing is written when no id is left.
  - Deletes run one at a time; each picks its ids from the store once the previous one has finished, even if that one failed.
  - The pending auto-save is stopped before writing, so it cannot write the old asset list back. It is scheduled again after a failure only if it was pending, the same project is open, auto-save is still on and no newer timer exists.
  - Success: `isDirty: false` and empty `dirtyFileIds`, or `isDirty: true` with the assets removed from the latest project when it was edited meanwhile. Failure: store unchanged, `storage_error`. Project closed or switched meanwhile: store and timer untouched, `project_changed`. Without a repository only the store changes, with `isDirty: true`.
  - A manual save during the write can put the old asset list back in storage, so callers must call `saveProject` after `{ ok: true }`, even when `isDirty` is `false`.
- `setAssetsCategory(ids, category)`: Sets `category` on the given assets in one `set` with `isDirty: true`, without validation (the UI validates); unknown ids are ignored.
- `clearProject()`: Cancels the auto-save timer, increments `projectLoadGeneration`, and resets store state to `initialProjectState`.
- `initProject`, `setProject` and `clearProject` call `useDiagnosticsStore.getState().clearDiagnostics()` so diagnostics from the previous project are dropped; `initProject` and `clearProject` also call `useRouteMapStore.getState().reset()` so route map state, pins, and selection are cleared when opening or closing a project.
- `useRouteMapStore.apply(output)` and `reset()`: when `output.routeMap` is present, clears the internal compile-error flag; if `routeStructureKey` matches the current `map` (with a non-null `layout`), cancels the layout queue and synchronously replaces `map` while preserving the `layout` object reference with `status: 'ready'`, reconciling `pins` (preserving order and showing an `info` toast `"N pinned step(s) removed because the script changed."` via `useToastStore` if `N > 0`) and `selectedScene`; otherwise requests layout via `routeLayoutQueue` without modifying store state until `onReady` commits `map`, `layout`, `status` (`'stale'` if a subsequent compile lacked `routeMap`, otherwise `'ready'`), and reconciled `pins`/`selectedScene` (read at commit time) in one update. When `output.routeMap` is absent, sets the internal compile-error flag and updates `status` to `'stale'` if a map exists (otherwise `'empty'`) without cancelling the queue. On layout error, logs `console.error('[route map] Failed to lay out the route map:', error)` and updates `status` to `'stale'`/`'empty'`. `reset()` cancels the queue, clears the compile-error flag, and restores `initialRouteMapState`.
- Navigation panel and preview panel widths are clamped to composite window bounds (`getMaxCombinedWidth`).
- Layout dimensions (`navWidth`, `previewWidth`, `drawerHeight`, `routePaneWidth` min `320` / default `480`), `stageMode` (default `'code'`), sidebar collapse state, and last selected asset category are persisted to `localStorage`; invalid persisted values fall back to defaults.
- `previewStartMode` defaults to `'scene'` and is kept in transient store state without reset on dimension changes.
- `consoleLogs` in `usePreviewStore` retains at most `MAX_CONSOLE_LOGS` (500) newest entries with generated unique `id` and `timestamp`; `resetPreviewSession` restores `initialPreviewState` with fresh empty objects/arrays.

## Side Effects

- Sets and clears debounced auto-save timers (`setTimeout`).
- Reads and writes to `localStorage` (`STORAGE_KEY`, `ASSET_CATEGORY_STORAGE_KEY`).
- Invokes `ProjectRepository` for project and asset blob persistence.
- `appendConsoleLog` reads `Date.now()` to timestamp preview console entries.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
