import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions, PlayerDisplayState } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { ControlBar } from '../src/ui/components/ControlBar';
import { GameplayOverlay } from '../src/ui/components/GameplayOverlay';
import { GameSettingsModal } from '../src/ui/components/modals/GameSettingsModal';

function createMockState(overrides: Partial<PlayerViewState> = {}): PlayerViewState {
  return {
    mode: 'GAMEPLAY',
    playbackMode: 'NORMAL',
    isControlsHidden: false,
    isCleanArtMode: false,
    isAwaitingPauseAdvance: false,
    dialogue: {
      isVisible: true,
      speakerName: 'Alice',
      speakerColorHex: '#38bdf8',
      rawText: 'Welcome to TaleForge!',
      isComplete: false,
      canAdvance: true,
      isSeen: false,
    },
    activeChoices: null,
    activeInspectModal: null,
    activeModal: 'none',
    settings: {
      textSpeed: 40,
      autoDelayMs: 1500,
      fontSize: 'medium',
      boxOpacity: 0.85,
      unmetChoiceDisplay: 'disabled',
    },
    activeToast: null,
    titleConfig: { title: 'Visual Novel' },
    hasSaveData: false,
    pendingConfirm: null,
    audio: {
      masterVolume: 1.0,
      channelVolumes: {
        music: 0.8,
        sound: 0.8,
        voice: 1.0,
        ambience: 1.0,
      },
      isMuted: false,
      currentTracks: {},
    },
    backlog: [],
    saveSlots: [null, null, null, null, null, null],
    quickSaveSlot: null,
    ...overrides,
  };
}

function createMockActions(overrides: Partial<PlayerUIActions> = {}): PlayerUIActions {
  return {
    startNewGame: vi.fn(),
    returnToTitle: vi.fn(),
    advance: vi.fn(),
    completeDialogue: vi.fn(),
    selectChoice: vi.fn(),
    rollback: vi.fn(),
    toggleAuto: vi.fn(),
    toggleSkip: vi.fn(),
    toggleHideControls: vi.fn(),
    toggleCleanArt: vi.fn(),
    toggleMute: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    closeInspect: vi.fn(),
    setAudioVolume: vi.fn(),
    setTextSpeed: vi.fn(),
    setAutoDelay: vi.fn(),
    setFontSize: vi.fn(),
    setBoxOpacity: vi.fn(),
    restoreDefaultSettings: vi.fn(),
    showToast: vi.fn(),
    saveSlot: vi.fn().mockResolvedValue(undefined),
    loadSlot: vi.fn().mockResolvedValue(undefined),
    quickSave: vi.fn().mockResolvedValue(undefined),
    quickLoad: vi.fn().mockResolvedValue(undefined),
    replayVoice: vi.fn(),
    resolveDesync: vi.fn(),
    continueGame: vi.fn().mockResolvedValue(undefined),
    deleteSlot: vi.fn().mockResolvedValue(undefined),
    confirmPending: vi.fn().mockResolvedValue(undefined),
    cancelPending: vi.fn(),
    unlockAudio: vi.fn(),
    ...overrides,
  };
}

