# UI Components

## Overview

Implements the core Preact UI component tree for the visual novel player. It coordinates stage mode switching, interactive choices, typewriter dialogue text display, control bar buttons, and modal overlays.

## Interface

- `ChoiceOverlay(): JSX.Element | null`: Interactive choice list overlay with emergency rollback fallback.
- `ControlBar({ variant }: ControlBarProps): JSX.Element`: Bottom action bar for rollback, auto, skip, save menu (`#btn-save`), quick save (`#btn-qsave`), quick load (`#btn-qload`), backlog, hide UI, and settings. `variant: 'choice'` renders only Back, Save, Q.Save, Q.Load, Log and Menu.
- `DialogueBoxProps`: Properties for raw dialogue text and completion status.
- `DialogueBox(props: DialogueBoxProps): JSX.Element`: Clickable dialogue container supporting typewriter advancement. Binds `settings.fontSize` to a `font-${fontSize}` class on `#dialogue-text` (default `medium`) and `settings.boxOpacity` to the inline CSS custom property `--vn-dialogue-opacity` on `#dialogue-box` (default `0.85`), consumed by `.dialogue-box { background: rgba(0, 0, 0, var(--vn-dialogue-opacity, 0.85)) }` in `wireframe.css`.
- `DialogueGroup(): JSX.Element`: Compound layout binding speaker nameplate, dialogue box, and control bar. While choices are active it keeps `#dialogue-group` hidden without a control bar and renders `#choice-controls` (`ControlBar variant="choice"`) above `#choice-overlay`.
- `GameplayOverlay(): JSX.Element`: Keyboard shortcut listener and presentation wrapper for gameplay state. Coordinates hotkeys: F5 (quick save), F9 (quick load), dialogue advance (Space, Enter, ArrowRight), rollback (ArrowLeft, PageUp), auto forward (A), skip (S, Tab), backlog (L), hide UI (H), and settings (Escape). Renders `#quickload-confirm` alertdialog when `pendingConfirm === 'quick_load_overwrite'`. Note on iframe preview: keyboard shortcuts reach the player only when the preview iframe has focus.
- `InputOverlay(): JSX.Element | null`: Text input prompt overlay (`#input-overlay`) rendered when `activeInput` is non-null, with an autofocused `<input type="text">` prefilled with `defaultValue` and a `Confirm` submit button.
- `InspectModalProps`: Properties for inspected item image URL and title.
- `InspectModal(props: InspectModalProps): JSX.Element`: Modal overlay for inspecting full-screen items and graphics.
- `GameDataErrorCode`, `GameDataErrorScreenProps`, `GameDataErrorScreen(props: GameDataErrorScreenProps): JSX.Element`: Fullscreen alert screen (`#game-data-error`, `role="alert"`) displayed when game data fails to load or is not found. Renders monochrome `AlertCircleIcon`, context-specific title ('No game data found' for `not_found`, 'Could not load game data' for errors), English explanation, and `.game-data-error-code`.
- `PlayerApp(): JSX.Element`: Root Preact component rendering standby, title, or gameplay stages and active modals (`RuntimeErrorModal` when `activeModal === 'runtime_error'`; the load modal replaces it while `activeModal === 'load'`).
- `PreviewStandbyScreen(): JSX.Element`: Standby screen displayed when awaiting script hot-reload from the editor.
- `SpeakerNameplateProps`: Properties for speaker display name and color hex.
- `SpeakerNameplate(props: SpeakerNameplateProps): JSX.Element | null`: Speaker label displaying character name and color.
- `CreditsScreenProps`, `CreditsScreen(props: CreditsScreenProps): JSX.Element`, `formatVersionLabel(version: string): string`: Sub-screen of `TitleScreen` (`#credits-screen`) displaying "Credits & About", the game title, optional author (`By <author>`), optional version pill formatted with `formatVersionLabel` (prefixes `"v"` unless already starting with `"v"`/`"V"`), optional plain-text `#credits-body`, and `#btn-credits-back` as its only button (auto-focused on mount, closed via Back button or `Escape`).
- `TitleScreen(): JSX.Element`: Main menu screen coordinating title or logo rendering with error fallback, background cover styling, Continue Game button (omitted from the DOM when `hasSaveData` is false), New Game, Load Game, Settings, Credits (switches to `CreditsScreen` locally and restores focus to `#btn-credits` on return), Exit (calls `window.close()` once and switches to `#exit-screen` after 300 ms, cancelling the timer on unmount), version indicator (`#title-version`), and audio unlock triggers.
- `ToastNotification(): JSX.Element | null`: Non-blocking pill toast notification rendered at the top-right of the stage for transient system feedback (success, info, error).
- Child Contracts:
  - `./common/README.md`: Monochrome vector SVG icon library.
  - `./modals/README.md`: Modal dialogs and drawers for backlog, desync, runtime error, settings, and save/load.

## Invariants

