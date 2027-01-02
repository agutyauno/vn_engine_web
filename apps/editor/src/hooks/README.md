# Hooks

## Overview

Custom React hooks encapsulating the reactive compilation pipeline and global keyboard shortcut handling for the studio workspace.

## Interface

- `useCompilerPipeline(options: UseCompilerPipelineOptions): void`: Hook coordinating debounced DSL compilation, `commitCompileOutput` (diagnostics and asset usage index), and hot-reload dispatch
- `UseCompilerPipelineOptions`: Hook options interface (`compilerService`, `previewBridge`, `debounceMs`)
- `useKeyboardShortcuts(options?: KeyboardShortcutOptions): void`: Hook binding global keyboard shortcuts (`Ctrl+S`, `Ctrl+Enter`, `F5`, `Ctrl+\``, `Ctrl+B`, `Ctrl+,`, `Ctrl+F4`, `Alt+W`, `?`, `Ctrl+/`). `Ctrl/Cmd+Enter`and`Alt+W`, with no other modifier, are also taken in the capture phase while the focus is inside `.monaco-editor`, because Monaco would use them first; `Ctrl/Cmd+/` is left to Monaco there (it toggles a comment)
- `useModalDialog<T>(options: UseModalDialogOptions): RefObject<T | null>`: Attach the ref to the `role="dialog"` element (with `tabIndex={-1}`). Options: `isOpen`, `onClose?`, `canClose?` (default true), `initialFocus?: 'first' | 'dialog' | RefObject`. Traps `Tab`/`Shift+Tab`, closes on Escape only for the top-most open dialog and only when `canClose` is true, restores focus to the element focused before opening
- `isAnyModalOpen(doc?: Document): boolean`: Returns `true` when the document contains an `[aria-modal="true"]` element
- `KeyboardShortcutOptions`: Hook callback handlers interface
- `useUnsavedChangesGuard(): void`: Shows the browser's native "Leave site?" prompt on close/reload while the project has unsaved changes or a save is in flight
- `useDraftSnapshot(repository: DraftSnapshotRepository | undefined): void`: Debounces emergency draft snapshots into `DraftSnapshotRepository` during Manual Save (`autoSave === false`), saves immediately if an Auto-save save finishes while still dirty, and deletes the draft when changes become clean

## Invariants

- `useCompilerPipeline` debounces compilation runs by default (200ms) on file changes to prevent thrashing.
- Asset-only, `titleSettings`-only, or `entryScene`-only changes cancel any pending file-change debounce timer and re-compile immediately; stale compile results (where `project.id` changed or `output.requestId < compilerService.getLatestRequestId()`) are discarded without mutating diagnostics, `assetUsage`, or hot-reload state.
- `useCompilerPipeline` passes `entryScene: project.entryScene` and `editorSettings.requireExplicitSceneEndings` on every `compile()` call, recompiles at once when the latter changes (Auto-save settings do not recompile), commits compile results once per compile via `commitCompileOutput`, and resets `useSceneIndexStore` and `useRouteMapStore` when the project closes or switches to a different project ID.
- Text input elements (`INPUT`, `TEXTAREA`, Monaco editor) suppress single-key shortcuts like `?` to prevent capturing character typing.
- When `isAnyModalOpen()` is `true`, all shortcuts handled by `useKeyboardShortcuts` skip their actions while still calling `preventDefault()` (preventing browser "Save page" or `F5` reload); unmodified `?` does nothing without `preventDefault()`, and other combinations (`Ctrl+C/V/A/Z`) are left untouched.
- `useCompilerPipeline` constructs hot reload payloads without `startMode` so background script recompilations do not kick the player back to the Title screen.
- `useUnsavedChangesGuard` reads `useProjectStore.getState()` when `beforeunload` fires (not at render), so toggling `isDirty`/`isSaving` needs no remount. When either is `true` it calls `preventDefault()` and sets `returnValue = ''`; otherwise it does nothing.
- `useDraftSnapshot` is a no-op when `repository` is `undefined`, writes at most once per `DRAFT_SNAPSHOT_DEBOUNCE_MS` while dirty under Manual Save (or immediately without debouncing when an Auto-save save finishes with `isDirty` still `true`), cancels pending timers and deletes the snapshot synchronously only when transitioning from dirty to clean on the exact same non-null `project` object reference (`state.project === prev.project`, so replacing `project` via `initProject`/`setProject` does not delete the draft), and silently swallows repository errors without diagnostics.

## Side Effects

- Attaches and cleans up global `keydown` event listeners on `window`.
- `useUnsavedChangesGuard` attaches one `beforeunload` listener on `window` on mount and removes it on unmount.
- `useDraftSnapshot` subscribes to `useProjectStore`, schedules/clears `setTimeout` debounce timers, and invokes `DraftSnapshotRepository.saveSnapshot` / `deleteSnapshot`.
- Dispatches hot-reload messages to preview bridge and updates Zustand diagnostics store.
- Schedules and cancels debounced timer handles.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
