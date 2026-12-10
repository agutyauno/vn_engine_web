# Studio Workspace Components

## Overview

Core visual novel authoring studio workspace. Integrates the director workspace (header, collapsible sidetab with Scripts/Assets and Scene Outline, tab bar with breadcrumb, Monaco editor, bottom dock) comprising script file management, Monaco script editor, diagnostics & AST problems drawer, pop-out preview bridge, asset library, settings, and release export wizard.

## Interface

- `StudioWorkspacePage`: Top-level director workspace page coordinating stores and modals
- `StudioWorkspacePageProps`: Props interface (`projectId`, `repository`, `draftSnapshotRepository`, `initialProject`, `onBackToHub`, `onQuickPlay`, `onOpenSettings`, `onExport`)
- `StudioSidetab`: Collapsible left sidetab with Scripts/Assets tabs and counts, collapsing to a rail (`StudioSidetabProps`, `StudioTab = 'scripts' | 'assets'`); focus moves to the matching control across the expanded/collapsed instances
- `SceneOutline`: Resizable outline of the active file's scenes from `SceneIndex` (local scenes indented), jump to line and run-from-scene actions (`SceneOutlineProps`)
- `SafeDeleteScriptModal`: Delete-script confirmation listing scenes of the file referenced from other files (`SceneIndex`; Delete stays locked unless the index status is `ready`) (`SafeDeleteScriptModalProps`)
- `FileExplorerPane`: VNS file explorer pane with card selection, double-click inline rename, `...` Script actions menu, and right-click cursor context menu (`FileExplorerPaneProps`, `cleanChapterName`, `normalizeScriptName`, `validateFileName`, `generateDefaultScriptName`)
- `StudioHeader`: Top header with title editing, save status indicator, and quick actions (`StudioHeaderProps`, preview start mode toggle)
- `AssetLibraryPane`: Asset manager sidetab with search, category/unused filters, sort menu, Add menu (`btn-add-asset` with `aria-haspopup="menu"`: "Files…" `menu-add-files` opens `asset-file-input`, "Folder…" `menu-add-folder` opens the `webkitdirectory` input `asset-folder-input`, filtered by `filterFolderFiles`), folder drag and drop on the pane via `collectDroppedFiles` (an empty result opens nothing), quick-fix auto-picker trigger by `requestId` (guarded by `pickerOpened` across tab switches via `onQuickFixPickerOpened`), sticky audio preview, lightbox, expanded gallery modal, and edit/edit-sprite/rename/delete dialogs (`AssetLibraryPaneProps`, `assetUsage`, `assetUsageStale`, `quickFixAsset`, `onQuickFixPickerOpened`)
- `AssetLibraryView`: Shared categorized asset section and card view (sprite grouping with variant pills/AC-33 warning and Sprite actions menu, image cards and audio strips with `Asset actions` `...` menu for `Edit asset…` / `Rename…` / `Delete…` in both sidetab and Gallery, plus right-click context menu at cursor on all asset and sprite cards) used by both the sidetab and `AssetGalleryModal` (`AssetLibraryViewProps` incl. `onRenameAsset`; optional `selection = { selectedIds, onToggle(ids, selected) }` adds `Select <id>` checkboxes and a `Select sprite <name>` checkbox with mixed state per character card)
- `AssetGalleryModal`: Light-paper Expanded Asset Studio modal sharing `assetLibraryFilter` state with the sidetab, featuring category sidebar navigation, active filter chips/reset, and light-paper `AssetLibraryView` actions (`AssetGalleryModalProps` incl. `onRenameAsset`)
- `AssetImportDialog`: Batch asset import review dialog supporting inline category/ID/sprite-variant editing, first-row quick-fix `prefill`, duplicate/AC-33 checks, and discard confirmation (`AssetImportDialogProps`, `AssetImportItem`, `AssetImportPrefill`)
- `EditAssetModal`: Modal for editing an existing asset's category within its media group, replacing its source file, or launching Rename/Delete dialogs (`EditAssetModalProps`)
- `EditCharacterModal`: Modal for editing all variants of a sprite together (switching variants, AC-33 shadow warning callout, per-variant category/file replacement, nested Rename/Delete/Add variants dialogs) (`EditCharacterModalProps`, `SpriteVariantChange`)
- `RenameAssetDialog`: Dialog for renaming an asset, sprite, or variant with syntax/conflict/AC-33 validation, script reference impact preview, and stale-index blocking (`RenameAssetDialogProps`, `RenameTarget`)
- `AssetBulkActions.tsx`: `AssetBulkActionBar` (`asset-bulk-bar`: `<N> selected`, `btn-bulk-delete`, `btn-bulk-category` locked when images and audio are mixed, `btn-bulk-done`; optional `tone?: 'chrome' | 'paper'` defaulting to `'chrome'`), `BulkDeleteDialog` ("Delete <N> assets", "In use (<K>)" from `resolvedById` and title screen roles, waiting notice when `assetUsage` is null) and `BulkCategoryDialog` (same-group `<select>`, per-id `validateAssetId` errors block Apply), `CleanupUnusedDialog` ("Clean up unused assets": Unused assets by id, all ticked, `<K> of <N> selected`, "Delete <K> assets" locked at 0 or when usage is stale) and `getCleanupUnusedButtonState`. While the Unused filter is active the sidetab shows `unused-cleanup-row` (`<N> unused` + `btn-cleanup-unused`) and the Gallery shows the same button next to the "Unused only" chip; the button is locked with "No unused assets" or "Fix syntax errors to refresh asset usage". `AssetLibraryPane` owns the shared select mode (`btn-select-assets` in the sidetab and the Gallery header) and calls `onDeleteAssets` / `onChangeAssetsCategory`, which `StudioWorkspacePage` saves once.
- `SafeDeleteModal`: Dependency-aware asset and sprite deletion guard modal using `AssetUsageIndex` (`resolvedById`), clickable reference jumps, and non-blocking title screen role warnings (`SafeDeleteModalProps`, `DeleteTarget`)
- `EditorTabBar`: Multi-file tab bar with dirty indicators (`EditorTabBarProps`)
- `MonacoEditorContainer`: Monaco editor wrapper with VNS syntax highlighting and marker synchronization (`MonacoEditorContainerProps`)
- `DockDrawer`: Resizable bottom dock drawer with 3 tabs (`Problems`, `Watch`, `Console`) controlled via `activeTab`/`onSelectTab`, with count pills from `watchCount` and `logCount` (`DockDrawerProps`, `DrawerTab`)
- `DockProblemsTable`: Interactive diagnostics problems table with quick fixes (`DockProblemsTableProps`, `DiagnosticItem`). The SOURCE column shows `fileName`, or for diagnostics with only `fileId` (runtime errors from the player) the name returned by the optional `resolveFileName(fileId)` prop, falling back to the `fileId` itself. `StudioWorkspacePage` resolves it from the project's files.
- `RuntimeCheatInjector`, `ConsoleLogStream`: Variable injection panel (`onInjectVariable(name, value)`, Inject locked unless `connectionStatus === 'connected'`) and runtime log view with level filters (`aria-pressed`), mounted in the `Watch` and `Console` tabs of `DockDrawer` in `StudioWorkspacePage`
- `ProjectSettingsModal`: Project configuration modal on the shared `Modal` frame managing General (title, Author, Game Version), Branding (`titleSettings` incl. `credits`), Display, Editor, and Gameplay tabs; closing with unsaved changes opens a nested "Discard changes?" dialog; the form reloads only when the modal goes from closed to open (`ProjectSettingsModalProps`, `SettingsTab`). Tab bodies live in `ProjectSettingsPanels.tsx` (`GeneralSettingsPanel`, `BrandingSettingsPanel`, `DisplaySettingsPanel`, `EditorSettingsPanel`, `GameplaySettingsPanel`)
- `ExportWizardModal`: Release packaging modal for Web and backup formats (`ExportWizardModalProps`, `ExportTarget = 'web' | 'backup'`, supporting `errorMessage` alert, `noticeMessage` (`role="status"`, `data-testid="export-notice"`, one notice per line), `isExporting` pending state, and a missing-asset warning step: `missingAssets?: ReadonlyArray<ExportMissingAssetItem>` (`{ id, fileName?, line? }`) with `onConfirmMissingAssets` / `onCancelMissingAssets`; when non-empty the body shows `data-testid="export-missing-assets"` (`<N> missing asset(s)` counted by distinct id, one `export-missing-asset-row` per use) and the footer shows Cancel `btn-export-missing-cancel` and "Export Anyway" `btn-export-anyway`)
- `ColumnSplitter`: Resizable drag handle splitter for workspace panels (`ColumnSplitterProps`)
- `StickyAudioPlayer`: Audio preview bar shown at the bottom of the asset sidetab (`StickyAudioPlayerProps`)
- `UnsavedChangesModal`: Navigation guard modal preventing data loss (`UnsavedChangesModalProps`)
- `DraftRecoveryModal`: Recovery prompt modal for restoring or discarding an emergency script draft; with `draftFiles`/`savedFiles` it lists "Changed files (N)" marking `(new)` and `(deleted)` (`DraftRecoveryModalProps`)
- `ShortcutsHelpModal`: Keyboard shortcuts modal (`ShortcutsHelpModalProps`)
- `AssetSelectorModal`: Reusable modal for browsing and selecting assets (`AssetSelectorModalProps`)
- `AssetPickerField`: Form field for selecting and clearing an asset with thumbnail preview and missing-state fallback (`AssetPickerFieldProps`)

