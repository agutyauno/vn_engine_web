# UI Modals

## Overview

Houses modal dialogs and slide-out drawers for user interaction during gameplay: dialogue backlog history, script desynchronization resolution, audio/text configuration, and save/load management.

## Interface

- `BacklogDrawer(): JSX.Element`: Full-screen translucent dialogue history drawer (`#modal-backlog`). Lists dialogue entries with optional voice replay (`.btn-replay-voice`, rendered only when `voiceAssetId` is present) and scrolls `.backlog-list` to the bottom (`scrollTop = scrollHeight`) on open and when entries change.
- `DesyncModalProps`: Configuration properties containing `DesyncModalData`.
- `DesyncModal(props: DesyncModalProps): JSX.Element`: Warning alertdialog (`#modal-desync`, `role="alertdialog"`) shown when a loaded save differs from current script hashes. Renders `AlertCircleIcon` + `"Script Desynchronization Warning"`, the explanation `"The script has changed since this save was created. Continuing may cause unexpected behavior; Restart begins this scene cleanly from the start."`, `.desync-details` (`Scene`, `Current Hash`, `Saved Hash`), and buttons in DOM order `#btn-desync-cancel`, `#btn-desync-restart`, `#btn-desync-continue` (with `wf-btn-primary` and `pf-btn-primary`).
- `RuntimeErrorModal(): JSX.Element`: Blocking runtime error dialog (`#modal-runtime-error`, `role="alertdialog"`, `aria-modal`) shown when the kernel stops the story on a script error. Reads `state.runtimeError` (treats `undefined` as `null`); `AlertCircleIcon` + title "Something went wrong" + the sentence "The game ran into an error and cannot continue.". `#btn-runtime-error-title` ("Back to Title", `actions.returnToTitle()`) and `#btn-runtime-error-load` ("Load Game", `actions.openModal('load')`). Focuses `#btn-runtime-error-title` when it mounts.
- `GameSettingsModal(): JSX.Element`: Split-view settings window (`#modal-game-settings`) titled `"Game Settings"`. Left sidebar has 4 text-only tabs (`#tab-btn-audio|text|display|shortcuts`, Audio active by default); only the active pane (`#pane-<tab>`) is rendered.
  - Audio: master/music/sound/voice sliders (`setAudioVolume` with canonical channel, percentage labels) and `#switch-mute` (`role="switch"`, `aria-checked` reflecting `audio.isMuted`, calls `toggleMute()`).
  - Text & Playback: `#slider-text-speed` (`setTextSpeed`, `N chars/s`), live typewriter preview `#preview-typewriter-box`, `#slider-auto-delay` (`setAutoDelay`, `N.Ns`).
  - Display: `#btn-toggle-fullscreen`, `#btn-font-small|medium|large` (`setFontSize`), `#slider-box-opacity` (`setBoxOpacity`), and `#switch-hide-system-ui` (`role="switch"`, `aria-checked` reflecting `isControlsHidden`, calls `toggleHideControls()`).
  - Shortcuts: reference-only `<kbd>` legend of controls handled by `GameplayOverlay` and `ChoiceOverlay` (including `Hold Ctrl`, `F5`, `F9`, `G`, and `H` "Hide all UI (press any key or click to restore)").
  - Footer: `#btn-restore-defaults` (opens inline confirm `#settings-restore-confirm` with `#btn-confirm-restore` "Restore" calling `restoreDefaultSettings()` and `#btn-cancel-restore` "Cancel"), `#btn-settings-load` (GAMEPLAY only, text 'Load Game', opens load modal via `actions.openModal('load')`), `#btn-return-title` (GAMEPLAY only, opens an inline confirm with `#btn-confirm-return` / `#btn-cancel-return`), `#btn-done-settings`.
- `SaveLoadModalProps`: Modal mode configuration (`mode: 'save' | 'load'`).
- `SaveLoadModal({ mode }: SaveLoadModalProps): JSX.Element`: 3x2 grid (2x3 in `#game-stage.is-portrait`) of 6 save slots with header subtitle (`"Select a slot to save"` or `"Select a save to load"`). Occupied slots show badge (`.slot-badge`), scene name (`.slot-scene`), date (`.slot-date`), 16:9 thumbnail (`img.slot-thumbnail`) or placeholder (`.slot-thumbnail-placeholder`), and a delete button (`button.btn-delete-slot`); text preview (`.slot-preview`) is rendered only in `'save'` mode. Empty slots show `"Empty Slot"` in `'save'` mode (`tabIndex={0}`), and `"Empty"` with class `locked`, `aria-disabled="true"`, `tabIndex={-1}` in `'load'` mode. Inlines a confirmation overlay dialog (`#saveload-confirm`) for guards.

