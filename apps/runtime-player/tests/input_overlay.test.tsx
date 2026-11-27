// TASK-dsl-input-command, Pha 6: overlay nhập chuỗi (AC-12, TC-21 → TC-23, TC-25).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { GameplayOverlay } from '../src/ui/components/GameplayOverlay';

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
      rawText: 'Sample text',
      isComplete: true,
      canAdvance: true,
      isSeen: false,
    },
    activeChoices: null,
    activeInput: null,
    activeInspectModal: null,
    activeModal: 'none',
    settings: {
      textSpeed: 24,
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
        music: 1.0,
        sound: 1.0,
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
    submitInput: vi.fn(),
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
    saveSlot: vi.fn(),
    loadSlot: vi.fn(),
    quickSave: vi.fn(),
    quickLoad: vi.fn(),
    replayVoice: vi.fn(),
    resolveDesync: vi.fn(),
    continueGame: vi.fn(),
    deleteSlot: vi.fn(),
    confirmPending: vi.fn(),
    cancelPending: vi.fn(),
    unlockAudio: vi.fn(),
    ...overrides,
  };
}

const ACTIVE_INPUT: NonNullable<PlayerViewState['activeInput']> = {
  prompt: 'Tên?',
  defaultValue: 'Ren',
};

function renderOverlay(stateOverrides: Partial<PlayerViewState>, actions = createMockActions()) {
  const view = render(
    <PlayerUIProvider state={createMockState(stateOverrides)} actions={actions}>
      <GameplayOverlay />
    </PlayerUIProvider>,
  );
  return { ...view, actions };
}

function getTextInput(container: Element): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('#input-overlay input[type="text"]');
  expect(input).not.toBeNull();
  return input!;
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  fireEvent.input(input, { target: { value } });
  fireEvent.change(input, { target: { value } });
}

describe('Input overlay (TASK-dsl-input-command, Pha 6)', () => {
  afterEach(() => {
    cleanup();
  });

  describe('TC-21: render', () => {
    it('TC-21: renders #input-overlay with the prompt, a focused text box filled with defaultValue and a Confirm button', () => {
      const { container } = renderOverlay({ activeInput: ACTIVE_INPUT });
      const overlay = container.querySelector('#input-overlay');
      expect(overlay).not.toBeNull();
      expect(overlay?.textContent).toContain('Tên?');

      const input = getTextInput(container);
      expect(input.value).toBe('Ren');
      expect(document.activeElement).toBe(input);

      const confirm = screen.getByRole('button', { name: 'Confirm' });
      expect(overlay?.contains(confirm)).toBe(true);
    });

    it('TC-21: does not render #input-overlay when activeInput is null', () => {
      const { container } = renderOverlay({ activeInput: null });
      expect(container.querySelector('#input-overlay')).toBeNull();
    });
  });

  describe('TC-22: submit and typing inside the box', () => {
    it('TC-22: Enter inside the box submits the typed value exactly once', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      const input = getTextInput(container);
      typeInto(input, 'Kai');

      // Trình duyệt: Enter trong ô của form gây implicit submission (sự kiện submit trên form).
      // jsdom không tự làm bước này, nên test bắn keydown rồi submit như trình duyệt.
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(input.form).not.toBeNull();
      fireEvent.submit(input.form!);

      expect(actions.submitInput).toHaveBeenCalledTimes(1);
      expect(actions.submitInput).toHaveBeenCalledWith('Kai');
    });

    it('TC-22: clicking Confirm submits the typed value', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      const input = getTextInput(container);
      typeInto(input, 'Kai');

      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

      expect(actions.submitInput).toHaveBeenCalledTimes(1);
      expect(actions.submitInput).toHaveBeenCalledWith('Kai');
    });

    it('TC-22: keys typed inside the box do not trigger gameplay shortcuts', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      const input = getTextInput(container);

      for (const key of ['h', 'a', 's', 'l', ' ', 'Enter']) {
        fireEvent.keyDown(input, { key });
      }

      expect(actions.toggleCleanArt).not.toHaveBeenCalled();
      expect(actions.toggleHideControls).not.toHaveBeenCalled();
      expect(actions.toggleAuto).not.toHaveBeenCalled();
      expect(actions.toggleSkip).not.toHaveBeenCalled();
      expect(actions.openModal).not.toHaveBeenCalled();
      expect(actions.advance).not.toHaveBeenCalled();
      expect(actions.completeDialogue).not.toHaveBeenCalled();
    });
  });

  describe('TC-23: gameplay keys outside the box while the overlay is open', () => {
    it('TC-23: Space, Enter and ArrowRight on window do not advance a completed dialogue', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      expect(container.querySelector('#input-overlay')).not.toBeNull();

      for (const key of [' ', 'Enter', 'ArrowRight']) {
        fireEvent.keyDown(window, { key });
      }

      expect(actions.advance).not.toHaveBeenCalled();
      expect(actions.completeDialogue).not.toHaveBeenCalled();
    });

    it('TC-23: Space, Enter and ArrowRight on document.body do not complete a typing dialogue', () => {
      const base = createMockState();
      const { container, actions } = renderOverlay({
        activeInput: ACTIVE_INPUT,
        dialogue: { ...base.dialogue, isComplete: false },
      });
      expect(container.querySelector('#input-overlay')).not.toBeNull();

      for (const key of [' ', 'Enter', 'ArrowRight']) {
        fireEvent.keyDown(document.body, { key });
      }

      expect(actions.advance).not.toHaveBeenCalled();
      expect(actions.completeDialogue).not.toHaveBeenCalled();
    });

    it('TC-23: ArrowLeft outside the box rolls back', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      expect(container.querySelector('#input-overlay')).not.toBeNull();

      fireEvent.keyDown(document.body, { key: 'ArrowLeft' });

      expect(actions.rollback).toHaveBeenCalledTimes(1);
    });

    it('TC-23: Escape outside the box opens Settings', () => {
      const { container, actions } = renderOverlay({ activeInput: ACTIVE_INPUT });
      expect(container.querySelector('#input-overlay')).not.toBeNull();

      fireEvent.keyDown(window, { key: 'Escape' });

      expect(actions.openModal).toHaveBeenCalledWith('settings');
    });
  });

  describe('TC-25: two consecutive INPUT instructions', () => {
    it('TC-25: switching activeInput to a new prompt without going through null resets the box to the new defaultValue and refocuses it', () => {
      const actions = createMockActions();
      const { container, rerender } = renderOverlay({ activeInput: ACTIVE_INPUT }, actions);
      typeInto(getTextInput(container), 'Kai');

      rerender(
        <PlayerUIProvider
          state={createMockState({ activeInput: { prompt: 'Mật mã?', defaultValue: '0000' } })}
          actions={actions}
        >
          <GameplayOverlay />
        </PlayerUIProvider>,
      );

      const overlay = container.querySelector('#input-overlay');
      expect(overlay).not.toBeNull();
      expect(overlay?.textContent).toContain('Mật mã?');

      const input = getTextInput(container);
      expect(input.value).toBe('0000');
      expect(input.value).not.toBe('Kai');
      expect(document.activeElement).toBe(input);
    });
  });
});
