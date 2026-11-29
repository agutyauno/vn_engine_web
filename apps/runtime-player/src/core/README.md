# Player Core Kernel & Contracts

## Overview

Houses the runtime player orchestration kernel (`VNRuntimeKernel`), typewriter parsing utilities, and data contract definitions. It manages the execution lifecycle of `VisualNovelVM`, state synchronization, rollback, save/load, and audio auto-cut.

## Interface

- Types & Contracts:
  - `PlayerMode`: Player lifecycle mode (`TITLE`, `GAMEPLAY`, `INSPECT`, `STANDBY`, `HALTED`). The kernel no longer enters `HALTED`: the end of the script returns to `TITLE` (see Game end).
  - `TextPlaybackMode`: Playback rate mode (`NORMAL`, `AUTO`, `SKIP`).
  - `StepResult`: Re-exported from `@vn-engine/shared-types` (discriminated union of VM step suspension types, including `SUSPEND_INPUT`).
  - `DialogueFontSize` (`small` | `medium` | `large`), `PlayerSettingsData`, `DEFAULT_PLAYER_SETTINGS`: Persisted player settings (volumes, `isMuted`, `textSpeed`, `autoDelayMs`, `fontSize`, `boxOpacity`, `stageScaleMode`) and their defaults. `KernelAdapters.storage` optionally exposes `getSettings`/`getSettingsOverrides`/`saveSettings`/`clearSettings`.
  - `ProjectRuntimeSettings` (`{ display?, gameplay? }`), `VNRuntimeKernelOptions.projectSettings?`, `UnmetChoiceDisplay`, `ProjectControlledPlayerSettings`, `gameplayToPlayerDefaults(g)`: Project settings that act as player defaults (TASK-APPLY-SETTINGS). `display` drives the stage size (Pha 3; `orientation` is ignored).
  - `PlayerDisplayState` (`{ width, height, lockAspectRatio }`), `DEFAULT_PLAYER_DISPLAY` (1920x1080, lock on), `PlayerViewState.display?`: Stage size the player applies.
  - `AudioChannelState`, `SaveSlotData`, `BacklogEntry`, `TypewriterSegment`, `DesyncModalData`.
  - `PlayerViewState`, `KernelAdapters`, `PlayerUIActions`, `PlayerUIContract`, `VNRuntimeKernelOptions` (`initialMode?`, `projectId?`, `titleConfig?`, `entryScene?`, `assetGraphicResolver?: (key, variant?) => string | undefined`). The kernel resolves the `INSPECT_BEGIN` / catch-up inspect `assetId` through `assetGraphicResolver` into `activeInspectModal.assetUrl`, falling back to the raw id.
  - `TitleScreenConfig` (`title`, `version?`, `backgroundUrl?`, `logoUrl?`, `bgmTrack?`): Title data already resolved to URLs/keys (the kernel never sees `AssetRef`). `VNRuntimeKernelOptions.titleConfig?: Partial<TitleScreenConfig>`.
  - `LoadProgramOptions`: Supports `scene?`, `line?`, `preserveState?`, `projectId?`, `assets?`, `startAtTitle?: boolean`, and `startGameplay?: boolean`.
  - `ToastTone` (`success` | `info` | `error`).
  - `KernelAdapters.storage` optionally exposes `deleteSlot(slotIndex)` and `getMostRecentSave()`. `KernelAdapters.audio` and `AudioAdapterContract` optionally expose `playMusic(track, { loop?, fadeInMs? })` and `stopMusic(fadeOutMs?)` (milliseconds).
  - `PlayerViewState.settings`: `{ textSpeed, autoDelayMs, fontSize: DialogueFontSize, boxOpacity, unmetChoiceDisplay?: 'hidden' | 'disabled' }` (the kernel always sets `unmetChoiceDisplay`, from the project or `'disabled'`).
  - `PlayerViewState`: State snapshot exposing `mode`, `playbackMode`, `dialogue`, `activeChoices`, `activeInput?: { prompt: string; defaultValue: string } | null`, `settings`, `audio`, `backlog`, `saveSlots`, `quickSaveSlot`, `titleConfig: TitleScreenConfig`, `hasSaveData: boolean`, `pendingConfirm: 'quick_load_overwrite' | null`, and `activeToast: { message: string; id: number; tone: ToastTone } | null`.
  - `PlayerUIActions` settings actions: `setAudioVolume`, `toggleMute`, `setTextSpeed`, `setAutoDelay`, `setFontSize(size)`, `setBoxOpacity(opacity)`, `restoreDefaultSettings()`.
  - `PlayerUIActions` lifecycle & quick actions: `continueGame(): Promise<void>`, `submitInput?: (value: string) => void`, `deleteSlot(slotIndex: number): Promise<void>`, `confirmPending(): Promise<void>`, `cancelPending(): void`, `unlockAudio(): void`, `showToast(message: string, tone?: ToastTone): void`.
