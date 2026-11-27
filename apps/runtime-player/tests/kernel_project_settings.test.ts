// ============================================================================
// TASK-APPLY-SETTINGS, Pha 2 (Player áp dụng Gameplay)
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 2 (AC-07, AC-08, AC-09),
//       TC-15..TC-18, §6 (contract: VNRuntimeKernelOptions.projectSettings,
//       setProjectSettings, storage.getSettingsOverrides/clearSettings).
//
// Giá trị hiệu lực = DEFAULT_PLAYER_SETTINGS <- gameplayToPlayerDefaults(project) <- overrides.
// Storage là mock: getSettings() trả object đầy đủ mặc định để chứng minh kernel
// đọc overrides qua getSettingsOverrides() khi có (nếu đọc getSettings() thì mặc
// định của player sẽ đè giá trị dự án và test fail).
// ============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Instruction, ProjectGameplaySettings } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import {
  DEFAULT_PLAYER_SETTINGS,
  type KernelAdapters,
  type PlayerSettingsData,
} from '../src/core/contracts';

const PROGRAM: Instruction[] = [
  { type: 'SCENE', name: 'intro' },
  { type: 'DIALOGUE', character: null, speaker: null, text: 'Dòng thoại đầu tiên.' },
];

const PROJECT_GAMEPLAY: ProjectGameplaySettings = {
  unmetChoiceDisplay: 'hidden',
  textSpeed: 80,
  autoForwardDelay: 3000,
  defaultVolumes: { master: 0.9, bgm: 0.5, sfx: 0.6, voice: 0.7 },
};

type AudioMock = NonNullable<KernelAdapters['audio']> & {
  setVolume: ReturnType<typeof vi.fn>;
  setMute: ReturnType<typeof vi.fn>;
};

function createAudio(): AudioMock {
  return {
    applySideEffect: vi.fn(),
    syncStateCatchUp: vi.fn(),
    stopVoice: vi.fn(),
    stopAll: vi.fn(),
    setVolume: vi.fn(),
    setMute: vi.fn(),
    playVoice: vi.fn(),
  };
}

function createRenderer(): NonNullable<KernelAdapters['renderer']> {
  return {
    applySideEffect: vi.fn().mockResolvedValue(undefined),
    syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
  };
}

interface StorageMock {
  getSeenDialogues: ReturnType<typeof vi.fn>;
  saveSeenDialogue: ReturnType<typeof vi.fn>;
  getSettings: ReturnType<typeof vi.fn>;
  saveSettings: ReturnType<typeof vi.fn>;
  getSettingsOverrides: ReturnType<typeof vi.fn>;
  clearSettings: ReturnType<typeof vi.fn>;
}

/** Storage mock có trạng thái: saveSettings gộp vào overrides, clearSettings xoá. */
function createStorage(initial: Partial<PlayerSettingsData> = {}): StorageMock {
  let overrides: Partial<PlayerSettingsData> = { ...initial };
  return {
    getSeenDialogues: vi.fn(() => new Set<string>()),
    saveSeenDialogue: vi.fn(),
    getSettings: vi.fn(() => ({ ...DEFAULT_PLAYER_SETTINGS, ...overrides })),
    saveSettings: vi.fn((patch: Partial<PlayerSettingsData>) => {
      overrides = { ...overrides, ...patch };
    }),
    getSettingsOverrides: vi.fn(() => ({ ...overrides })),
    clearSettings: vi.fn(() => {
      overrides = {};
    }),
  };
}

