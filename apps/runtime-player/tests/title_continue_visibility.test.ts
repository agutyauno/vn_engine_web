// Nút Continue trên màn Title (AC-05, TASK-player-ui-redesign Pha 2): chưa có save thì nút
// không có trong DOM (thay cho hành vi cũ là hiện nút bị vô hiệu); có save thì nút đứng đầu
// menu, dùng được và bấm gọi continueGame(). File .ts nên dựng cây bằng h() thay cho JSX.
import { h } from 'preact';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { TitleScreen } from '../src/ui/components/TitleScreen';

function createState(hasSaveData: boolean): PlayerViewState {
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
    hasSaveData,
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
  };
}

function createActions(): PlayerUIActions {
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

function renderTitle(hasSaveData: boolean, actions: PlayerUIActions = createActions()) {
  const utils = render(
    h(PlayerUIProvider, { state: createState(hasSaveData), actions }, h(TitleScreen, null)),
  );
  return { ...utils, actions };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Continue button visibility on the title screen (AC-05)', () => {
  it('TC-09: hasSaveData false -> #btn-continue is not in the DOM (hidden, not disabled)', () => {
    const { container } = renderTitle(false);
    expect(container.querySelector('#btn-continue')).toBeNull();
    expect(container.querySelector('#title-screen button:disabled')).toBeNull();
  });

  it('TC-09: hasSaveData false -> menu starts with New Game and ends with Credits, Exit', () => {
    const { container } = renderTitle(false);
    const ids = Array.from(container.querySelectorAll('#title-screen button')).map(b => b.id);
    expect(ids).toEqual([
      'btn-new-game',
      'btn-load-game',
      'btn-settings',
      'btn-credits',
      'btn-exit',
    ]);
  });

  it('TC-09: hasSaveData true -> #btn-continue is first, enabled, and calls continueGame once', () => {
    const actions = createActions();
    const { container } = renderTitle(true, actions);
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('#title-screen button'),
    );
    expect(buttons[0]?.id).toBe('btn-continue');
    expect(buttons[0]?.disabled).toBe(false);

    fireEvent.click(buttons[0]!);
    expect(actions.continueGame).toHaveBeenCalledTimes(1);
  });
});