## Invariants

- All modal components retrieve state and dispatch actions via `usePlayerState` and `usePlayerActions`.
- `RuntimeErrorModal` shows technical details (message, code, scene, file name when known, line, as plain text in mono font; never the file id) only when `runtimeError.showDetails` is `true`; with `false` (published build) none of them reach the DOM, including attributes. It has no close button: Escape goes through `GameplayOverlay` to `closeModal()`, which the kernel ignores in the error state. Its backdrop (`.modal-runtime-error-backdrop`, `z-index: 30`) covers the stage so the dialogue box and control bar behind it cannot be clicked.
- `SaveLoadModal` manages exactly 6 slots (1-indexed for player display and storage).
- `SaveLoadModal` enforces three safety guards before destructive actions:
  - **Overwrite Guard**: In save mode, clicking an occupied slot prompts confirmation (`Overwrite slot ${n}? The existing save will be replaced.`) before calling `actions.saveSlot(n)`.
  - **Progress Loss Guard**: In load mode during `GAMEPLAY` mode, clicking an occupied slot prompts confirmation (`Load slot ${n}? Any unsaved progress will be lost.`) before calling `actions.loadSlot(n)`. In `TITLE` mode, loads immediately without prompt.
  - **Delete Guard**: Clicking the delete button opens confirmation (`Delete slot ${n}? This cannot be undone.`) before calling `actions.deleteSlot(n)`. Confirming delete does not close the modal.
- `SaveLoadModal` confirmation dialog is managed strictly via local component state (`confirm: { kind, slot } | null`), keeping confirmation decoupled from global player/VM state.
- Two-level Escape handling: `SaveLoadModal` registers a capture-phase `window` `keydown` listener calling `preventDefault()` and `stopImmediatePropagation()`. If a confirmation dialog is active, Escape dismisses the dialog (`setConfirm(null)`); otherwise, it closes the modal via `actions.closeModal()`.
- Empty slot interactions: In save mode, clicking or pressing Enter/Space on an empty slot calls `actions.saveSlot(n)` immediately without confirmation; in load mode, empty slots are locked (`locked`, `aria-disabled="true"`, `tabIndex={-1}`) and ignore click/Enter/Space.
- `DesyncModal` offers three explicit choices (`continue`, `restart`, `cancel`) without blocking UI responsiveness.
- All interactive buttons include `aria-label` and `title` attributes for accessibility.
- `GameSettingsModal` registers its own `window` `keydown` listener in the capture phase. Escape calls `preventDefault` + `stopImmediatePropagation`, so it is handled exactly once even when `GameplayOverlay` is mounted, and it also works on the Title screen. Escape first dismisses `#settings-restore-confirm` or the return-to-title confirm if open (keeping the settings modal open), otherwise calls `closeModal`.
- "Return to Title" is rendered only when `mode === 'GAMEPLAY'`; confirming calls `closeModal()` then `returnToTitle()`.
- "Load Game" (`#btn-settings-load`) in the footer is rendered only when `mode === 'GAMEPLAY'`; clicking it calls `actions.openModal('load')`.
- Iframe Preview limitation: Keyboard shortcuts (including F5, F9, Escape) only reach the runtime-player when the preview iframe currently has focus.
- The typewriter preview types the sample at `1000 / textSpeed` ms per char (min 10 ms), dwells 1500 ms, then loops; its timers are cleared when leaving the Text tab, when `textSpeed` changes, and on unmount.
- Fullscreen is toggled only when `document.fullscreenEnabled` is true; request/exit promise rejections are swallowed (iframe without `allow="fullscreen"`).
- `BacklogDrawer` scrolls `.backlog-list` to `scrollHeight` on mount/update via ref effect, omits `.backlog-speaker` when `speakerName` is absent (keeping `.backlog-text` in grid column 2), and renders `.btn-replay-voice` only for entries with `voiceAssetId`.

## Side Effects

- Invokes actions that mutate `PlayerViewState` (`closeModal`, `saveSlot`, `loadSlot`, `deleteSlot`, `setAudioVolume`, `toggleMute`, `setTextSpeed`, `setAutoDelay`, `setFontSize`, `setBoxOpacity`, `toggleHideControls`, `restoreDefaultSettings`, `returnToTitle`, `replayVoice`, `resolveDesync`).
- `GameSettingsModal` and `SaveLoadModal` add/remove a capture-phase `keydown` listener on `window`. `GameSettingsModal` runs preview `setTimeout`s while the Text tab is open, and may call the Fullscreen API on `document`.
- `BacklogDrawer` mutates `scrollTop` on `.backlog-list` inside `useEffect`.

## Verification

- Run: `pnpm --filter @vn-engine/runtime-player test`
