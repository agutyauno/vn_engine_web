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

// ============================================================================
// TASK-player-ui-redesign Pha 7: Quy ước modal (AC-26, AC-27; TC-41…TC-43)
// Spec: docs/tasks/TASK-player-ui-redesign.md §2 "Quy ước modal", §4.2 dòng "Modal".
//
// AC-26: activeModal khác 'none' và 'inspect' → `inert` trên chính #title-screen (TITLE)
// hoặc #gameplay-overlay (GAMEPLAY); pendingConfirm không làm HUD inert.
// AC-27: PlayerApp nhớ document.activeElement khi activeModal rời 'none', trả focus khi
// về 'none' nếu phần tử còn trong DOM; chuyển thẳng giữa hai modal không đổi điểm trả.
// ============================================================================

type ModalName = PlayerViewState['activeModal'];

function createModalState(overrides: Partial<PlayerViewState>): PlayerViewState {
  return {
    ...createMockState(),
    display: { width: 1920, height: 1080, lockAspectRatio: true },
    runtimeError: { code: 'VariableNotFoundError', message: 'boom', showDetails: false },
    desyncData: { slotIndex: 0, currentHash: 'a', saveHash: 'b', sceneName: 'Scene 1' },
    ...overrides,
  } as PlayerViewState;
}

/** Dựng PlayerApp có thể rerender với state mới (cùng một actions). */
function renderStateful(initial: PlayerViewState): {
  parent: HTMLElement;
  rerenderWith: (next: PlayerViewState) => void;
} {
  const actions = createMockActions();
  const parent = createParent(1000, 1000);
  const view = render(
    <PlayerUIProvider state={initial} actions={actions}>
      <PlayerApp />
    </PlayerUIProvider>,
    { container: parent },
  );
  return {
    parent,
    rerenderWith: next =>
      view.rerender(
        <PlayerUIProvider state={next} actions={actions}>
          <PlayerApp />
        </PlayerUIProvider>,
      ),
  };
}

function hud(parent: HTMLElement, selector: '#title-screen' | '#gameplay-overlay'): HTMLElement {
  const el = parent.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`${selector} not rendered`);
  return el;
}

function button(parent: HTMLElement, selector: string): HTMLButtonElement {
  const el = parent.querySelector<HTMLButtonElement>(selector);
  if (!el) throw new Error(`${selector} not rendered`);
  return el;
}