function q<T extends Element = HTMLElement>(container: Element, selector: string): T {
  const el = container.querySelector<T>(selector);
  expect(el, `expected "${selector}" to be rendered`).not.toBeNull();
  return el!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Phase T7: ControlBar, Hotkeys & Settings Footer (RED phase)', () => {
  describe('Contract 1: ControlBar #btn-save button and action contracts', () => {
    // TASK-player-ui-redesign Pha 4 (§4.3, AC-13): nay #btn-load nằm giữa #btn-save và #btn-qsave.
    it('renders #btn-save with correct aria-label, title, monochrome icon, followed by #btn-load then #btn-qsave', () => {
      const actions = createMockActions();
      const state = createMockState();
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <ControlBar />
        </PlayerUIProvider>,
      );

      const btnSave = q<HTMLButtonElement>(container, '#btn-save');
      expect(btnSave.getAttribute('aria-label')).toBe('Open Save Menu');
      expect(btnSave.getAttribute('title')).toBe('Save');

      const svg = btnSave.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(btnSave.textContent?.trim()).toBe('');

      const btnLoad = q<HTMLButtonElement>(container, '#btn-load');
      const btnQSave = q<HTMLButtonElement>(container, '#btn-qsave');
      expect(btnSave.nextElementSibling).toBe(btnLoad);
      expect(btnLoad.nextElementSibling).toBe(btnQSave);
    });

    it('clicking #btn-save calls actions.openModal with "save"', () => {
      const actions = createMockActions();
      const state = createMockState();
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <ControlBar />
        </PlayerUIProvider>,
      );

      const btnSave = q<HTMLButtonElement>(container, '#btn-save');
      fireEvent.click(btnSave);
      expect(vi.mocked(actions.openModal)).toHaveBeenCalledWith('save');
    });

    it('preserves existing buttons and their click actions (#btn-qsave, #btn-qload, and core actions)', () => {
      const actions = createMockActions();
      const state = createMockState();
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <ControlBar />
        </PlayerUIProvider>,
      );

      const btnQSave = q<HTMLButtonElement>(container, '#btn-qsave');
      fireEvent.click(btnQSave);
      expect(vi.mocked(actions.quickSave)).toHaveBeenCalledTimes(1);

      const btnQLoad = q<HTMLButtonElement>(container, '#btn-qload');
      fireEvent.click(btnQLoad);
      expect(vi.mocked(actions.quickLoad)).toHaveBeenCalledTimes(1);

      const btnBack = q<HTMLButtonElement>(container, '#btn-back');
      fireEvent.click(btnBack);
      expect(vi.mocked(actions.rollback)).toHaveBeenCalledTimes(1);

      const btnAuto = q<HTMLButtonElement>(container, '#btn-auto');
      fireEvent.click(btnAuto);
      expect(vi.mocked(actions.toggleAuto)).toHaveBeenCalledTimes(1);

      const btnSkip = q<HTMLButtonElement>(container, '#btn-skip');
      fireEvent.click(btnSkip);
      expect(vi.mocked(actions.toggleSkip)).toHaveBeenCalledTimes(1);

      const btnLog = q<HTMLButtonElement>(container, '#btn-log');
      fireEvent.click(btnLog);
      expect(vi.mocked(actions.openModal)).toHaveBeenCalledWith('backlog');

      // AC-13: #btn-hide-ui nay là Hide All UI (toggleCleanArt); Hide System UI là #btn-hide-system-ui.
      const btnHide = q<HTMLButtonElement>(container, '#btn-hide-ui');
      fireEvent.click(btnHide);
      expect(vi.mocked(actions.toggleCleanArt)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(actions.toggleHideControls)).not.toHaveBeenCalled();

      const btnMenu = q<HTMLButtonElement>(container, '#btn-menu');
      fireEvent.click(btnMenu);
      expect(vi.mocked(actions.openModal)).toHaveBeenCalledWith('settings');
    });
  });

  describe('Contract 2: Hotkeys in GameplayOverlay (F5, F9, and Modal / Confirm Guards)', () => {
    it('dispatches quickSave on F5 keydown on window and marks defaultPrevented === true', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY', activeModal: 'none' });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const ev = new KeyboardEvent('keydown', { key: 'F5', cancelable: true, bubbles: true });
      window.dispatchEvent(ev);

      expect(ev.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickSave)).toHaveBeenCalledTimes(1);
    });

    it('dispatches quickLoad on F9 keydown on window and marks defaultPrevented === true', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY', activeModal: 'none' });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const ev = new KeyboardEvent('keydown', { key: 'F9', cancelable: true, bubbles: true });
      window.dispatchEvent(ev);

      expect(ev.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickLoad)).toHaveBeenCalledTimes(1);
    });

    it.each(['F5', 'F9'])(
      'prevents default on %s in Clean Art mode so the page never reloads, and only exits Clean Art',
      key => {
        const actions = createMockActions();
        const state = createMockState({
          mode: 'GAMEPLAY',
          activeModal: 'none',
          isCleanArtMode: true,
        });
        render(
          <PlayerUIProvider state={state} actions={actions}>
            <GameplayOverlay />
          </PlayerUIProvider>,
        );

        const ev = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
        window.dispatchEvent(ev);

        expect(ev.defaultPrevented).toBe(true);
        expect(vi.mocked(actions.toggleCleanArt)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(actions.quickSave)).not.toHaveBeenCalled();
        expect(vi.mocked(actions.quickLoad)).not.toHaveBeenCalled();
      },
    );

    it('prevents default on F5/F9 but does NOT call quickSave/quickLoad when activeModal is "settings"', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY', activeModal: 'settings' });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const evF5 = new KeyboardEvent('keydown', { key: 'F5', cancelable: true, bubbles: true });
      window.dispatchEvent(evF5);
      expect(evF5.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickSave)).not.toHaveBeenCalled();

      const evF9 = new KeyboardEvent('keydown', { key: 'F9', cancelable: true, bubbles: true });
      window.dispatchEvent(evF9);
      expect(evF9.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickLoad)).not.toHaveBeenCalled();
    });

    it('prevents default on F5/F9 but does NOT call quickSave/quickLoad when activeModal is "save"', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY', activeModal: 'save' });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const evF5 = new KeyboardEvent('keydown', { key: 'F5', cancelable: true, bubbles: true });
      window.dispatchEvent(evF5);
      expect(evF5.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickSave)).not.toHaveBeenCalled();

      const evF9 = new KeyboardEvent('keydown', { key: 'F9', cancelable: true, bubbles: true });
      window.dispatchEvent(evF9);
      expect(evF9.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickLoad)).not.toHaveBeenCalled();
    });

    it('prevents default on F5/F9 but does NOT call quickSave/quickLoad when pendingConfirm is not null', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
      });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const evF5 = new KeyboardEvent('keydown', { key: 'F5', cancelable: true, bubbles: true });
      window.dispatchEvent(evF5);
      expect(evF5.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickSave)).not.toHaveBeenCalled();

      const evF9 = new KeyboardEvent('keydown', { key: 'F9', cancelable: true, bubbles: true });
      window.dispatchEvent(evF9);
      expect(evF9.defaultPrevented).toBe(true);
      expect(vi.mocked(actions.quickLoad)).not.toHaveBeenCalled();
    });

    it('preserves existing hotkeys such as "a" for toggleAuto (regression guard)', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY', activeModal: 'none' });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const ev = new KeyboardEvent('keydown', { key: 'a', cancelable: true, bubbles: true });
      window.dispatchEvent(ev);
      expect(vi.mocked(actions.toggleAuto)).toHaveBeenCalledTimes(1);
    });
  });

  describe('Contract 3: Quick Load Confirmation Dialog (#quickload-confirm)', () => {
    it('renders #quickload-confirm alertdialog with warning message when pendingConfirm is "quick_load_overwrite"', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
      });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const confirmDialog = q(container, '#quickload-confirm');
      expect(confirmDialog.getAttribute('role')).toBe('alertdialog');

      const msg = q(container, '#quickload-confirm-message');
      expect(msg.textContent?.toLowerCase()).toContain('unsaved progress');
    });

    it('clicking #btn-quickload-confirm calls actions.confirmPending', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
      });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const btnConfirm = q<HTMLButtonElement>(container, '#btn-quickload-confirm');
      fireEvent.click(btnConfirm);
      expect(vi.mocked(actions.confirmPending)).toHaveBeenCalledTimes(1);
    });

    it('clicking #btn-quickload-cancel calls actions.cancelPending', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
      });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const btnCancel = q<HTMLButtonElement>(container, '#btn-quickload-cancel');
      fireEvent.click(btnCancel);
      expect(vi.mocked(actions.cancelPending)).toHaveBeenCalledTimes(1);
    });

    it('Escape keydown while dialog is open calls cancelPending once and does NOT open settings modal', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
      });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const ev = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
      window.dispatchEvent(ev);

      expect(vi.mocked(actions.cancelPending)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(actions.openModal)).not.toHaveBeenCalled();
    });

    it('does not render #quickload-confirm when pendingConfirm is null', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: null,
      });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      expect(container.querySelector('#quickload-confirm')).toBeNull();
    });

    it('suppresses dialogue advance hotkeys (Space, Enter, ArrowRight) while confirmation dialog is open', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
        dialogue: {
          isVisible: true,
          rawText: 'Dialogue line',
          isComplete: true,
          canAdvance: true,
          isSeen: true,
        },
      });
      render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      for (const key of [' ', 'Enter', 'ArrowRight']) {
        const ev = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
        window.dispatchEvent(ev);
      }

      expect(vi.mocked(actions.advance)).not.toHaveBeenCalled();
      expect(vi.mocked(actions.completeDialogue)).not.toHaveBeenCalled();
    });

    it('clicking inside the confirmation dialog does not propagate to #bottom-click-zone (does not advance dialogue)', () => {
      const actions = createMockActions();
      const state = createMockState({
        mode: 'GAMEPLAY',
        activeModal: 'none',
        pendingConfirm: 'quick_load_overwrite',
        dialogue: {
          isVisible: true,
          rawText: 'Dialogue line',
          isComplete: true,
          canAdvance: true,
          isSeen: true,
        },
      });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const confirmDialog = q(container, '#quickload-confirm');
      fireEvent.click(confirmDialog);

      expect(vi.mocked(actions.advance)).not.toHaveBeenCalled();
      expect(vi.mocked(actions.completeDialogue)).not.toHaveBeenCalled();
    });
  });

  describe('Contract 4: Settings Footer (#btn-settings-load)', () => {
    it('renders #btn-settings-load with text "Load Game" in .settings-footer when mode is "GAMEPLAY"', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY' });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameSettingsModal />
        </PlayerUIProvider>,
      );

      const footer = q(container, '.settings-footer');
      const loadBtn = q<HTMLButtonElement>(footer, '#btn-settings-load');
      expect(loadBtn.textContent?.trim()).toBe('Load Game');
    });

    it('clicking #btn-settings-load in GAMEPLAY mode calls actions.openModal with "load"', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'GAMEPLAY' });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameSettingsModal />
        </PlayerUIProvider>,
      );

      const loadBtn = q<HTMLButtonElement>(container, '#btn-settings-load');
      fireEvent.click(loadBtn);
      expect(vi.mocked(actions.openModal)).toHaveBeenCalledWith('load');
    });

    it('does not render #btn-settings-load when mode is "TITLE"', () => {
      const actions = createMockActions();
      const state = createMockState({ mode: 'TITLE' });
      const { container } = render(
        <PlayerUIProvider state={state} actions={actions}>
          <GameSettingsModal />
        </PlayerUIProvider>,
      );

      expect(container.querySelector('#btn-settings-load')).toBeNull();
    });
  });

  describe('Contract 5: Clean Monochrome Iconography and Source Hygiene', () => {
    it('contains no emoji characters in ControlBar, GameplayOverlay with confirm dialog, or GameSettingsModal', () => {
      const actions = createMockActions();
      const stateGameplay = createMockState({
        mode: 'GAMEPLAY',
        pendingConfirm: 'quick_load_overwrite',
      });

      const { container: controlBarContainer } = render(
        <PlayerUIProvider state={stateGameplay} actions={actions}>
          <ControlBar />
        </PlayerUIProvider>,
      );
      expect(controlBarContainer.textContent ?? '').not.toMatch(/\p{Extended_Pictographic}/u);

      const { container: gameplayContainer } = render(
        <PlayerUIProvider state={stateGameplay} actions={actions}>
          <GameplayOverlay />
        </PlayerUIProvider>,
      );
      expect(gameplayContainer.textContent ?? '').not.toMatch(/\p{Extended_Pictographic}/u);

      const { container: settingsContainer } = render(
        <PlayerUIProvider state={stateGameplay} actions={actions}>
          <GameSettingsModal />
        </PlayerUIProvider>,
      );
      expect(settingsContainer.textContent ?? '').not.toMatch(/\p{Extended_Pictographic}/u);
    });

    it('every button rendered has either non-empty text content or an aria-label / title attribute', () => {
      const actions = createMockActions();
      const stateGameplay = createMockState({
        mode: 'GAMEPLAY',
        pendingConfirm: 'quick_load_overwrite',
      });

      const { container } = render(
        <PlayerUIProvider state={stateGameplay} actions={actions}>
          <ControlBar />
          <GameplayOverlay />
          <GameSettingsModal />
        </PlayerUIProvider>,
      );

      const buttons = Array.from(container.querySelectorAll('button'));
      expect(buttons.length).toBeGreaterThan(0);

      for (const btn of buttons) {
        const text = (btn.textContent ?? '').trim();
        const hasAccessibleLabel = btn.hasAttribute('aria-label') || btn.hasAttribute('title');
        expect(
          text !== '' || hasAccessibleLabel,
          `button ${btn.outerHTML} lacks text and aria-label/title`,
        ).toBe(true);
      }
    });

    it('ControlBar.tsx and GameplayOverlay.tsx source files do not contain inline <svg> elements', () => {
      const controlBarSrc = readFileSync(
        resolve(__dirname, '../src/ui/components/ControlBar.tsx'),
        'utf-8',
      );
      expect(controlBarSrc).not.toContain('<svg');

      const gameplayOverlaySrc = readFileSync(
        resolve(__dirname, '../src/ui/components/GameplayOverlay.tsx'),
        'utf-8',
      );
      expect(gameplayOverlaySrc).not.toContain('<svg');
    });
  });
});

