// ============================================================================
// TASK-APPLY-SETTINGS, Pha 2, AC-09: ChoiceOverlay theo settings.unmetChoiceDisplay.
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 2 (AC-09, TC-19, TC-20).
//
// 'hidden': không render lựa chọn không đủ điều kiện, badge đánh theo vị trí hiển thị,
// click / phím số / Enter chọn đúng chỉ số GỐC trong activeChoices.
// 'disabled': như hiện tại (hiện mờ, không chọn được).
// ============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { ChoiceOverlay } from '../src/ui/components/ChoiceOverlay';

type UnmetChoiceDisplay = 'hidden' | 'disabled';

function createMockState(
  unmetChoiceDisplay: UnmetChoiceDisplay,
  overrides: Partial<PlayerViewState> = {},
): PlayerViewState {
  return {
    mode: 'GAMEPLAY',
    playbackMode: 'NORMAL',
    isControlsHidden: false,
    isCleanArtMode: false,
    isAwaitingPauseAdvance: false,
    dialogue: {
      isVisible: false,
      rawText: '',
      isComplete: true,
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
      unmetChoiceDisplay,
    },
    activeToast: null,
    titleConfig: { title: 'Visual Novel' },
    hasSaveData: false,
    pendingConfirm: null,
    audio: {
      masterVolume: 1.0,
      channelVolumes: { music: 0.8, sound: 0.8, voice: 1.0, ambience: 1.0 },
      isMuted: false,
      currentTracks: {},
    },
    backlog: [],
    saveSlots: [null, null, null, null, null, null],
    quickSaveSlot: null,
    ...overrides,
  };
}

function createMockActions(): PlayerUIActions {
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
  };
}

type Choices = NonNullable<PlayerViewState['activeChoices']>;

const MIDDLE_UNMET: Choices = [
  { text: 'Go left', targetScene: 'left', isSatisfied: true },
  { text: 'Use the key', targetScene: 'door', isSatisfied: false },
  { text: 'Go right', targetScene: 'right', isSatisfied: true },
];

const FIRST_UNMET: Choices = [
  { text: 'Use the key', targetScene: 'door', isSatisfied: false },
  { text: 'Go left', targetScene: 'left', isSatisfied: true },
  { text: 'Go right', targetScene: 'right', isSatisfied: true },
];

const ALL_UNMET: Choices = [
  { text: 'Use the key', targetScene: 'door', isSatisfied: false },
  { text: 'Pay the toll', targetScene: 'bridge', isSatisfied: false },
];

function renderOverlay(mode: UnmetChoiceDisplay, choices: Choices) {
  const actions = createMockActions();
  const view = render(
    <PlayerUIProvider state={createMockState(mode, { activeChoices: choices })} actions={actions}>
      <ChoiceOverlay />
    </PlayerUIProvider>,
  );
  const buttons = () => Array.from(view.container.querySelectorAll('.choice-button'));
  return { ...view, actions, buttons };
}

function badgeTexts(buttons: Element[]): string[] {
  return buttons.map(b => b.querySelector('.choice-badge')?.textContent ?? '');
}

function choiceTexts(buttons: Element[]): string[] {
  return buttons.map(b => b.querySelector('.choice-text')?.textContent ?? '');
}