- Functions:
  - `stripControlTags(rawText: string): string`: Removes formatting tags for clean display (save preview, completed line) and decodes literal-brace markers.
  - `parseTypewriterSegments(rawText: string): TypewriterSegment[]`: Splits dialogue text into segments with pause, speed, and color metadata; segment text is decoded with `decodeLiteralBraces` after tag splitting.
  - `parseBacklogSegments(rawText: string)`: Splits backlog text into color segments; segment text is decoded the same way. `stripRhythmTags` keeps the markers (its output is stored in the backlog).
- Classes:
  - `StorageQuotaError` (in `contracts.ts`): Thrown by the storage adapter when `localStorage` is full. The kernel catches it in `saveSlot`/`quickSave`, shows a toast with 'error' tone, and leaves save state unchanged. `adapters/StorageAdapter` re-exports it.
  - `VNRuntimeKernel`: Engine kernel coordinating VM execution, timer management, adapters, and UI subscription.
    Settings methods: `setAudioVolume(channel, volume)` (`master` plus aliases `sfx` -> `sound`, `bgm` -> `music`), `toggleMute()`, `setTextSpeed()`, `setAutoDelay()`, `setFontSize()`, `setBoxOpacity()`, `restoreDefaultSettings()`. Each setter persists only its own key through `storage.saveSettings` and emits once. `restoreDefaultSettings()` calls `storage.clearSettings()` and re-applies the effective values (project values) without `saveSettings`.
    `setProjectSettings(settings: ProjectRuntimeSettings)`: Replaces the project settings (hot reload), recomputes and applies the effective values to state and the audio adapter, does not persist, and emits once. It also replaces `state.display` with a new object from `settings.display` (default when absent).
    Lifecycle & quick methods: `startNewGame()`, `continueGame()`, `returnToTitle()`, `unlockAudio()`, `submitInput(value: string): Promise<void>`, `saveSlot()`, `loadSlot()`, `deleteSlot()`, `quickSave()`, `quickLoad()`, `confirmPending()`, `cancelPending()`, `setTitleConfig(config: Partial<TitleScreenConfig>): void`, `setEntryScene(scene?: string): void`.

## Invariants