// ============================================================================
// TASK-player-ui-redesign Pha 4: Control Bar ngang/dọc (AC-13, AC-14, AC-15).
// "Khung dọc" = display.height > display.width (khung vuông tính là ngang).
// ============================================================================
const LANDSCAPE: PlayerDisplayState = { width: 1920, height: 1080, lockAspectRatio: true };
const SQUARE: PlayerDisplayState = { width: 1080, height: 1080, lockAspectRatio: true };
const PORTRAIT: PlayerDisplayState = { width: 1080, height: 1920, lockAspectRatio: true };

const GROUP_LABELS = ['Playback controls', 'Reading controls', 'System controls'];
const SYSTEM_IDS = ['btn-save', 'btn-load', 'btn-qsave', 'btn-qload', 'btn-menu'];
const EXPECTED_TITLES: Record<string, string> = {
  'btn-back': 'Rollback (Back)',
  'btn-auto': 'Auto Forward (A)',
  'btn-skip': 'Skip (Tab / hold Ctrl)',
  'btn-log': 'Backlog (L)',
  'btn-hide-system-ui': 'Hide System UI (Right Click / G)',
  'btn-hide-ui': 'Hide All UI (H)',
  'btn-save': 'Save',
  'btn-load': 'Load',
  'btn-qsave': 'Quick Save (F5)',
  'btn-qload': 'Quick Load (F9)',
  'btn-menu': 'Settings (Esc)',
};
const MENU_ITEM_LABELS = ['Save Game', 'Load Game', 'Quick Save', 'Quick Load', 'Game Settings'];
const CHOICES: NonNullable<PlayerViewState['activeChoices']> = [
  { text: 'Left', targetScene: 'left', isSatisfied: true },
  { text: 'Right', targetScene: 'right', isSatisfied: true },
];

