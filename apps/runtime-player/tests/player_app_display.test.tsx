// ============================================================================
// TASK-APPLY-SETTINGS, Pha 3 (Player áp dụng Display)
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 3, AC-13, TC-25, TC-26.
//
// PlayerApp đặt kích thước #game-stage theo state.display qua CSS biến
// --stage-width/--stage-height. Scale: lock bật → scale(min(sx, sy)); lock tắt →
// scale(sx, sy) lấp đầy. sx = parent.clientWidth / width, sy = parent.clientHeight / height.
//
// Giả định contract: PlayerViewState.display? = { width, height, lockAspectRatio }
// (tuỳ chọn trong kiểu để mock state cũ không cần đổi). State ở đây được dựng bằng
// spread nên không phụ thuộc kiểu đã có field hay chưa.
// ============================================================================

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/preact';
import type { PlayerViewState, PlayerUIActions } from '../src/core/contracts';
import { PlayerUIProvider } from '../src/ui/context/PlayerUIContext';
import { PlayerApp } from '../src/ui/components/PlayerApp';

interface DisplayState {
  width: number;
  height: number;
  lockAspectRatio: boolean;
}

function createMockState(): PlayerViewState {
  return {
    mode: 'STANDBY',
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
      autoDelayMs: 2000,
      fontSize: 'medium',
      boxOpacity: 0.85,
      unmetChoiceDisplay: 'disabled',
    },
    activeToast: null,
    titleConfig: { title: 'Visual Novel' },
    hasSaveData: false,
    pendingConfirm: null,
    audio: {
      masterVolume: 1,
      channelVolumes: { music: 1, sound: 1, voice: 1, ambience: 1 },
      isMuted: false,
      currentTracks: {},
    },
    backlog: [],
    saveSlots: [null, null, null, null, null, null],
    quickSaveSlot: null,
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
    continueGame: vi.fn(),
    deleteSlot: vi.fn(),
    confirmPending: vi.fn(),
    cancelPending: vi.fn(),
    unlockAudio: vi.fn(),
  };
}

/** Container cha có kích thước cố định (jsdom không tính layout). */
function createParent(width: number, height: number): HTMLDivElement {
  const parent = document.createElement('div');
  Object.defineProperty(parent, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(parent, 'clientHeight', { configurable: true, value: height });
  document.body.appendChild(parent);
  return parent;
}

function renderApp(
  display: DisplayState | undefined,
  parentSize: { width: number; height: number } = { width: 1000, height: 1000 },
): HTMLElement {
  const base = createMockState();
  const state = display ? { ...base, display } : base;
  const parent = createParent(parentSize.width, parentSize.height);
  render(
    <PlayerUIProvider state={state} actions={createMockActions()}>
      <PlayerApp />
    </PlayerUIProvider>,
    { container: parent },
  );
  const stage = parent.querySelector<HTMLElement>('#game-stage');
  if (!stage) throw new Error('#game-stage not rendered');
  return stage;
}

/** Parse `scale(a)` hoặc `scale(a, b)` thành danh sách số. */
function parseScale(transform: string): number[] {
  const match = /^scale\(\s*([^,)]+?)\s*(?:,\s*([^)]+?)\s*)?\)$/.exec(transform.trim());
  if (!match) throw new Error(`transform is not a scale(): "${transform}"`);
  const values = [Number(match[1])];
  if (match[2] !== undefined) values.push(Number(match[2]));
  return values;
}

