import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { TitleScreen } from '../src/ui/components/TitleScreen';

function createMockState(overrides: Partial<PlayerViewState> = {}): PlayerViewState {
  return {
    mode: 'TITLE',
    playbackMode: 'NORMAL',
    isControlsHidden: false,
    isCleanArtMode: false,
    isAwaitingPauseAdvance: false,
    dialogue: {
      isVisible: false,
      speakerName: undefined,
      speakerColorHex: undefined,
      rawText: '',
      isComplete: false,
      canAdvance: false,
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

function renderTitleScreen(
  stateOverrides: Partial<PlayerViewState> = {},
  actions: PlayerUIActions = createMockActions(),
) {
  const state = createMockState(stateOverrides);
  const utils = render(
    <PlayerUIProvider state={state} actions={actions}>
      <TitleScreen />
    </PlayerUIProvider>,
  );
  return { ...utils, actions, state };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function openCredits(container: Element): HTMLElement {
  const creditsBtn = container.querySelector<HTMLButtonElement>('#btn-credits');
  expect(creditsBtn).not.toBeNull();
  fireEvent.click(creditsBtn!);
  const screen = container.querySelector<HTMLElement>('#credits-screen');
  expect(screen).not.toBeNull();
  return screen!;
}

describe('TitleScreen component (Phase T5 RED)', () => {
  describe('Requirement 1 & 10: Heading and Logo rendering', () => {
    it('renders fallback title "Visual Novel" in h1.title-screen-heading inside #title-menu-column', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Visual Novel' },
      });
      const column = container.querySelector('#title-menu-column');
      expect(column).not.toBeNull();
      const heading = column!.querySelector('h1.title-screen-heading');
      expect(heading).not.toBeNull();
      expect(heading!.textContent?.trim()).toBe('Visual Novel');
      expect(heading!.querySelector('#title-logo')).toBeNull();
    });

    it('renders custom title text in h1.title-screen-heading when logoUrl is not provided', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall Memories' },
      });
      const column = container.querySelector('#title-menu-column');
      expect(column).not.toBeNull();
      const heading = column!.querySelector('h1.title-screen-heading');
      expect(heading).not.toBeNull();
      expect(heading!.textContent?.trim()).toBe('Starfall Memories');
      expect(heading!.querySelector('#title-logo')).toBeNull();
    });

    it('renders h1 containing img#title-logo when logoUrl is provided, without separate title text', () => {
      const { container } = renderTitleScreen({
        titleConfig: {
          title: 'Starfall Memories',
          logoUrl: 'https://cdn.example.com/assets/logo.png',
        },
      });
      const heading = container.querySelector('#title-menu-column h1.title-screen-heading');
      expect(heading).not.toBeNull();
      const logo = heading!.querySelector<HTMLImageElement>('img#title-logo');
      expect(logo).not.toBeNull();
      expect(logo!.getAttribute('src')).toBe('https://cdn.example.com/assets/logo.png');
      expect(logo!.getAttribute('alt')).toBe('Starfall Memories');
      expect(heading!.textContent?.trim()).toBe('');
    });
  });

  describe('Requirement 2: Logo load error handling', () => {
    it('replaces broken img#title-logo with title text when image error event fires', () => {
      const { container } = renderTitleScreen({
        titleConfig: {
          title: 'Starfall Memories',
          logoUrl: 'https://cdn.example.com/assets/corrupted-logo.png',
        },
      });
      const heading = container.querySelector('#title-menu-column h1.title-screen-heading');
      expect(heading).not.toBeNull();
      const logo = heading!.querySelector('img#title-logo');
      expect(logo).not.toBeNull();

      fireEvent.error(logo!);

      expect(heading!.querySelector('img#title-logo')).toBeNull();
      expect(heading!.textContent?.trim()).toBe('Starfall Memories');
    });
  });

  describe('Requirement 3: Background styling', () => {
    it('adds has-background class and background-image style when backgroundUrl is set', () => {
      const bgUrl = 'https://cdn.example.com/assets/title-bg.jpg';
      const { container } = renderTitleScreen({
        titleConfig: {
          title: 'Starfall Memories',
          backgroundUrl: bgUrl,
        },
      });
      const root = container.querySelector<HTMLElement>('#title-screen');
      expect(root).not.toBeNull();
      expect(root!.classList.contains('has-background')).toBe(true);
      const bgStyle = root!.style.backgroundImage || root!.getAttribute('style') || '';
      expect(bgStyle).toContain(bgUrl);
    });

    it('does not have has-background class or background-image inline style when backgroundUrl is absent', () => {
      const { container } = renderTitleScreen({
        titleConfig: {
          title: 'Starfall Memories',
        },
      });
      const root = container.querySelector<HTMLElement>('#title-screen');
      expect(root).not.toBeNull();
      expect(root!.classList.contains('has-background')).toBe(false);
      const bgStyle = root!.style.backgroundImage || '';
      expect(bgStyle).toBe('');
    });
  });

  describe('Requirement 4: Menu button order (AC-05)', () => {
    it('TC-09: without save data renders New Game, Load Game, Settings, Credits, Exit in order and no Continue', () => {
      const { container } = renderTitleScreen({ hasSaveData: false });
      const buttonIds = Array.from(container.querySelectorAll('#title-screen button')).map(
        btn => btn.id,
      );
      expect(buttonIds).toEqual([
        'btn-new-game',
        'btn-load-game',
        'btn-settings',
        'btn-credits',
        'btn-exit',
      ]);
    });

    it('TC-09: with save data renders Continue first, then New Game, Load Game, Settings, Credits, Exit', () => {
      const { container } = renderTitleScreen({ hasSaveData: true });
      const buttonIds = Array.from(container.querySelectorAll('#title-screen button')).map(
        btn => btn.id,
      );
      expect(buttonIds).toEqual([
        'btn-continue',
        'btn-new-game',
        'btn-load-game',
        'btn-settings',
        'btn-credits',
        'btn-exit',
      ]);
    });
  });

  describe('Requirement 5: Continue Game button visibility and action (AC-05)', () => {
    it('TC-09: does not render #btn-continue at all when hasSaveData is false', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({ hasSaveData: false }, actions);
      expect(container.querySelector('#btn-continue')).toBeNull();
      expect(actions.continueGame).not.toHaveBeenCalled();
    });

    it('TC-09: enables #btn-continue and dispatches actions.continueGame once when hasSaveData is true', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({ hasSaveData: true }, actions);
      const continueBtn = container.querySelector<HTMLButtonElement>('#btn-continue');
      expect(continueBtn).not.toBeNull();
      expect(continueBtn!.disabled).toBe(false);

      fireEvent.click(continueBtn!);
      expect(actions.continueGame).toHaveBeenCalledTimes(1);
    });
  });

  describe('Requirement 6: Menu navigation button click actions', () => {
    it('dispatches startNewGame on #btn-new-game click', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({}, actions);
      const newGameBtn = container.querySelector<HTMLButtonElement>('#btn-new-game');
      expect(newGameBtn).not.toBeNull();

      fireEvent.click(newGameBtn!);
      expect(actions.startNewGame).toHaveBeenCalledTimes(1);
    });

    it('dispatches openModal("load") on #btn-load-game click', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({}, actions);
      const loadGameBtn = container.querySelector<HTMLButtonElement>('#btn-load-game');
      expect(loadGameBtn).not.toBeNull();

      fireEvent.click(loadGameBtn!);
      expect(actions.openModal).toHaveBeenCalledWith('load');
    });

    it('dispatches openModal("settings") on #btn-settings click', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({}, actions);
      const settingsBtn = container.querySelector<HTMLButtonElement>('#btn-settings');
      expect(settingsBtn).not.toBeNull();

      fireEvent.click(settingsBtn!);
      expect(actions.openModal).toHaveBeenCalledWith('settings');
    });
  });

  describe('Requirement 7: Footer version display', () => {
    it('renders #title-version with version text when titleConfig.version is defined', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', version: '1.2.0' },
      });
      const versionEl = container.querySelector('#title-version');
      expect(versionEl).not.toBeNull();
      expect(versionEl!.textContent).toContain('1.2.0');
    });

    it('does not render #title-version when titleConfig.version is omitted', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall' },
      });
      expect(container.querySelector('#title-version')).toBeNull();
    });
  });

  describe('Requirement 8: Autoplay audio unlock on user interaction', () => {
    it('dispatches unlockAudio on pointerdown on #title-screen', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({}, actions);
      const root = container.querySelector('#title-screen');
      expect(root).not.toBeNull();

      fireEvent.pointerDown(root!);
      expect(actions.unlockAudio).toHaveBeenCalled();
    });

    it('dispatches unlockAudio on keydown on #title-screen', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({}, actions);
      const root = container.querySelector('#title-screen');
      expect(root).not.toBeNull();

      fireEvent.keyDown(root!, { key: 'a', code: 'KeyA' });
      expect(actions.unlockAudio).toHaveBeenCalled();
    });

    it('dispatches unlockAudio on window keydown before element focus', () => {
      const actions = createMockActions();
      renderTitleScreen({}, actions);

      fireEvent.keyDown(window, { key: ' ', code: 'Space' });
      expect(actions.unlockAudio).toHaveBeenCalled();
    });

    it('removes window keydown listener when TitleScreen unmounts', () => {
      const actions = createMockActions();
      const { unmount } = renderTitleScreen({}, actions);

      unmount();
      vi.mocked(actions.unlockAudio).mockClear();

      fireEvent.keyDown(window, { key: 'Enter', code: 'Enter' });
      expect(actions.unlockAudio).not.toHaveBeenCalled();
    });
  });

  describe('Requirement 9: UI hygiene and accessibility', () => {
    it('contains no emoji characters in textContent across the entire title screen', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall Memories', version: '1.0.0' },
        hasSaveData: true,
      });
      const root = container.querySelector('#title-screen');
      expect(root).not.toBeNull();
      const emojiRegex = /\p{Extended_Pictographic}/u;
      expect(root!.textContent).not.toMatch(emojiRegex);
    });

    it('ensures every button has readable text or an aria-label attribute', () => {
      const { container } = renderTitleScreen({ hasSaveData: true });
      const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
      expect(buttons.length).toBeGreaterThan(0);

      for (const btn of buttons) {
        const text = btn.textContent?.trim() ?? '';
        const ariaLabel = btn.getAttribute('aria-label')?.trim() ?? '';
        expect(
          text.length > 0 || ariaLabel.length > 0,
          `Button #${btn.id || 'unknown'} must have either text or aria-label`,
        ).toBe(true);
      }
    });
  });
});