function renderBar(
  stateOverrides: Partial<PlayerViewState> = {},
  variant: 'dialogue' | 'choice' = 'dialogue',
  actions: PlayerUIActions = createMockActions(),
) {
  const view = render(
    <PlayerUIProvider state={createMockState(stateOverrides)} actions={actions}>
      <ControlBar variant={variant} />
    </PlayerUIProvider>,
  );
  return { ...view, actions };
}

function overlayTree(state: PlayerViewState, actions: PlayerUIActions) {
  return (
    <PlayerUIProvider state={state} actions={actions}>
      <GameplayOverlay />
    </PlayerUIProvider>
  );
}

function renderOverlay(
  stateOverrides: Partial<PlayerViewState> = {},
  actions: PlayerUIActions = createMockActions(),
) {
  const view = render(overlayTree(createMockState(stateOverrides), actions));
  return { ...view, actions };
}

function groupsOf(container: Element): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[role="group"]'));
}

function buttonIds(group: Element): string[] {
  return Array.from(group.querySelectorAll('button')).map(b => b.id);
}

function portraitMenu(container: Element): HTMLElement | null {
  return container.querySelector<HTMLElement>('#portrait-system-menu');
}

function openPortraitMenu(container: Element): HTMLElement {
  fireEvent.click(q<HTMLButtonElement>(container, '#btn-portrait-menu'));
  const menu = portraitMenu(container);
  expect(menu, 'expected #portrait-system-menu to open').not.toBeNull();
  return menu!;
}