describe('TASK-APPLY-SETTINGS AC-09: ChoiceOverlay unmetChoiceDisplay', () => {
  afterEach(() => {
    cleanup();
  });

  describe("TC-19: 'hidden'", () => {
    it('TC-19: renders only the 2 satisfied choices with badges [1], [2]', () => {
      const { buttons } = renderOverlay('hidden', MIDDLE_UNMET);

      expect(buttons()).toHaveLength(2);
      expect(choiceTexts(buttons())).toEqual(['Go left', 'Go right']);
      expect(badgeTexts(buttons())).toEqual(['[1]', '[2]']);
      expect(buttons().some(b => (b as HTMLButtonElement).disabled)).toBe(false);
    });

    it('TC-19: clicking the 2nd visible button selects the original index 2', () => {
      const { buttons, actions } = renderOverlay('hidden', MIDDLE_UNMET);

      const second = buttons()[1];
      expect(second).toBeDefined();
      fireEvent.click(second!);

      expect(actions.selectChoice).toHaveBeenCalledTimes(1);
      expect(actions.selectChoice).toHaveBeenCalledWith(2);
    });

    it('TC-19: clicking the 1st visible button selects the original index 0', () => {
      const { buttons, actions } = renderOverlay('hidden', MIDDLE_UNMET);
      fireEvent.click(buttons()[0]!);
      expect(actions.selectChoice).toHaveBeenCalledWith(0);
    });

    it('TC-19: number key 2 selects the original index 2', () => {
      const { actions } = renderOverlay('hidden', MIDDLE_UNMET);

      fireEvent.keyDown(window, { key: '2' });

      expect(actions.selectChoice).toHaveBeenCalledTimes(1);
      expect(actions.selectChoice).toHaveBeenCalledWith(2);
    });

    it('TC-19: a number key beyond the visible count does nothing', () => {
      const { actions } = renderOverlay('hidden', MIDDLE_UNMET);

      fireEvent.keyDown(window, { key: '3' });

      expect(actions.selectChoice).not.toHaveBeenCalled();
    });

    it('TC-19: ArrowDown then Enter selects the 2nd visible choice (original index 2)', () => {
      const { actions } = renderOverlay('hidden', MIDDLE_UNMET);

      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(window, { key: 'Enter' });

      expect(actions.selectChoice).toHaveBeenCalledTimes(1);
      expect(actions.selectChoice).toHaveBeenCalledWith(2);
    });

    it('TC-19: ArrowDown wraps over visible choices only', () => {
      const { actions } = renderOverlay('hidden', MIDDLE_UNMET);

      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(window, { key: 'Enter' });

      expect(actions.selectChoice).toHaveBeenCalledWith(0);
    });

    it('TC-19: Enter with the initial focus picks the first visible choice when the first is unmet', () => {
      const { actions, buttons } = renderOverlay('hidden', FIRST_UNMET);

      expect(badgeTexts(buttons())).toEqual(['[1]', '[2]']);
      fireEvent.keyDown(window, { key: 'Enter' });
      fireEvent.keyDown(window, { key: '1' });

      expect(actions.selectChoice).toHaveBeenNthCalledWith(1, 1);
      expect(actions.selectChoice).toHaveBeenNthCalledWith(2, 1);
    });

    it('TC-19: does not show the emergency rollback while some choice is available', () => {
      const { container } = renderOverlay('hidden', MIDDLE_UNMET);
      expect(container.querySelector('#btn-emergency-rollback')).toBeNull();
    });
  });

  describe("TC-20: 'hidden' with every choice unmet, and 'disabled'", () => {
    it('TC-20: hidden + all unmet -> no .choice-button, Rollback is shown', () => {
      const { container, buttons, actions } = renderOverlay('hidden', ALL_UNMET);

      expect(buttons()).toHaveLength(0);
      const rollback = container.querySelector('#btn-emergency-rollback');
      expect(rollback).not.toBeNull();

      fireEvent.click(rollback!);
      expect(actions.rollback).toHaveBeenCalledTimes(1);
    });

    it('TC-20: hidden + all unmet -> number keys and Enter select nothing', () => {
      const { actions } = renderOverlay('hidden', ALL_UNMET);

      fireEvent.keyDown(window, { key: '1' });
      fireEvent.keyDown(window, { key: 'Enter' });

      expect(actions.selectChoice).not.toHaveBeenCalled();
    });

    it('TC-20: disabled -> all 3 choices rendered, the unmet one disabled, badges by original index', () => {
      const { buttons } = renderOverlay('disabled', MIDDLE_UNMET);

      expect(buttons()).toHaveLength(3);
      expect(choiceTexts(buttons())).toEqual(['Go left', 'Use the key', 'Go right']);
      expect(badgeTexts(buttons())).toEqual(['[1]', '[2]', '[3]']);
      expect(buttons().map(b => (b as HTMLButtonElement).disabled)).toEqual([false, true, false]);
    });

    it('TC-20: disabled -> key 2 selects nothing, key 3 selects index 2', () => {
      const { actions } = renderOverlay('disabled', MIDDLE_UNMET);

      fireEvent.keyDown(window, { key: '2' });
      expect(actions.selectChoice).not.toHaveBeenCalled();

      fireEvent.keyDown(window, { key: '3' });
      expect(actions.selectChoice).toHaveBeenCalledWith(2);
    });

    it('TC-20: disabled + all unmet -> disabled buttons and Rollback, as before', () => {
      const { container, buttons } = renderOverlay('disabled', ALL_UNMET);

      expect(buttons()).toHaveLength(2);
      expect(buttons().every(b => (b as HTMLButtonElement).disabled)).toBe(true);
      expect(container.querySelector('#btn-emergency-rollback')).not.toBeNull();
    });
  });
});