- `PlayerApp` renders stage layers conditionally based on `PlayerViewState.mode` (`STANDBY`, `TITLE`, `GAMEPLAY`).
- `PlayerApp` sizes `#game-stage` from `state.display` (fallback `DEFAULT_PLAYER_DISPLAY`, 1920x1080 lock on) through inline `--stage-width`/`--stage-height` (`<n>px`). These are logical sizes: the project ratio with the short side fixed at 1080 (1280x720 → 1920x1080, 1080x1920 stays, 1024x768 → 1440x1080), so the px-based HUD scales with the resolution while the renderer still draws at the real size. `.dialogue-group` is `min(1520px, 100% - 80px)` wide so it never leaves a narrow stage. With `sx = parent.clientWidth / logicalWidth`, `sy = parent.clientHeight / logicalHeight`: lock on → `transform: scale(min(sx, sy))`; lock off → `scale(sx, sy)` (stretch to fill). The scale is recomputed when `display` or the parent size (ResizeObserver, else window resize) changes. `--stage-scale` on `#player-container` stays a single number, `min(sx, sy)`.
- `GameplayOverlay` global keyboard navigation ignores keystrokes when focus is inside text input or textarea elements.
- In `GameplayOverlay`, F5/F9 keydowns always invoke `preventDefault()`. When `activeModal === 'none'` and `pendingConfirm === null`, F5 dispatches `quickSave()` and F9 dispatches `quickLoad()`. If a modal is open or `pendingConfirm !== null`, F5/F9 only prevent default browser action without executing quickSave/quickLoad.
- When `pendingConfirm !== null`, Escape cancels the pending confirmation dialog (`cancelPending()`), while all other keys and clicks in `#bottom-click-zone` are suppressed.
- `ControlBar` places `#btn-save` directly before `#btn-qsave`, dispatching `openModal('save')`.
- `SpeakerNameplate` returns `null` when no speaker name is specified or when the string is empty.
- `SpeakerNameplate` applies `speakerColorHex` inline as `color` and `borderColor`. The kernel's default speaker color is `#ffffff`, so the `.speaker-nameplate` rule in `wireframe.css` must use a dark background (never white) and light default text so the name stays readable with the default color.
- `#dialogue-text` always carries exactly one `font-*` class (`font-small` 1rem, `font-medium` 1.15rem, `font-large` 1.35rem).
- With `settings.unmetChoiceDisplay` `'disabled'` (default), unsatisfied choices in `ChoiceOverlay` are disabled (`aria-disabled="true"`) and cannot be clicked. With `'hidden'` they are not rendered; badges, number keys and arrow focus follow the visible position, while click/number/Enter send the original index in `activeChoices` to `selectChoice`. When every choice is unsatisfied, `'hidden'` renders no choice button, and the emergency Rollback button shows in both modes.
- At the choice menu the player can still save, load, open Settings and the Backlog: `#choice-controls` is shown unless `isControlsHidden`, and `GameplayOverlay` maps Escape to `openModal('settings')` and L to `openModal('backlog')` besides ArrowLeft/PageUp rollback. Advance keys stay ignored. Each control id exists only once in the DOM.
- `ChoiceOverlay` ignores choice keys (1-9, Enter, arrows) while `activeModal !== 'none'` or `pendingConfirm !== null`, so typing in a modal never picks a choice.
- `InputOverlay` returns `null` when `activeInput` is `null` or `undefined`. Otherwise it renders `#input-overlay` (`z-index: 22`, below modals at `30`) with the prompt as plain text, an autofocused `<input type="text">` initialized to `defaultValue`, and a `Confirm` submit button. When `(activeModal !== 'none' && activeModal !== 'inspect') || pendingConfirm !== null`, both the `<input>` and `Confirm` are disabled and submission is blocked; when unblocked, `<input>` is refocused while preserving the typed value. `Confirm` is also disabled and submission is blocked when `value.trim() === ''` (non-empty values are submitted verbatim without trimming), and repeated `Enter` keydowns (`e.repeat`) inside `<input>` are prevented. `GameplayOverlay` keys `<InputOverlay />` by `activeInput` (`prompt` + `defaultValue`) so consecutive `input` instructions reset the box and refocus it, ignores `#bottom-click-zone` clicks while `activeInput` is active, applies the same shortcut restrictions as the choice menu (ArrowLeft/PageUp rollback, Escape settings, L backlog, F5/F9 quick save/load; advance keys ignored outside the input while keystrokes inside the input are ignored by the global listener), and unconditionally tracks held keys on `window` so any advance key (`' '`, `'Enter'`, `'ArrowRight'`) held when `activeInput` closes has its `repeat` keydowns suppressed until `keyup`.
- `TitleScreen` omits `#btn-continue` from the DOM when `hasSaveData` is false, falls back from a broken logo to the text heading, switches locally between `'menu' | 'credits' | 'exited'` without altering kernel `mode` or calling audio actions, and clears its 300 ms exit timer on unmount.
- `CreditsScreen` renders `credits` as plain text in JSX (no raw HTML) and exposes `#btn-credits-back` as its sole button, focusing it on mount and closing on Back or `Escape`.
- `ToastNotification` returns `null` when `activeToast` is `null` or when the active toast id has been dismissed locally.
- `GameDataErrorScreen` strictly adheres to Clean Monochrome Iconography: contains no inline `<svg>` elements (imports `AlertCircleIcon` with `stroke="currentColor"`), contains zero emoji characters across all error states, and displays error codes inside `.game-data-error-code`.

## Side Effects

- Binds global `keydown` and `pointerdown` listeners on `window` (`GameplayOverlay`, `TitleScreen`, `CreditsScreen`).
- Triggers `window.close()` and a 300 ms `setTimeout` on Exit in `TitleScreen`.
- Triggers engine transitions through `PlayerUIActions` (`advance`, `completeDialogue`, `selectChoice`, `submitInput`, `rollback`, `toggleAuto`, `toggleSkip`, `openModal`, `continueGame`, `startNewGame`, `unlockAudio`).

## Verification

- Run: `pnpm --filter @vn-engine/runtime-player test`