## Invariants

- `ProjectSettingsModal` refuses a blank project title: the Save button is disabled, the field is `aria-invalid` and an alert explains why.

- Scripts must end in `.vns` extension; forbidden filename characters (`\ / : * ? " < > |`) are rejected.
- The entry script (`resolveEntryFileId`: `main.vns` when `entryScene` is empty, else the file named or declaring `entryScene`) carries the Entry label and cannot be deleted.
- Assets referenced in script AST cannot be deleted without confirmation bypass or removing references.
- Assets referenced in `titleSettings` display a non-blocking warning (`safe-delete-title-warning`) indicating removal from title screen roles upon deletion.
- Navigation away from dirty workspace triggers unsaved changes modal guard.
- While `StudioWorkspacePage` is mounted, closing or reloading the tab with `isDirty` or `isSaving` shows the browser's "Leave site?" prompt (`useUnsavedChangesGuard`).
- When `draftSnapshotRepository` is provided, `StudioWorkspacePage` debounces emergency script drafts in Manual Save mode (`useDraftSnapshot`), checks for a newer differing draft after loading from `repository`, surfaces `DraftRecoveryModal`, and deletes stale or discarded drafts.
- Modals use `common/Modal` or `useModalDialog` (focus trap, Escape closes only the top-most modal and does nothing while `canClose` is false, focus returns to the opener, backdrop clicks do not close). Every modal must set `role="dialog"`, `aria-modal="true"`, and `aria-labelledby`, as Studio shortcuts (`useKeyboardShortcuts` and `DockDrawer`'s `Ctrl+\`` handler) rely on `[aria-modal="true"]`to detect open modals;`StudioWorkspacePage`no longer passes`enabled`based on`pendingDraft`.
- `StudioWorkspacePage` `handleSaveSettings` writes the updated project to the store with `isDirty: true` and saves through `saveProject(repository)` so failed saves keep dirty state, `dirtyFileIds`, and diagnostics (`E_STORAGE_SAVE`), while successful saves clear dirty state and delete any draft.
- `DraftRecoveryModal` focuses its dialog element when opened, traps focus within its buttons, and ignores Escape (the user must choose Discard or Restore).
- `MonacoEditorContainer` initializes the editor with the latest `file` content via ref, suppresses `updateFileContent` and `onChange` during external `setValue` synchronization, and reads the current `file` and `onChange` refs inside `onDidChangeModelContent`.
- `StudioWorkspacePage` calls `requestPersistentStorage()` exactly once per project open, after the project loads (from `initialProject` or `repository.getProject`); never when loading fails or the project is not found. A ref keyed by `projectId` keeps a StrictMode double effect from asking twice. The result is ignored here; the Hub shows the status.
- When `initialProject` is not provided, `StudioWorkspacePage` calls `useProjectStore.getState().clearProject()` before loading from `repository`, and renders the error state whenever `error` is non-null (even if a project remained in store).
- `AssetSelectorModal` filters assets strictly by `category` and performs case-insensitive ID filtering without displaying file sizes.
- `AssetPickerField` filters by `category` and displays 'Missing asset' when referencing a deleted/nonexistent asset ID or an asset of a different category.
- `ProjectSettingsModal` Gameplay tab builds its form from `normalizeGameplaySettings(project.gameplaySettings)`, so legacy seconds/percent display correctly. Text speed slider 20–100 labelled `<n> chars/s`; auto-forward delay slider in seconds 0.5–5 step 0.5 labelled `<s> s`, saved in ms; four volume sliders (`defaultVolumeMaster`, `defaultVolumeBgm`, `defaultVolumeSfx`, `defaultVolumeVoice`) 0–100 step 5 labelled `<n>%`, saved as 0–1. Editing any gameplay field saves the whole normalized gameplay object.
- `ProjectSettingsModal` Branding tab edits `titleSettings` (logo `ui`, background `background`, BGM `bgm`, `credits` text) and omits the property entirely if all entries are cleared.
- Studio header displays `btn-preview-start-mode` toggle button only when quick play is enabled. In popout preview, `startMode: 'scene'` is sent for cursor runs, `previewStartMode` is sent on Play, and omitted on background recompiles.
- Play/F5 and Run from Cursor (`openOrFocusPopout`) always compile `currentProject.files` synchronously (`forceSync: true`) before sending `hotReload`; if compilation fails, they update diagnostics, log an `error` to the preview Console, switch the drawer to `Problems`, and do not send `hotReload`.
- `StudioWorkspacePage` `handlePerformExport` coordinates asynchronous export for Web target: compiles via `compilerService.compile({ forceSync: true })`, loads the bundled runtime with `loadRuntimeFiles` (same origin, `${BASE_URL}runtime/`), and, when the compile has `W_ASSET_MISSING` warnings, stops and shows the missing-asset warning in the wizard (Export Anyway reuses the same compile result through `finalizeWebExport`, Cancel returns to the format step, opening or closing the wizard clears it); then generates ZIP via `buildPublishedGameZip`, triggers download of `<slug>_web.zip`, and surfaces compilation or runtime-manifest errors in `ExportWizardModal` without closing the modal. When assets are omitted for lack of a stored file, the runtime is missing (dev server without `pnpm build`) or itch.io limits are exceeded, the ZIP is still downloaded and the wizard stays open with a notice; otherwise it closes.
- `StudioWorkspacePage` exports the Backup target as `<slug>_backup.zip` via `buildProjectBackup` using the in-memory project (unsaved edits included); missing asset files keep the wizard open with a notice.
- The Desktop Electron card in `ExportWizardModal` is shown as "Coming soon": `aria-disabled="true"`, disabled radio, no click handler, so it can never be selected and nothing downloads `_desktop.json`. Real packaging waits for `apps/desktop-shell` (ADR-003).

## Side Effects

- Spawns compiler Web Worker and terminates it on unmount.
- Posts messages (`postMessage`) to the pop-out preview window via `PreviewBridge`. The pop-out URL and the bridge's `previewOrigin` both come from `resolvePreviewUrl(import.meta.env.VITE_PREVIEW_URL)` (default `http://localhost:3000`).
- Reads and writes to `localStorage` for layout panel dimensions.
- Shows success and error feedback (save, settings, export) through `useToastStore`.
- Asynchronously loads and persists project state through `ProjectRepository`.
- Adds a `beforeunload` listener on `window` while mounted.
- May call `navigator.storage.persist()` (browser permission prompt) after a project loads.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