function menuItem(container: Element, label: string): HTMLElement {
  const items = Array.from(
    q(container, '#portrait-system-menu').querySelectorAll<HTMLElement>('[role="menuitem"]'),
  );
  const item = items.find(el => el.textContent?.trim() === label);
  expect(item, `expected menuitem "${label}"`).toBeDefined();
  return item!;
}

function expectMenuClosed(container: Element): void {
  expect(portraitMenu(container)).toBeNull();
  const toggle = container.querySelector('#btn-portrait-menu');
  if (toggle) expect(toggle.getAttribute('aria-expanded')).toBe('false');
}

describe('TASK-player-ui-redesign Pha 4: Control Bar layout (AC-13..AC-15)', () => {
  describe('TC-23: landscape dialogue Control Bar groups, order, titles and actions', () => {
    it.each<[string, PlayerDisplayState | undefined]>([
      ['default display (1920x1080)', undefined],
      ['1920x1080', LANDSCAPE],
      ['1080x1080 (square counts as landscape)', SQUARE],
    ])('TC-23: %s renders three labelled groups in order', (_label, display) => {
      const { container } = renderBar(display ? { display } : {});

      const groups = groupsOf(q(container, '#control-bar'));
      expect(groups).toHaveLength(3);
      expect(groups.map(g => g.getAttribute('aria-label'))).toEqual(GROUP_LABELS);
      expect(groups.map(buttonIds)).toEqual([
        ['btn-back', 'btn-auto', 'btn-skip'],
        ['btn-log', 'btn-hide-system-ui', 'btn-hide-ui'],
        ['btn-save', 'btn-load', 'btn-qsave', 'btn-qload', 'btn-menu'],
      ]);
      expect(container.querySelector('#btn-portrait-menu')).toBeNull();
    });

    it('TC-23: every Control Bar button has the AC-13 title', () => {
      const { container } = renderBar({ display: LANDSCAPE });

      for (const [id, title] of Object.entries(EXPECTED_TITLES)) {
        expect(q(container, `#${id}`).getAttribute('title'), `title of #${id}`).toBe(title);
      }
    });

    it('TC-23: #btn-load calls openModal("load")', () => {
      const { container, actions } = renderBar({ display: LANDSCAPE });

      fireEvent.click(q(container, '#btn-load'));
      expect(actions.openModal).toHaveBeenCalledTimes(1);
      expect(actions.openModal).toHaveBeenCalledWith('load');
    });

    it('TC-23: #btn-hide-system-ui calls toggleHideControls (not toggleCleanArt)', () => {
      const { container, actions } = renderBar({ display: LANDSCAPE });

      fireEvent.click(q(container, '#btn-hide-system-ui'));
      expect(actions.toggleHideControls).toHaveBeenCalledTimes(1);
      expect(actions.toggleCleanArt).not.toHaveBeenCalled();
    });

    it('TC-23: #btn-hide-ui calls toggleCleanArt only, never toggleHideControls', () => {
      const { container, actions } = renderBar({ display: LANDSCAPE });

      fireEvent.click(q(container, '#btn-hide-ui'));
      expect(actions.toggleCleanArt).toHaveBeenCalledTimes(1);
      expect(actions.toggleHideControls).not.toHaveBeenCalled();
    });
  });

  describe('TC-24: choice Control Bar drops Auto, Skip, Hide All UI', () => {
    it('TC-24: choice variant keeps the groups and order without #btn-auto, #btn-skip, #btn-hide-ui', () => {
      const { container } = renderBar({ display: LANDSCAPE }, 'choice');

      const groups = groupsOf(q(container, '#control-bar'));
      expect(groups.map(g => g.getAttribute('aria-label'))).toEqual(GROUP_LABELS);
      expect(groups.map(buttonIds)).toEqual([
        ['btn-back'],
        ['btn-log', 'btn-hide-system-ui'],
        ['btn-save', 'btn-load', 'btn-qsave', 'btn-qload', 'btn-menu'],
      ]);
      for (const id of ['btn-auto', 'btn-skip', 'btn-hide-ui']) {
        expect(container.querySelector(`#${id}`)).toBeNull();
      }
    });

    it('TC-24: #choice-controls in GameplayOverlay has #btn-hide-system-ui and #btn-load wired up', () => {
      const { container, actions } = renderOverlay({ activeChoices: CHOICES });
      const bar = q(container, '#choice-controls');

      for (const id of ['btn-auto', 'btn-skip', 'btn-hide-ui']) {
        expect(bar.querySelector(`#${id}`)).toBeNull();
      }
      fireEvent.click(q(bar, '#btn-hide-system-ui'));
      expect(actions.toggleHideControls).toHaveBeenCalledTimes(1);
      fireEvent.click(q(bar, '#btn-load'));
      expect(actions.openModal).toHaveBeenCalledWith('load');
      expect(actions.selectChoice).not.toHaveBeenCalled();
    });
  });

  describe('TC-25: portrait Control Bar replaces the System group with the ⋯ menu', () => {
    it('TC-25: renders #btn-portrait-menu collapsed and no System buttons', () => {
      const { container } = renderBar({ display: PORTRAIT });

      const toggle = q<HTMLButtonElement>(container, '#btn-portrait-menu');
      expect(toggle.getAttribute('aria-haspopup')).toBe('menu');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      for (const id of SYSTEM_IDS) {
        expect(container.querySelector(`#${id}`), `#${id} must not render`).toBeNull();
      }
      expect(portraitMenu(container)).toBeNull();
      for (const id of [
        'btn-back',
        'btn-auto',
        'btn-skip',
        'btn-log',
        'btn-hide-system-ui',
        'btn-hide-ui',
      ]) {
        expect(container.querySelector(`#${id}`), `#${id} stays in portrait`).not.toBeNull();
      }
    });

    it('TC-25: clicking ⋯ opens a role="menu" with the five items in order', () => {
      const { container } = renderBar({ display: PORTRAIT });

      const menu = openPortraitMenu(container);
      expect(q(container, '#btn-portrait-menu').getAttribute('aria-expanded')).toBe('true');
      expect(menu.getAttribute('role')).toBe('menu');
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      expect(items.map(el => el.textContent?.trim())).toEqual(MENU_ITEM_LABELS);
    });

    it.each<[string, string]>([
      ['Save Game', 'save'],
      ['Load Game', 'load'],
      ['Game Settings', 'settings'],
    ])(
      'TC-25: "%s" focuses #btn-portrait-menu, calls openModal("%s") and closes the menu',
      (label, modal) => {
        const focusedAtOpen: Array<string | null> = [];
        const actions = createMockActions({
          openModal: vi.fn(() => {
            focusedAtOpen.push((document.activeElement as HTMLElement | null)?.id ?? null);
          }),
        });
        const { container } = renderBar({ display: PORTRAIT }, 'dialogue', actions);

        openPortraitMenu(container);
        fireEvent.click(menuItem(container, label));

        expect(actions.openModal).toHaveBeenCalledTimes(1);
        expect(actions.openModal).toHaveBeenCalledWith(modal);
        expect(focusedAtOpen).toEqual(['btn-portrait-menu']);
        expectMenuClosed(container);
      },
    );

    it.each<[string, 'quickSave' | 'quickLoad']>([
      ['Quick Save', 'quickSave'],
      ['Quick Load', 'quickLoad'],
    ])('TC-25: "%s" calls %s once and closes the menu', (label, actionName) => {
      const { container, actions } = renderBar({ display: PORTRAIT });

      openPortraitMenu(container);
      fireEvent.click(menuItem(container, label));

      expect(actions[actionName]).toHaveBeenCalledTimes(1);
      expect(actions.openModal).not.toHaveBeenCalled();
      expectMenuClosed(container);
    });
  });

  describe('TC-26: closing the ⋯ menu inside GameplayOverlay', () => {
    it('TC-26: Escape only closes the menu and does not open Settings', () => {
      const { container, actions } = renderOverlay({ display: PORTRAIT });

      openPortraitMenu(container);
      fireEvent.keyDown(document.body, { key: 'Escape', bubbles: true });

      expectMenuClosed(container);
      expect(actions.openModal).not.toHaveBeenCalled();
      expect(actions.closeModal).not.toHaveBeenCalled();
    });

    it('TC-26: clicking #portrait-menu-backdrop only closes the menu (no advance)', () => {
      const { container, actions } = renderOverlay({ display: PORTRAIT });

      openPortraitMenu(container);
      const backdrop = q(container, '#portrait-menu-backdrop');
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);

      expectMenuClosed(container);
      expect(container.querySelector('#portrait-menu-backdrop')).toBeNull();
      expect(actions.advance).not.toHaveBeenCalled();
      expect(actions.completeDialogue).not.toHaveBeenCalled();
    });

    it('TC-26: clicking #portrait-menu-backdrop during choices does not pick a choice', () => {
      const { container, actions } = renderOverlay({
        display: PORTRAIT,
        activeChoices: CHOICES,
      });

      openPortraitMenu(container);
      const backdrop = q(container, '#portrait-menu-backdrop');
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);

      expectMenuClosed(container);
      expect(actions.selectChoice).not.toHaveBeenCalled();
    });

    it('TC-26: pressing ⋯ again (pointerdown then click) closes the menu', () => {
      const { container } = renderOverlay({ display: PORTRAIT });

      openPortraitMenu(container);
      const toggle = q(container, '#btn-portrait-menu');
      fireEvent.pointerDown(toggle);
      fireEvent.click(toggle);

      expectMenuClosed(container);
    });

    it('TC-26: Escape, backdrop and ⋯ close the menu one after another, reopening in between', () => {
      const { container, actions } = renderOverlay({ display: PORTRAIT });

      openPortraitMenu(container);
      fireEvent.keyDown(document.body, { key: 'Escape', bubbles: true });
      expectMenuClosed(container);

      openPortraitMenu(container);
      fireEvent.click(q(container, '#portrait-menu-backdrop'));
      expectMenuClosed(container);

      openPortraitMenu(container);
      const toggle = q(container, '#btn-portrait-menu');
      fireEvent.pointerDown(toggle);
      fireEvent.click(toggle);
      expectMenuClosed(container);

      expect(actions.openModal).not.toHaveBeenCalled();
      expect(actions.advance).not.toHaveBeenCalled();
      expect(actions.completeDialogue).not.toHaveBeenCalled();
    });

    it.each<[string, PlayerDisplayState]>([
      ['1920x1080', LANDSCAPE],
      ['1080x1080', SQUARE],
    ])('TC-26: display %s renders no #btn-portrait-menu', (_label, display) => {
      const { container } = renderOverlay({ display });

      expect(container.querySelector('#btn-portrait-menu')).toBeNull();
      expect(container.querySelector('#btn-save')).not.toBeNull();
    });
  });

  describe('TC-26b: the ⋯ menu closes itself and releases Escape', () => {
    it.each<[string, Partial<PlayerViewState>, (a: PlayerUIActions) => void]>([
      [
        'isControlsHidden: true',
        { isControlsHidden: true },
        a => expect(a.openModal).toHaveBeenCalledWith('settings'),
      ],
      [
        'isCleanArtMode: true',
        { isCleanArtMode: true },
        a => expect(a.toggleCleanArt).toHaveBeenCalledTimes(1),
      ],
      [
        'activeModal: backlog',
        { activeModal: 'backlog' },
        a => expect(a.closeModal).toHaveBeenCalledTimes(1),
      ],
      [
        'pendingConfirm: quick_load_overwrite',
        { pendingConfirm: 'quick_load_overwrite' },
        a => expect(a.cancelPending).toHaveBeenCalledTimes(1),
      ],
      [
        'display 1920x1080',
        { display: LANDSCAPE },
        a => expect(a.openModal).toHaveBeenCalledWith('settings'),
      ],
      [
        'dialogue hidden by script (HIDE_DIALOGUE)',
        {
          dialogue: {
            ...createMockState().dialogue,
            isVisible: false,
          },
        },
        a => expect(a.openModal).toHaveBeenCalledWith('settings'),
      ],
    ])(
      'TC-26b: %s closes the menu and Escape reaches the existing handler',
      (_label, overrides, expectEscapeHandled) => {
        const actions = createMockActions();
        const base = createMockState({ display: PORTRAIT });
        const { container, rerender } = render(overlayTree(base, actions));

        openPortraitMenu(container);

        rerender(overlayTree({ ...base, ...overrides }, actions));
        expectMenuClosed(container);

        fireEvent.keyDown(document.body, { key: 'Escape', bubbles: true });
        expectEscapeHandled(actions);

        // Điều kiện hết: menu vẫn đóng (không mở lại từ state cũ).
        rerender(overlayTree(base, actions));
        expectMenuClosed(container);
        expect(container.querySelector('#btn-portrait-menu')).not.toBeNull();
      },
    );
  });
});