describe('TitleScreen Credits and Exit (TASK-player-ui-redesign Phase 2 RED)', () => {
  describe('AC-06: version label', () => {
    it('TC-10: prefixes "v" to a bare version: "1.2.0" -> "v1.2.0"', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', version: '1.2.0' },
      });
      expect(container.querySelector('#title-version')?.textContent?.trim()).toBe('v1.2.0');
    });

    it('TC-10: keeps a version that already starts with lowercase "v": "v2" -> "v2"', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', version: 'v2' },
      });
      expect(container.querySelector('#title-version')?.textContent?.trim()).toBe('v2');
    });

    it('TC-10: keeps a version that already starts with uppercase "V": "V3" -> "V3"', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', version: 'V3' },
      });
      expect(container.querySelector('#title-version')?.textContent?.trim()).toBe('V3');
    });

    it('TC-10: renders no #title-version when version is absent', () => {
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      expect(container.querySelector('#title-version')).toBeNull();
    });
  });

  describe('AC-07: Credits screen content', () => {
    it('TC-11: clicking Credits replaces the menu with #credits-screen', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', author: 'A', version: '1.2.0', credits: 'x' },
      });
      openCredits(container);
      expect(container.querySelector('#btn-new-game')).toBeNull();
      expect(container.querySelector('#btn-credits')).toBeNull();
    });

    it('TC-11: shows "Credits & About", the game title, "By A", the version label and the credits text with line breaks', () => {
      const { container } = renderTitleScreen({
        titleConfig: {
          title: 'Starfall Memories',
          author: 'A',
          version: '1.2.0',
          credits: 'Story: A\nMusic: B',
        },
      });
      const screen = openCredits(container);
      const text = screen.textContent ?? '';
      expect(text).toContain('Credits & About');
      expect(text).toContain('Starfall Memories');
      expect(text).toContain('By A');
      expect(text).toContain('v1.2.0');

      const body = screen.querySelector('#credits-body');
      expect(body).not.toBeNull();
      expect(body!.textContent).toContain('Story: A\nMusic: B');
    });

    it('TC-11: applies the AC-06 version rule on the Credits screen ("V3" stays "V3")', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', version: 'V3' },
      });
      const screen = openCredits(container);
      expect(screen.textContent).toContain('V3');
      expect(screen.textContent).not.toContain('vV3');
    });

    it('TC-11: moves focus to #btn-credits-back when Credits opens', () => {
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      openCredits(container);
      const back = container.querySelector('#btn-credits-back');
      expect(back).not.toBeNull();
      expect(document.activeElement).toBe(back);
    });

    it('TC-11: opening Credits dispatches no PlayerUI action (no audio action, mode stays TITLE)', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen(
        { titleConfig: { title: 'Starfall', author: 'A', credits: 'x' } },
        actions,
      );
      openCredits(container);

      expect(actions.unlockAudio).not.toHaveBeenCalled();
      expect(actions.toggleMute).not.toHaveBeenCalled();
      expect(actions.setAudioVolume).not.toHaveBeenCalled();
      expect(actions.replayVoice).not.toHaveBeenCalled();
      for (const [name, fn] of Object.entries(actions)) {
        expect(
          vi.mocked(fn as () => void),
          `action ${name} must not be called`,
        ).not.toHaveBeenCalled();
      }
    });

    it('TC-12: without author, version or credits shows only "Credits & About", the title and Back', () => {
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      const screen = openCredits(container);
      const text = screen.textContent ?? '';
      expect(text).toContain('Credits & About');
      expect(text).toContain('Starfall');
      expect(text).not.toContain('By ');
      expect(text).not.toMatch(/\bv\d/i);
      expect(screen.querySelector('#credits-body')).toBeNull();
      const buttons = Array.from(screen.querySelectorAll('button')).map(btn => btn.id);
      expect(buttons).toEqual(['btn-credits-back']);
    });

    it('TC-12: renders credits markup as literal text, not as HTML elements', () => {
      const { container } = renderTitleScreen({
        titleConfig: { title: 'Starfall', credits: '<b>x</b>' },
      });
      const screen = openCredits(container);
      const body = screen.querySelector('#credits-body');
      expect(body).not.toBeNull();
      expect(body!.textContent?.trim()).toBe('<b>x</b>');
      expect(body!.querySelector('b')).toBeNull();
    });
  });

  describe('AC-08: leaving Credits', () => {
    it('TC-13: Back returns to the menu and focuses #btn-credits', () => {
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      openCredits(container);
      fireEvent.click(container.querySelector('#btn-credits-back')!);

      expect(container.querySelector('#credits-screen')).toBeNull();
      expect(container.querySelector('#btn-new-game')).not.toBeNull();
      const creditsBtn = container.querySelector('#btn-credits');
      expect(creditsBtn).not.toBeNull();
      expect(document.activeElement).toBe(creditsBtn);
    });

    it('TC-11/TC-13: focus moves without scrolling the scaled stage (preventScroll)', () => {
      const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      openCredits(container);
      fireEvent.click(container.querySelector('#btn-credits-back')!);

      expect(focusSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      for (const call of focusSpy.mock.calls) {
        expect(call[0]).toEqual({ preventScroll: true });
      }
    });

    it('TC-13: Escape on Credits returns to the menu and focuses #btn-credits', () => {
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      openCredits(container);
      fireEvent.click(container.querySelector('#btn-credits-back')!);
      openCredits(container);

      fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape', code: 'Escape' });

      expect(container.querySelector('#credits-screen')).toBeNull();
      expect(container.querySelector('#btn-new-game')).not.toBeNull();
      expect(document.activeElement).toBe(container.querySelector('#btn-credits'));
    });

    it('TC-13: Escape on the Title menu changes nothing', () => {
      const actions = createMockActions();
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } }, actions);
      const before = Array.from(container.querySelectorAll('#title-screen button')).map(b => b.id);
      expect(before).toContain('btn-credits');

      fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });

      const after = Array.from(container.querySelectorAll('#title-screen button')).map(b => b.id);
      expect(after).toEqual(before);
      expect(container.querySelector('#credits-screen')).toBeNull();
      expect(container.querySelector('#exit-screen')).toBeNull();
      expect(actions.openModal).not.toHaveBeenCalled();
      expect(actions.returnToTitle).not.toHaveBeenCalled();
    });
  });

  describe('AC-09: Exit', () => {
    it('TC-14: two quick Exit clicks call window.close once; menu stays until 300 ms, then #exit-screen replaces it', () => {
      vi.useFakeTimers();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
      const { container } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      const exitBtn = container.querySelector<HTMLButtonElement>('#btn-exit');
      expect(exitBtn).not.toBeNull();

      fireEvent.click(exitBtn!);
      fireEvent.click(exitBtn!);
      expect(closeSpy).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(299);
      });
      expect(container.querySelector('#exit-screen')).toBeNull();
      expect(container.querySelector('#btn-new-game')).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      const exitScreen = container.querySelector('#exit-screen');
      expect(exitScreen).not.toBeNull();
      expect(exitScreen!.textContent?.trim()).toBe('You can close this tab now.');
      expect(container.querySelectorAll('button')).toHaveLength(0);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    it('TC-15: unmounting before 300 ms after Exit cancels the timer without errors', () => {
      vi.useFakeTimers();
      const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { container, unmount } = renderTitleScreen({ titleConfig: { title: 'Starfall' } });
      const exitBtn = container.querySelector<HTMLButtonElement>('#btn-exit');
      expect(exitBtn).not.toBeNull();

      fireEvent.click(exitBtn!);
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      act(() => {
        vi.advanceTimersByTime(100);
      });
      unmount();
      expect(vi.getTimerCount()).toBe(0);

      expect(() => {
        act(() => {
          vi.advanceTimersByTime(500);
        });
      }).not.toThrow();
      expect(errorSpy).not.toHaveBeenCalled();
    });
  });
});
