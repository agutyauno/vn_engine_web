// Về title thì dừng toàn bộ âm thanh của game (stopAll); title có nhạc thì phát nhạc title,
// không có thì im lặng. Đang ở sẵn title thì không cắt nhạc title.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-title-audio-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

function buildProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'PLAY', channel: 'bgm', assetId: 'battle_theme', loc: loc(2) },
    { type: 'PLAY', channel: 'sfx', assetId: 'rain_loop', loop: true, loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'The end', loc: loc(4) },
    { type: 'HALT', loc: loc(5) },
  ];
}

function createAdapters() {
  const calls: string[] = [];
  const audio = {
    applySideEffect: vi.fn(),
    syncStateCatchUp: vi.fn(),
    stopVoice: vi.fn(),
    setVolume: vi.fn(),
    setMute: vi.fn(),
    playVoice: vi.fn(),
    stopAll: vi.fn(() => {
      calls.push('stopAll');
    }),
    stopMusic: vi.fn().mockResolvedValue(undefined),
    playMusic: vi.fn((track: string) => {
      calls.push(`playMusic:${track}`);
      return Promise.resolve();
    }),
  };
  const adapters: KernelAdapters = {
    renderer: {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      captureThumbnail: vi.fn().mockResolvedValue(''),
    },
    audio,
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
  return { adapters, audio, calls };
}

async function startPlaying(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.startNewGame();
  expect(kernel.getState().mode).toBe('GAMEPLAY');
  expect(Object.keys(kernel.getState().audio.currentTracks).length).toBeGreaterThan(0);
}

describe('VNRuntimeKernel: audio when returning to the title screen', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stops all game audio and stays silent when the title has no music (menu Return to Title)', async () => {
    const { adapters, audio, calls } = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram(), adapters, { initialMode: 'TITLE' });
    kernel.setTitleConfig({ bgmTrack: undefined });
    await startPlaying(kernel);
    calls.length = 0;

    kernel.returnToTitle();

    expect(audio.stopAll).toHaveBeenCalledTimes(1);
    expect(audio.playMusic).not.toHaveBeenCalled();
    expect(calls).toEqual(['stopAll']);
    expect(kernel.getState().audio.currentTracks).toEqual({});
  });

  it('stops all game audio before starting the title music when the title has music', async () => {
    const { adapters, calls } = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram(), adapters, { initialMode: 'TITLE' });
    kernel.setTitleConfig({ bgmTrack: 'title_theme' });
    await startPlaying(kernel);
    calls.length = 0;

    kernel.returnToTitle();

    expect(calls).toEqual(['stopAll', 'playMusic:title_theme']);
  });

  it('stops all game audio when the script ends and returns to the title', async () => {
    const { adapters, audio, calls } = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram(), adapters, { initialMode: 'TITLE' });
    kernel.setTitleConfig({ bgmTrack: undefined });
    await startPlaying(kernel);
    calls.length = 0;

    kernel.completeDialogue();
    await kernel.advance();

    expect(kernel.getState().mode).toBe('TITLE');
    expect(audio.stopAll).toHaveBeenCalledTimes(1);
    expect(audio.playMusic).not.toHaveBeenCalled();
    expect(kernel.getState().audio.currentTracks).toEqual({});
  });

  it('does not cut the title music when already on the title (preview reload at title)', async () => {
    const { adapters, audio, calls } = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram(), adapters, { initialMode: 'TITLE' });
    kernel.setTitleConfig({ bgmTrack: 'title_theme' });
    expect(kernel.getState().mode).toBe('TITLE');

    await kernel.loadProgram(buildProgram(), { startAtTitle: true });

    expect(audio.stopAll).not.toHaveBeenCalled();
    expect(calls.filter(c => c === 'stopAll')).toEqual([]);
  });
});
