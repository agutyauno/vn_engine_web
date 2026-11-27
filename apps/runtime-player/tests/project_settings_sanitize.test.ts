// ============================================================================
// TASK-APPLY-SETTINGS, Pha 2 (Player áp dụng Gameplay)
// Spec: docs/tasks/TASK-apply-project-settings.md §4 (đơn vị và mặc định chuẩn),
//       §5 Pha 2 Contract (sanitizeProjectGameplay / sanitizeProjectDisplay /
//       gameplayToPlayerDefaults), TC-12 (AC-10).
// ============================================================================

import { describe, it, expect } from 'vitest';
import type { ProjectDisplaySettings, ProjectGameplaySettings } from '@vn-engine/shared-types';
import {
  gameplayToPlayerDefaults,
  sanitizeProjectDisplay,
  sanitizeProjectGameplay,
} from '../src/adapters/projectSettings';

const DEFAULT_GAMEPLAY: ProjectGameplaySettings = {
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
  defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
};

const DEFAULT_DISPLAY: ProjectDisplaySettings = {
  width: 1920,
  height: 1080,
  orientation: 'landscape',
  lockAspectRatio: true,
};

describe('TASK-APPLY-SETTINGS Pha 2: sanitizeProjectGameplay', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['number', 42],
    ['string', 'gameplay'],
    ['boolean', true],
    ['array', [{ textSpeed: 60 }]],
  ])('TC-12: non-record input (%s) returns undefined', (_label, input) => {
    expect(sanitizeProjectGameplay(input)).toBeUndefined();
  });

  it('TC-12: an empty record is filled with the §4 defaults', () => {
    expect(sanitizeProjectGameplay({})).toStrictEqual(DEFAULT_GAMEPLAY);
  });

  it('TC-12: a valid record is kept as is', () => {
    const input: ProjectGameplaySettings = {
      unmetChoiceDisplay: 'hidden',
      textSpeed: 80,
      autoForwardDelay: 3000,
      defaultVolumes: { master: 0.7, bgm: 0.5, sfx: 0.4, voice: 0.3 },
    };
    expect(sanitizeProjectGameplay(input)).toStrictEqual(input);
  });

  it('TC-12: legacy delay in seconds is converted to ms (2 -> 2000, 2.5 -> 2500)', () => {
    expect(sanitizeProjectGameplay({ autoForwardDelay: 2 })?.autoForwardDelay).toBe(2000);
    expect(sanitizeProjectGameplay({ autoForwardDelay: 2.5 })?.autoForwardDelay).toBe(2500);
  });

  it('TC-12: delay is clamped to 500..5000 after conversion', () => {
    expect(sanitizeProjectGameplay({ autoForwardDelay: 100 })?.autoForwardDelay).toBe(500);
    expect(sanitizeProjectGameplay({ autoForwardDelay: 99999 })?.autoForwardDelay).toBe(5000);
    expect(sanitizeProjectGameplay({ autoForwardDelay: 2000 })?.autoForwardDelay).toBe(2000);
  });

  it('TC-12: legacy percent volume is converted to 0..1 (80 -> 0.8) and clamped', () => {
    const result = sanitizeProjectGameplay({
      defaultVolumes: { master: 80, bgm: 0.5, sfx: -1, voice: 'x' },
    });
    expect(result?.defaultVolumes).toStrictEqual({ master: 0.8, bgm: 0.5, sfx: 0, voice: 1 });
  });

  it('TC-12: textSpeed is clamped to 20..100; invalid values fall back to 40', () => {
    expect(sanitizeProjectGameplay({ textSpeed: 5 })?.textSpeed).toBe(20);
    expect(sanitizeProjectGameplay({ textSpeed: 500 })?.textSpeed).toBe(100);
    expect(sanitizeProjectGameplay({ textSpeed: NaN })?.textSpeed).toBe(40);
    expect(sanitizeProjectGameplay({ textSpeed: Infinity })?.textSpeed).toBe(40);
    expect(sanitizeProjectGameplay({ textSpeed: '60' })?.textSpeed).toBe(40);
  });

  it("TC-12: unknown unmetChoiceDisplay falls back to 'disabled'", () => {
    expect(sanitizeProjectGameplay({ unmetChoiceDisplay: 'foo' })?.unmetChoiceDisplay).toBe(
      'disabled',
    );
    expect(sanitizeProjectGameplay({ unmetChoiceDisplay: 'hidden' })?.unmetChoiceDisplay).toBe(
      'hidden',
    );
  });

  it('TC-12: a non-record defaultVolumes falls back to the default volumes', () => {
    expect(sanitizeProjectGameplay({ defaultVolumes: 'loud' })?.defaultVolumes).toStrictEqual(
      DEFAULT_GAMEPLAY.defaultVolumes,
    );
  });

  it('TC-12: unknown keys are dropped and the input is not mutated', () => {
    const input = JSON.parse(
      '{"__proto__": {"polluted": true}, "extra": 1, "textSpeed": 60, "defaultVolumes": {"master": 1, "bgm": 0.8, "sfx": 0.9, "voice": 1, "ambience": 0.2}}',
    ) as Record<string, unknown>;
    const snapshot = JSON.stringify(input);

    const result = sanitizeProjectGameplay(input);

    expect(result).toBeDefined();
    expect(Object.keys(result ?? {}).sort()).toEqual([
      'autoForwardDelay',
      'defaultVolumes',
      'textSpeed',
      'unmetChoiceDisplay',
    ]);
    expect(Object.keys(result?.defaultVolumes ?? {}).sort()).toEqual([
      'bgm',
      'master',
      'sfx',
      'voice',
    ]);
    expect(result?.textSpeed).toBe(60);
    expect('polluted' in {}).toBe(false);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('TASK-APPLY-SETTINGS Pha 2: sanitizeProjectDisplay', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['string', '1920x1080'],
    ['array', [1920, 1080]],
  ])('TC-12: non-record input (%s) returns undefined', (_label, input) => {
    expect(sanitizeProjectDisplay(input)).toBeUndefined();
  });

  it('TC-12: an empty record becomes 1920x1080 landscape with lock on', () => {
    expect(sanitizeProjectDisplay({})).toStrictEqual(DEFAULT_DISPLAY);
  });

  it('TC-12: width/height are clamped, rounded and orientation is recomputed', () => {
    expect(sanitizeProjectDisplay({ width: 100, height: 100 })).toMatchObject({
      width: 320,
      height: 240,
    });
    expect(sanitizeProjectDisplay({ width: 5000, height: 5000 })).toMatchObject({
      width: 3840,
      height: 2160,
    });
    expect(
      sanitizeProjectDisplay({
        width: 1080.6,
        height: 1920,
        orientation: 'landscape',
        lockAspectRatio: false,
      }),
    ).toStrictEqual({ width: 1081, height: 1920, orientation: 'portrait', lockAspectRatio: false });
  });

  it('TC-12: unknown keys are dropped', () => {
    const result = sanitizeProjectDisplay({ width: 1280, height: 720, extra: true });
    expect(Object.keys(result ?? {}).sort()).toEqual([
      'height',
      'lockAspectRatio',
      'orientation',
      'width',
    ]);
  });
});

describe('TASK-APPLY-SETTINGS Pha 2: gameplayToPlayerDefaults', () => {
  it('TC-12: maps project gameplay fields onto player setting keys', () => {
    const result = gameplayToPlayerDefaults({
      unmetChoiceDisplay: 'hidden',
      textSpeed: 80,
      autoForwardDelay: 3000,
      defaultVolumes: { master: 0.7, bgm: 0.5, sfx: 0.4, voice: 0.3 },
    });

    expect(result).toStrictEqual({
      textSpeed: 80,
      autoDelayMs: 3000,
      masterVolume: 0.7,
      musicVolume: 0.5,
      sfxVolume: 0.4,
      voiceVolume: 0.3,
    });
  });

  it('TC-12: maps the §4 defaults (sfx 0.9 differs from the player default)', () => {
    expect(gameplayToPlayerDefaults(DEFAULT_GAMEPLAY)).toStrictEqual({
      textSpeed: 40,
      autoDelayMs: 2000,
      masterVolume: 1,
      musicVolume: 0.8,
      sfxVolume: 0.9,
      voiceVolume: 1,
    });
  });
});
