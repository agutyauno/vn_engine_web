// ============================================================================
// TASK-APPLY-SETTINGS, Pha 3 (Player áp dụng Display)
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 3, AC-12, TC-24.
//
// Kernel giữ state.display = { width, height, lockAspectRatio } (mặc định
// 1920×1080, lock true), lấy từ projectSettings.display (option constructor hoặc
// setProjectSettings). projectSettings.display đã được sanitize ở adapter (Pha 2).
// ============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import type {
  Instruction,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
} from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters, VNRuntimeKernelOptions } from '../src/core/contracts';

const PROGRAM: Instruction[] = [
  { type: 'SCENE', name: 'intro' },
  { type: 'DIALOGUE', character: null, speaker: null, text: 'Dòng thoại đầu tiên.' },
];

const PORTRAIT: ProjectDisplaySettings = {
  width: 1080,
  height: 1920,
  orientation: 'portrait',
  lockAspectRatio: false,
};

const GAMEPLAY: ProjectGameplaySettings = {
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
  defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
};

const DEFAULT_DISPLAY = { width: 1920, height: 1080, lockAspectRatio: true };

function newKernel(options?: VNRuntimeKernelOptions): VNRuntimeKernel {
  const adapters: KernelAdapters = {
    renderer: {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
    },
    audio: {
      applySideEffect: vi.fn(),
      syncStateCatchUp: vi.fn(),
      stopVoice: vi.fn(),
      stopAll: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
  };
  return new VNRuntimeKernel(PROGRAM, adapters, options);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TASK-APPLY-SETTINGS Pha 3: kernel exposes project display settings', () => {
  it('TC-24: without project display, state.display defaults to 1920x1080 with lock on', () => {
    const kernel = newKernel();
    expect(kernel.getState().display).toEqual(DEFAULT_DISPLAY);
  });

  it('TC-24: constructor option projectSettings.display sets state.display', () => {
    const kernel = newKernel({ projectSettings: { display: PORTRAIT } });
    expect(kernel.getState().display).toEqual({
      width: 1080,
      height: 1920,
      lockAspectRatio: false,
    });
  });

  it('TC-24: setProjectSettings({ display }) updates state.display and emits', () => {
    const kernel = newKernel();
    const listener = vi.fn();
    kernel.subscribe(listener);

    kernel.setProjectSettings({ display: PORTRAIT });

    expect(kernel.getState().display).toEqual({
      width: 1080,
      height: 1920,
      lockAspectRatio: false,
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('TC-24: setProjectSettings without display resets state.display to the default', () => {
    const kernel = newKernel({ projectSettings: { display: PORTRAIT } });

    kernel.setProjectSettings({ gameplay: GAMEPLAY });

    expect(kernel.getState().display).toEqual(DEFAULT_DISPLAY);
  });

  it('TC-24: an earlier state snapshot is not mutated by setProjectSettings', () => {
    const kernel = newKernel();
    const before = kernel.getState();
    const beforeDisplay = before.display;

    kernel.setProjectSettings({ display: PORTRAIT });

    expect(before.display).toBe(beforeDisplay);
    expect(beforeDisplay).toEqual(DEFAULT_DISPLAY);
    expect(kernel.getState().display).not.toBe(beforeDisplay);
  });
});