function newKernel(
  storage: StorageMock | KernelAdapters['storage'] | undefined,
  gameplay?: ProjectGameplaySettings,
): { kernel: VNRuntimeKernel; audio: AudioMock } {
  const audio = createAudio();
  const adapters: KernelAdapters = { renderer: createRenderer(), audio };
  if (storage) adapters.storage = storage as KernelAdapters['storage'];
  const options = gameplay ? { projectSettings: { gameplay } } : undefined;
  return { kernel: new VNRuntimeKernel(PROGRAM, adapters, options), audio };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TASK-APPLY-SETTINGS Pha 2: kernel applies project gameplay settings', () => {
  // --------------------------------------------------------------------------
  // AC-07: dự án là mặc định
  // --------------------------------------------------------------------------
  describe('TC-15: project values without overrides', () => {
    it('TC-15: textSpeed 80, delay 3000 and volumes come from the project', () => {
      const { kernel } = newKernel(createStorage(), PROJECT_GAMEPLAY);
      const state = kernel.getState();

      expect(state.settings.textSpeed).toBe(80);
      expect(state.settings.autoDelayMs).toBe(3000);
      expect(state.audio.masterVolume).toBe(0.9);
      expect(state.audio.channelVolumes.music).toBe(0.5);
      expect(state.audio.channelVolumes.sound).toBe(0.6);
      expect(state.audio.channelVolumes.voice).toBe(0.7);
      expect(state.audio.channelVolumes.ambience).toBe(1.0);
    });

    it("TC-15: audio adapter is synced with project volumes (setVolume('music', 0.5))", () => {
      const { audio } = newKernel(createStorage(), PROJECT_GAMEPLAY);

      expect(audio.setVolume).toHaveBeenCalledWith('master', 0.9);
      expect(audio.setVolume).toHaveBeenCalledWith('music', 0.5);
      expect(audio.setVolume).toHaveBeenCalledWith('sound', 0.6);
      expect(audio.setVolume).toHaveBeenCalledWith('voice', 0.7);
    });

    it('TC-15: fields the project does not control keep the player defaults', () => {
      const { kernel } = newKernel(createStorage(), PROJECT_GAMEPLAY);
      const state = kernel.getState();

      expect(state.settings.fontSize).toBe(DEFAULT_PLAYER_SETTINGS.fontSize);
      expect(state.settings.boxOpacity).toBe(DEFAULT_PLAYER_SETTINGS.boxOpacity);
      expect(state.audio.isMuted).toBe(false);
    });

    it('TC-15: project values apply even without a storage adapter', () => {
      const { kernel } = newKernel(undefined, PROJECT_GAMEPLAY);
      expect(kernel.getState().settings.textSpeed).toBe(80);
      expect(kernel.getState().audio.channelVolumes.music).toBe(0.5);
    });

    it('TC-15: applying project values at boot does not persist anything', () => {
      const storage = createStorage();
      newKernel(storage, PROJECT_GAMEPLAY);
      expect(storage.saveSettings).not.toHaveBeenCalled();
    });

    it('TC-15: without project settings the player defaults are used', () => {
      const { kernel } = newKernel(createStorage());
      const state = kernel.getState();
      expect(state.settings.textSpeed).toBe(DEFAULT_PLAYER_SETTINGS.textSpeed);
      expect(state.settings.autoDelayMs).toBe(DEFAULT_PLAYER_SETTINGS.autoDelayMs);
      expect(state.audio.channelVolumes.music).toBe(DEFAULT_PLAYER_SETTINGS.musicVolume);
    });
  });

  // --------------------------------------------------------------------------
  // AC-09: unmetChoiceDisplay trong state.settings
  // --------------------------------------------------------------------------
  describe('AC-09: state.settings.unmetChoiceDisplay', () => {
    it("TC-19: defaults to 'disabled' without project settings", () => {
      const { kernel } = newKernel(createStorage());
      expect(kernel.getState().settings.unmetChoiceDisplay).toBe('disabled');
    });

    it("TC-19: takes 'hidden' from the project", () => {
      const { kernel } = newKernel(createStorage(), PROJECT_GAMEPLAY);
      expect(kernel.getState().settings.unmetChoiceDisplay).toBe('hidden');
    });
  });

  // --------------------------------------------------------------------------
  // AC-07: lựa chọn của người chơi thắng
  // --------------------------------------------------------------------------
  describe('TC-16: player overrides win over project values', () => {
    it('TC-16: override textSpeed 25 beats project 80; delay still follows the project', () => {
      const { kernel } = newKernel(createStorage({ textSpeed: 25 }), PROJECT_GAMEPLAY);
      const state = kernel.getState();

      expect(state.settings.textSpeed).toBe(25);
      expect(state.settings.autoDelayMs).toBe(3000);
      expect(state.audio.channelVolumes.music).toBe(0.5);
    });

    it('TC-16: volume override beats the project volume and is sent to the audio adapter', () => {
      const { kernel, audio } = newKernel(createStorage({ musicVolume: 0.2 }), PROJECT_GAMEPLAY);

      expect(kernel.getState().audio.channelVolumes.music).toBe(0.2);
      expect(audio.setVolume).toHaveBeenCalledWith('music', 0.2);
      expect(audio.setVolume).not.toHaveBeenCalledWith('music', 0.5);
      expect(kernel.getState().audio.masterVolume).toBe(0.9);
    });

    it('TC-16: kernel reads getSettingsOverrides when the storage provides it', () => {
      const storage = createStorage({ textSpeed: 25 });
      newKernel(storage, PROJECT_GAMEPLAY);
      expect(storage.getSettingsOverrides).toHaveBeenCalled();
    });

    it('TC-16: falls back to getSettings() as overrides when getSettingsOverrides is missing', () => {
      const legacyStorage: KernelAdapters['storage'] = {
        getSeenDialogues: () => new Set<string>(),
        saveSeenDialogue: vi.fn(),
        getSettings: () => ({ ...DEFAULT_PLAYER_SETTINGS, textSpeed: 25 }),
        saveSettings: vi.fn(),
      };
      const { kernel } = newKernel(legacyStorage, PROJECT_GAMEPLAY);

      // Object đầy đủ: mọi key là override, nên giá trị dự án bị đè.
      expect(kernel.getState().settings.textSpeed).toBe(25);
      expect(kernel.getState().settings.autoDelayMs).toBe(DEFAULT_PLAYER_SETTINGS.autoDelayMs);
    });

    it('TC-16: changing a setting in the player persists only that key', () => {
      const storage = createStorage();
      const { kernel } = newKernel(storage, PROJECT_GAMEPLAY);

      kernel.setTextSpeed(55);

      expect(storage.saveSettings).toHaveBeenCalledTimes(1);
      expect(storage.saveSettings).toHaveBeenCalledWith({ textSpeed: 55 });
      expect(kernel.getState().settings.autoDelayMs).toBe(3000);
    });
  });

  // --------------------------------------------------------------------------
  // AC-07: setProjectSettings sau khởi tạo (hot reload)
  // --------------------------------------------------------------------------
  describe('TC-17: setProjectSettings', () => {
    it('TC-17: updates the effective values, state and audio adapter without persisting', () => {
      const storage = createStorage();
      const { kernel, audio } = newKernel(storage);
      audio.setVolume.mockClear();

      kernel.setProjectSettings({ gameplay: PROJECT_GAMEPLAY });
      const state = kernel.getState();

      expect(state.settings.textSpeed).toBe(80);
      expect(state.settings.autoDelayMs).toBe(3000);
      expect(state.settings.unmetChoiceDisplay).toBe('hidden');
      expect(state.audio.channelVolumes.music).toBe(0.5);
      expect(audio.setVolume).toHaveBeenCalledWith('music', 0.5);
      expect(audio.setVolume).toHaveBeenCalledWith('master', 0.9);
      expect(storage.saveSettings).not.toHaveBeenCalled();
    });

    it('TC-17: overrides still win after setProjectSettings', () => {
      const storage = createStorage({ textSpeed: 25 });
      const { kernel } = newKernel(storage);

      kernel.setProjectSettings({ gameplay: PROJECT_GAMEPLAY });

      expect(kernel.getState().settings.textSpeed).toBe(25);
      expect(kernel.getState().settings.autoDelayMs).toBe(3000);
    });

    it('TC-17: each call recomputes from scratch (a later project value replaces the earlier one)', () => {
      const { kernel } = newKernel(createStorage(), PROJECT_GAMEPLAY);

      kernel.setProjectSettings({
        gameplay: { ...PROJECT_GAMEPLAY, textSpeed: 60, unmetChoiceDisplay: 'disabled' },
      });
      expect(kernel.getState().settings.textSpeed).toBe(60);
      expect(kernel.getState().settings.unmetChoiceDisplay).toBe('disabled');

      kernel.setProjectSettings({});
      expect(kernel.getState().settings.textSpeed).toBe(DEFAULT_PLAYER_SETTINGS.textSpeed);
      expect(kernel.getState().settings.autoDelayMs).toBe(DEFAULT_PLAYER_SETTINGS.autoDelayMs);
      expect(kernel.getState().audio.channelVolumes.music).toBe(
        DEFAULT_PLAYER_SETTINGS.musicVolume,
      );
    });

    it('TC-17: emits a new state to subscribers', () => {
      const { kernel } = newKernel(createStorage());
      const listener = vi.fn();
      kernel.subscribe(listener);

      kernel.setProjectSettings({ gameplay: PROJECT_GAMEPLAY });

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('TC-17: keeps the ambience channel volume untouched', () => {
      const { kernel } = newKernel(createStorage());
      kernel.setAudioVolume('ambience', 0.4);

      kernel.setProjectSettings({ gameplay: PROJECT_GAMEPLAY });

      expect(kernel.getState().audio.channelVolumes.ambience).toBe(0.4);
    });
  });

  // --------------------------------------------------------------------------
  // AC-08: restoreDefaultSettings về giá trị dự án
  // --------------------------------------------------------------------------
  describe('TC-18: restoreDefaultSettings', () => {
    it('TC-18: clears overrides and returns to the project values without saveSettings', () => {
      const storage = createStorage({
        textSpeed: 25,
        musicVolume: 0.1,
        fontSize: 'large',
        boxOpacity: 0.6,
        isMuted: true,
      });
      const { kernel, audio } = newKernel(storage, PROJECT_GAMEPLAY);
      audio.setVolume.mockClear();
      audio.setMute.mockClear();

      kernel.restoreDefaultSettings();
      const state = kernel.getState();

      expect(storage.clearSettings).toHaveBeenCalledTimes(1);
      expect(storage.saveSettings).not.toHaveBeenCalled();
      expect(state.settings.textSpeed).toBe(80);
      expect(state.settings.autoDelayMs).toBe(3000);
      expect(state.settings.fontSize).toBe(DEFAULT_PLAYER_SETTINGS.fontSize);
      expect(state.settings.boxOpacity).toBe(DEFAULT_PLAYER_SETTINGS.boxOpacity);
      expect(state.settings.unmetChoiceDisplay).toBe('hidden');
      expect(state.audio.channelVolumes.music).toBe(0.5);
      expect(state.audio.isMuted).toBe(false);
      expect(audio.setVolume).toHaveBeenCalledWith('music', 0.5);
      expect(audio.setMute).toHaveBeenCalledWith(false);
    });

    it('TC-18: after restoring, a new kernel on the same storage boots with project values', () => {
      const storage = createStorage({ textSpeed: 25 });
      const { kernel } = newKernel(storage, PROJECT_GAMEPLAY);

      kernel.restoreDefaultSettings();

      expect(storage.getSettingsOverrides()).toStrictEqual({});
      const { kernel: next } = newKernel(storage, PROJECT_GAMEPLAY);
      expect(next.getState().settings.textSpeed).toBe(80);
    });

    it('TC-18: emits once', () => {
      const { kernel } = newKernel(createStorage({ textSpeed: 25 }), PROJECT_GAMEPLAY);
      const listener = vi.fn();
      kernel.subscribe(listener);

      kernel.restoreDefaultSettings();

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });
});