describe('TASK-player-ui-redesign Pha 7: modal convention (AC-26 inert, AC-27 focus return)', () => {
  describe('TC-41: HUD under an open modal is inert', () => {
    it('TC-41: TITLE + activeModal "settings" → #title-screen has the inert attribute', () => {
      const { parent } = renderStateful(
        createModalState({ mode: 'TITLE', activeModal: 'settings' }),
      );

      expect(hud(parent, '#title-screen').hasAttribute('inert')).toBe(true);
    });

    it('TC-41: GAMEPLAY + activeModal "save" → #gameplay-overlay has the inert attribute', () => {
      const { parent } = renderStateful(
        createModalState({ mode: 'GAMEPLAY', activeModal: 'save' }),
      );

      expect(hud(parent, '#gameplay-overlay').hasAttribute('inert')).toBe(true);
    });

    it.each<[ModalName]>([['load'], ['backlog'], ['settings'], ['desync'], ['runtime_error']])(
      'TC-41: GAMEPLAY + activeModal "%s" → #gameplay-overlay has the inert attribute',
      modal => {
        const { parent } = renderStateful(
          createModalState({ mode: 'GAMEPLAY', activeModal: modal }),
        );

        expect(hud(parent, '#gameplay-overlay').hasAttribute('inert')).toBe(true);
      },
    );

    it.each<[ModalName]>([['load'], ['desync'], ['runtime_error']])(
      'TC-41: TITLE + activeModal "%s" → #title-screen has the inert attribute',
      modal => {
        const { parent } = renderStateful(createModalState({ mode: 'TITLE', activeModal: modal }));

        expect(hud(parent, '#title-screen').hasAttribute('inert')).toBe(true);
      },
    );

    it('TC-41: activeModal "none" → neither #title-screen nor #gameplay-overlay is inert', () => {
      const title = renderStateful(createModalState({ mode: 'TITLE', activeModal: 'none' }));
      expect(hud(title.parent, '#title-screen').hasAttribute('inert')).toBe(false);
      cleanup();

      const gameplay = renderStateful(createModalState({ mode: 'GAMEPLAY', activeModal: 'none' }));
      expect(hud(gameplay.parent, '#gameplay-overlay').hasAttribute('inert')).toBe(false);
    });
  });

  describe('TC-42: inspect, pending confirm and closing the modal leave the HUD interactive', () => {
    it.each<['TITLE' | 'GAMEPLAY', '#title-screen' | '#gameplay-overlay']>([
      ['TITLE', '#title-screen'],
      ['GAMEPLAY', '#gameplay-overlay'],
    ])('TC-42: %s + activeModal "inspect" → %s is not inert', (mode, selector) => {
      const { parent } = renderStateful(
        createModalState({
          mode,
          activeModal: 'inspect',
          activeInspectModal: { assetUrl: 'cg.png', title: 'CG' },
        }),
      );

      expect(hud(parent, selector).hasAttribute('inert')).toBe(false);
    });

    it('TC-42: pendingConfirm "quick_load_overwrite" with activeModal "none" → #gameplay-overlay is not inert', () => {
      const { parent } = renderStateful(
        createModalState({
          mode: 'GAMEPLAY',
          activeModal: 'none',
          pendingConfirm: 'quick_load_overwrite',
        }),
      );

      expect(parent.querySelector('#btn-quickload-confirm')).not.toBeNull();
      expect(hud(parent, '#gameplay-overlay').hasAttribute('inert')).toBe(false);
    });

    it.each<['TITLE' | 'GAMEPLAY', '#title-screen' | '#gameplay-overlay', ModalName]>([
      ['TITLE', '#title-screen', 'settings'],
      ['GAMEPLAY', '#gameplay-overlay', 'save'],
    ])(
      'TC-42: %s, closing the modal (rerender to "none") removes inert from %s',
      (mode, selector, modal) => {
        const { parent, rerenderWith } = renderStateful(
          createModalState({ mode, activeModal: modal }),
        );
        expect(hud(parent, selector).hasAttribute('inert')).toBe(true);

        rerenderWith(createModalState({ mode, activeModal: 'none' }));

        expect(hud(parent, selector).hasAttribute('inert')).toBe(false);
      },
    );
  });

  describe('TC-43: focus returns to the element focused before the modal opened', () => {
    it('TC-43: focus #btn-settings → "settings" → "load" → "none" returns focus to #btn-settings', () => {
      const { parent, rerenderWith } = renderStateful(
        createModalState({ mode: 'TITLE', activeModal: 'none' }),
      );
      const settingsBtn = button(parent, '#btn-settings');
      settingsBtn.focus();
      expect(document.activeElement).toBe(settingsBtn);

      rerenderWith(createModalState({ mode: 'TITLE', activeModal: 'settings' }));
      // Focus đi vào modal (như người dùng bàn phím) để điểm trả không trùng ngẫu nhiên.
      button(parent, '#btn-close-settings').focus();
      expect(document.activeElement).not.toBe(settingsBtn);

      // Chuyển thẳng Settings → Load không được đổi điểm trả focus.
      rerenderWith(createModalState({ mode: 'TITLE', activeModal: 'load' }));
      button(parent, '#btn-close-modal').focus();
      expect(document.activeElement).not.toBe(settingsBtn);

      rerenderWith(createModalState({ mode: 'TITLE', activeModal: 'none' }));

      expect(document.activeElement).toBe(button(parent, '#btn-settings'));
    });

    it('TC-43: the remembered element was removed from the DOM before "none" → no error', () => {
      const { parent, rerenderWith } = renderStateful(
        createModalState({ mode: 'TITLE', activeModal: 'none' }),
      );
      const settingsBtn = button(parent, '#btn-settings');
      settingsBtn.focus();
      expect(document.activeElement).toBe(settingsBtn);

      rerenderWith(createModalState({ mode: 'TITLE', activeModal: 'settings' }));
      // Title bị gỡ (ví dụ chuyển sang chờ preview) khi modal còn mở: nút đã nhớ rời DOM.
      rerenderWith(createModalState({ mode: 'STANDBY', activeModal: 'settings' }));
      expect(settingsBtn.isConnected).toBe(false);

      expect(() =>
        rerenderWith(createModalState({ mode: 'STANDBY', activeModal: 'none' })),
      ).not.toThrow();
      expect(document.activeElement).not.toBe(settingsBtn);
    });

    it('TC-43: while a text input is active, closing the modal keeps focus in the input box', () => {
      const activeInput = { prompt: 'Name?', defaultValue: '' };
      const dialogue = { ...createMockState().dialogue, isVisible: true };
      const { parent, rerenderWith } = renderStateful(
        createModalState({ mode: 'GAMEPLAY', activeModal: 'none', activeInput, dialogue }),
      );
      const menuBtn = button(parent, '#btn-menu');
      menuBtn.focus();
      expect(document.activeElement).toBe(menuBtn);

      rerenderWith(
        createModalState({ mode: 'GAMEPLAY', activeModal: 'settings', activeInput, dialogue }),
      );
      rerenderWith(
        createModalState({ mode: 'GAMEPLAY', activeModal: 'none', activeInput, dialogue }),
      );

      // InputOverlay tự focus lại ô nhập khi hết bị chặn; trả focus không được đè lên.
      const field = parent.querySelector<HTMLInputElement>('.input-overlay input');
      expect(field).not.toBeNull();
      expect(document.activeElement).toBe(field);
    });
  });
});