- Literal braces: text from the VM carries `LITERAL_LBRACE`/`LITERAL_RBRACE` markers for interpolated values and escaped `\{` `\}`. `dialogue.rawText` and `backlog[i].text` keep the markers (typewriter/backlog parsers decode them); `activeChoices[i].text`, `activeInput.prompt` and `activeInspectModal.title` are decoded when written to `PlayerViewState`, so no view field shows ``/``.
- Save preview: `saveSlot()`/`quickSave()` take `previewText` from the interpolated `vm.getStateCatchUp().currentDialogue.text` through `stripControlTags`.
- Deterministic voice cut: Active voice channel stops immediately on advance, rollback, choice selection, or input submission.
- Choice and input state follow the VM after every restore: `rollback()`, `loadSlot()`/`quickLoad()`/`continueGame()` and both `resolveDesync('continue' | 'cancel')` paths call `syncInteractiveStateFromVm()`. It rebuilds `activeChoices` (pausing AUTO, canceling SKIP to `NORMAL`) when stopped at `CHOICE` or sets it to `null` otherwise, and reads `vm.getActiveInput()` (read-only by `instructionPointer`) to rebuild `activeInput` (pausing AUTO, canceling SKIP to `NORMAL`) or clear it to `null`. When `loadSlotData()` hits a desync warning, it clears `activeInput` and `activeChoices` to `null` before emitting `activeModal = 'desync'`. `isAutoPaused` is cleared in `returnToTitle()`, `toggleSkip()`, `loadSlotData()` (both branches, before sync), `resolveDesync()` (all branches, before sync), and `loadProgram()`, while `rollback()` preserves it. `resolveDesync('restart')`, `startNewGame()`, `returnToTitle()`, and `loadProgram()` clear `activeInput` to `null` before continuing; `resolveDesync('restart')` also clears `activeChoices`. A save made at a choice menu or input prompt therefore reopens it on load. The rollback history is not part of a save, so `rollback()` right after a load returns `false`.
- Input overlay blocking & submission guard: While `activeInput` is non-null, `advance()` exits immediately without modifying state, clearing timers, or stopping voice. `submitInput(value)` runs only when `mode === 'GAMEPLAY'`, `activeInput` is non-null, `activeModal` is `'none'` or `'inspect'`, `pendingConfirm === null`, and `!isAdvancing`; it clears `activeInput`, emits state immediately before advancing, resumes AUTO if `isAutoPaused` was set, and continues execution.
- Turning Auto on: `toggleAuto()` starts the auto-advance countdown right away when stopped at a `pause`, or when the current line is fully shown and the kernel is idle (no choice or input open, no `wait` running, not advancing). While a line is still typing, the countdown starts from `completeDialogue()` as before.
- Modal guard: the story is blocked while `activeModal` is anything other than `'none'` or `'inspect'` (inspect blocks contain dialogue) or `pendingConfirm !== null`. In that state `advance()` and `selectChoice()` return without changing state, like `submitInput()`. An Auto, Wait or Skip timer that fires while blocked is held instead of dropped. When `closeModal()` or `cancelPending()` unblocks the story, a held Auto advance waits one more `autoDelayMs` (so the line does not change the instant the modal closes, and is held again if a modal reopens), while a held Wait or Skip advance runs at once. `clearTimers()` discards a held advance. `toggleSkip()` from AUTO to SKIP cancels the pending auto-advance timer and drops a held Auto advance.
- Skip mode cancels immediately upon hitting unread (unseen) dialogue.
- Choice selection verifies that condition requirements are satisfied before dispatching to VM.
- State emissions through `subscribe()` deliver immutable state snapshots.
- Save/load performs script hash verification and invokes desync handling if hashes mismatch.
- Effective settings = `DEFAULT_PLAYER_SETTINGS` <- `gameplayToPlayerDefaults(projectSettings.gameplay)` <- player overrides. Overrides hydrate at construction from `storage.getSettingsOverrides()`, or from the full `storage.getSettings()` object (every key an override) when the former is missing. The kernel keeps an in-memory copy of the overrides, updated by each setter and cleared by `restoreDefaultSettings()`, so `setProjectSettings` keeps player choices even without storage. Every recompute pushes master/music/sound/voice volumes and mute to the audio adapter; applying project values never persists.
- Master volume lives in `audio.masterVolume`, never in `audio.channelVolumes`. Channel aliases are canonicalized before they reach state or the adapter.
- The `ambience` channel stays at 1.0 on boot, is not persisted, and `restoreDefaultSettings()` leaves it unchanged.
- Settings changes replace the `settings`, `audio` and `channelVolumes` objects rather than mutating them, so earlier `getState()` and subscriber snapshots keep their values.
- Autoplay policy: Browser blocks unprompted audio; the kernel never calls `playMusic` in constructor. Title BGM only plays after `unlockAudio()` (idempotent, triggered by first user gesture on title screen) or upon `returnToTitle()`. When `returnToTitle()` leaves a non-title mode (game end, menu Return to Title), it first calls the audio adapter's `stopAll()` and clears `audio.currentTracks`, so game music and looping sounds stop; the title is silent unless `titleConfig.bgmTrack` is set. Called while already on `TITLE` (preview reload with `startAtTitle`), it does not stop anything, so the title music keeps playing.
- Title branding reactivity: `setTitleConfig` replaces the entire title configuration without merging previous fields, trims the title with fallback to 'Visual Novel', and emits state. In `TITLE` mode with audio unlocked, changing `bgmTrack` immediately plays the new track or stops music if removed.
- Game end: when the VM reports `HALTED` (a `halt` instruction or running past the last instruction), the kernel calls `returnToTitle()`. The VM only gets there after the player clicks past the last line (or Auto/Skip advances it), so the last line stays on screen until then. This applies to normal play and to editor previews started from a scene or from the title.
- Start mode handling: Calling `loadProgram` with `startAtTitle: true` immediately transitions the kernel to `TITLE` mode via `returnToTitle()`, bypassing automatic script progression and new-game startup from `STANDBY`. `startGameplay: true` starts a new game when the kernel is on `TITLE` (Play pressed in Scene mode); a plain reload while on `TITLE` stays on the title screen.
- Toast tone & duration: Toasts auto-dismiss after exactly 2500ms (`TOAST_DURATION_MS`), with semantic tone (`success`, `info`, `error`). Storage quota failure displays an `error` toast.
- Confirmation guard: When in `GAMEPLAY` mode and dialogue backlog > 0, `quickLoad()` sets `pendingConfirm = 'quick_load_overwrite'` without loading immediately until `confirmPending()` is called. `cancelPending()` resets confirmation.
- `hasSaveData` state flag reactively reflects whether at least one save exists (slot 0..6), updated on boot, save, and slot deletion.
- New Game reset & entryScene: `startNewGame()` always restarts from the beginning (or `entryScene` if configured), resets runtime variables by instantiating a fresh VM, clears dialogue state and backlog (`backlog = []`, `activeChoices = null`), while preserving read text history (`seenDialogues`). If `entryScene` does not exist in the program, it falls back to the beginning without throwing.
- Explicit target priority: Explicit jump targets (`scene` or `line`) passed to `loadProgram()` take precedence over `entryScene`. When `loadProgram()` starts gameplay from `STANDBY` or `TITLE` (via `startGameplay`) without an explicit target, `entryScene` is applied if present.

## Side Effects

- Controls timers for auto-advance delay, wait instructions, and UI toasts.
- Dispatches side effects to external adapters (`renderer`, `audio`, `storage`).

## Verification

- Run: `pnpm --filter @vn-engine/runtime-player test`