beforeEach(() => {
  if (typeof window !== 'undefined' && !window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('TASK-APPLY-SETTINGS Pha 3: PlayerApp applies project display settings', () => {
  describe('TC-25: stage size follows state.display', () => {
    it('TC-25: display 1080x1920 sets --stage-width: 1080px and --stage-height: 1920px', () => {
      const stage = renderApp({ width: 1080, height: 1920, lockAspectRatio: true });

      expect(stage.style.getPropertyValue('--stage-width').trim()).toBe('1080px');
      expect(stage.style.getPropertyValue('--stage-height').trim()).toBe('1920px');
    });

    it('TC-25: display 1920x1080 sets --stage-width: 1920px and --stage-height: 1080px', () => {
      const stage = renderApp({ width: 1920, height: 1080, lockAspectRatio: true });

      expect(stage.style.getPropertyValue('--stage-width').trim()).toBe('1920px');
      expect(stage.style.getPropertyValue('--stage-height').trim()).toBe('1080px');
    });
  });

  describe('TC-26: stage scale honours lockAspectRatio', () => {
    it('TC-26: lock on, parent 1000x1000, stage 1920x1080 → uniform scale(min(sx, sy))', () => {
      const stage = renderApp({ width: 1920, height: 1080, lockAspectRatio: true });

      const values = parseScale(stage.style.transform);
      expect(values).toHaveLength(1);
      expect(values[0]).toBeCloseTo(1000 / 1920, 3);
    });

    it('TC-26: lock off, parent 1000x1000, stage 1920x1080 → scale(sx, sy) filling the parent', () => {
      const stage = renderApp({ width: 1920, height: 1080, lockAspectRatio: false });

      const values = parseScale(stage.style.transform);
      expect(values).toHaveLength(2);
      expect(values[0]).toBeCloseTo(1000 / 1920, 3);
      expect(values[1]).toBeCloseTo(1000 / 1080, 3);
    });

    it('TC-26: lock on, parent 1000x800, portrait stage 1080x1920 → scale uses the project size', () => {
      const stage = renderApp(
        { width: 1080, height: 1920, lockAspectRatio: true },
        { width: 1000, height: 800 },
      );

      const values = parseScale(stage.style.transform);
      expect(values).toHaveLength(1);
      expect(values[0]).toBeCloseTo(800 / 1920, 3);
    });

    it('TC-26: lock off, parent 1000x800, portrait stage 1080x1920 → scale(sx, sy)', () => {
      const stage = renderApp(
        { width: 1080, height: 1920, lockAspectRatio: false },
        { width: 1000, height: 800 },
      );

      const values = parseScale(stage.style.transform);
      expect(values).toHaveLength(2);
      expect(values[0]).toBeCloseTo(1000 / 1080, 3);
      expect(values[1]).toBeCloseTo(800 / 1920, 3);
    });

    it('TC-26: without state.display, scale falls back to a 1920x1080 stage with lock on', () => {
      const stage = renderApp(undefined);

      const values = parseScale(stage.style.transform);
      expect(values).toHaveLength(1);
      expect(values[0]).toBeCloseTo(1000 / 1920, 3);
    });
  });
});

describe('TASK-APPLY-SETTINGS Pha 3b: UI scales with the stage (short side = 1080)', () => {
  it('TC-27: 1280x720 lays the stage out at 1920x1080 logical px and scales it to the parent', () => {
    const stage = renderApp({ width: 1280, height: 720, lockAspectRatio: true });

    expect(stage.style.getPropertyValue('--stage-width').trim()).toBe('1920px');
    expect(stage.style.getPropertyValue('--stage-height').trim()).toBe('1080px');
    const values = parseScale(stage.style.transform);
    expect(values).toHaveLength(1);
    expect(values[0]).toBeCloseTo(1000 / 1920, 3);
  });

  it.each([
    [720, 1280, '1080px', '1920px'],
    [1024, 768, '1440px', '1080px'],
    [3840, 2160, '1920px', '1080px'],
  ])('TC-28: %dx%d → logical stage %s x %s', (width, height, expectedW, expectedH) => {
    const stage = renderApp({ width, height, lockAspectRatio: true });

    expect(stage.style.getPropertyValue('--stage-width').trim()).toBe(expectedW);
    expect(stage.style.getPropertyValue('--stage-height').trim()).toBe(expectedH);
  });

  // TASK-player-ui-redesign Pha 4 (§4.3): width đổi sang đơn vị --pf-u theo preview.
  it('TC-29 (TASK-APPLY-SETTINGS): .dialogue-group width uses --pf-u units capped by the stage', () => {
    const css = readFileSync(resolve(__dirname, '../src/wireframe.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    // Khối có selector (hoặc phần tử cuối của danh sách selector) đúng là `.dialogue-group`.
    const block = /(?:^|[};,])\s*\.dialogue-group\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block, '.dialogue-group rule must exist').not.toBe('');
    const compact = block.replace(/\s+/g, '');

    expect(block).not.toMatch(/(^|[\s;])width:\s*1520px/);
    expect(compact).toContain('width:min(calc(var(--pf-u)*740),calc(100%-var(--pf-u)*36))');
  });
});

describe('TASK-player-ui-redesign Pha 4: #game-stage portrait class (AC-15)', () => {
  it('TC-25: display 1080x1920 adds class is-portrait to #game-stage', () => {
    const stage = renderApp({ width: 1080, height: 1920, lockAspectRatio: true });

    expect(stage.classList.contains('is-portrait')).toBe(true);
    expect(stage.classList.contains('game-stage')).toBe(true);
  });

  it.each([
    [1920, 1080],
    [1080, 1080],
  ])('TC-25: display %dx%d does not add class is-portrait to #game-stage', (width, height) => {
    const stage = renderApp({ width, height, lockAspectRatio: true });

    expect(stage.classList.contains('is-portrait')).toBe(false);
  });

  it('TC-25: without state.display (default 1920x1080) #game-stage has no is-portrait class', () => {
    const stage = renderApp(undefined);

    expect(stage.classList.contains('is-portrait')).toBe(false);
  });
});
