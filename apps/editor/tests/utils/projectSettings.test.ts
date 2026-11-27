import { describe, it, expect } from 'vitest';
import {
  normalizeDisplaySettings,
  normalizeGameplaySettings,
  DEFAULT_PROJECT_DISPLAY_SETTINGS,
  DEFAULT_PROJECT_GAMEPLAY_SETTINGS,
} from '../../src/core/utils/projectSettings';

// TASK-APPLY-SETTINGS Pha 1, §4: đơn vị và mặc định chuẩn.
const EXPECTED_GAMEPLAY_DEFAULTS = {
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
  defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
};

const EXPECTED_DISPLAY_DEFAULTS = {
  width: 1920,
  height: 1080,
  orientation: 'landscape',
  lockAspectRatio: true,
};

function gameplayWith(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    unmetChoiceDisplay: 'hidden',
    textSpeed: 60,
    autoForwardDelay: 3000,
    defaultVolumes: { master: 0.5, bgm: 0.5, sfx: 0.5, voice: 0.5 },
    ...overrides,
  };
}

function withVolumes(volumes: Record<string, unknown>): Record<string, unknown> {
  return gameplayWith({ defaultVolumes: volumes });
}

describe('TASK-APPLY-SETTINGS: project settings normalization', () => {
  describe('TC-01: gameplay defaults (AC-01, AC-02)', () => {
    it('TC-01: DEFAULT_PROJECT_GAMEPLAY_SETTINGS matches §4', () => {
      expect(DEFAULT_PROJECT_GAMEPLAY_SETTINGS).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
    });

    it('TC-01: DEFAULT_PROJECT_DISPLAY_SETTINGS matches §4', () => {
      expect(DEFAULT_PROJECT_DISPLAY_SETTINGS).toEqual(EXPECTED_DISPLAY_DEFAULTS);
    });

    it('TC-01: normalizeGameplaySettings(undefined) equals the §4 defaults', () => {
      expect(normalizeGameplaySettings(undefined)).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
      expect(normalizeGameplaySettings()).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
    });

    it('TC-01: non-record input (null, string, number, array) falls back to defaults without throwing', () => {
      for (const input of [null, 'fast', 42, [1, 2, 3], true]) {
        expect(() => normalizeGameplaySettings(input)).not.toThrow();
        expect(normalizeGameplaySettings(input)).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
      }
    });

    it('TC-01: missing fields take their own default while valid fields are kept', () => {
      expect(normalizeGameplaySettings({ textSpeed: 70 })).toEqual({
        ...EXPECTED_GAMEPLAY_DEFAULTS,
        textSpeed: 70,
      });
      expect(normalizeGameplaySettings({ defaultVolumes: { bgm: 0.3 } })).toEqual({
        ...EXPECTED_GAMEPLAY_DEFAULTS,
        defaultVolumes: { master: 1, bgm: 0.3, sfx: 0.9, voice: 1 },
      });
    });

    it('TC-01: returns a fresh object each call, so callers cannot mutate the shared default', () => {
      const first = normalizeGameplaySettings(undefined);
      expect(first).not.toBe(DEFAULT_PROJECT_GAMEPLAY_SETTINGS);
      expect(first.defaultVolumes).not.toBe(DEFAULT_PROJECT_GAMEPLAY_SETTINGS.defaultVolumes);

      first.textSpeed = 99;
      first.defaultVolumes.master = 0;
      expect(normalizeGameplaySettings(undefined)).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
      expect(DEFAULT_PROJECT_GAMEPLAY_SETTINGS).toEqual(EXPECTED_GAMEPLAY_DEFAULTS);
    });
  });

  describe('TC-02: autoForwardDelay legacy seconds and clamping (AC-01)', () => {
    it.each([
      [2, 2000],
      [2.5, 2500],
      [2000, 2000],
      [100, 500],
      [99999, 5000],
    ])('TC-02: delay %s becomes %s ms', (input, expected) => {
      expect(
        normalizeGameplaySettings(gameplayWith({ autoForwardDelay: input })).autoForwardDelay,
      ).toBe(expected);
    });

    it('TC-02: 10 is still treated as legacy seconds (10000 clamps to 5000)', () => {
      expect(
        normalizeGameplaySettings(gameplayWith({ autoForwardDelay: 10 })).autoForwardDelay,
      ).toBe(5000);
    });

    it('TC-02: legacy 0.2 s becomes 200 ms and clamps up to 500', () => {
      expect(
        normalizeGameplaySettings(gameplayWith({ autoForwardDelay: 0.2 })).autoForwardDelay,
      ).toBe(500);
    });

    it.each([[NaN], [Infinity], [-Infinity], ['2000'], [null]])(
      'TC-02: invalid delay %s falls back to the 2000 ms default',
      input => {
        expect(
          normalizeGameplaySettings(gameplayWith({ autoForwardDelay: input })).autoForwardDelay,
        ).toBe(2000);
      },
    );
  });

  describe('TC-03: volume legacy percent and clamping (AC-01)', () => {
    it('TC-03: 80 is legacy percent and becomes 0.8', () => {
      expect(
        normalizeGameplaySettings(withVolumes({ master: 80, bgm: 80, sfx: 80, voice: 80 }))
          .defaultVolumes,
      ).toEqual({ master: 0.8, bgm: 0.8, sfx: 0.8, voice: 0.8 });
    });

    it('TC-03: 0.5 stays 0.5', () => {
      expect(
        normalizeGameplaySettings(withVolumes({ master: 0.5, bgm: 0.5, sfx: 0.5, voice: 0.5 }))
          .defaultVolumes,
      ).toEqual({
        master: 0.5,
        bgm: 0.5,
        sfx: 0.5,
        voice: 0.5,
      });
    });

    it('TC-03: -1 clamps to 0', () => {
      expect(
        normalizeGameplaySettings(withVolumes({ master: -1, bgm: -1, sfx: -1, voice: -1 }))
          .defaultVolumes,
      ).toEqual({
        master: 0,
        bgm: 0,
        sfx: 0,
        voice: 0,
      });
    });

    it('TC-03: "x" falls back to the default of each channel', () => {
      expect(
        normalizeGameplaySettings(withVolumes({ master: 'x', bgm: 'x', sfx: 'x', voice: 'x' }))
          .defaultVolumes,
      ).toEqual({ master: 1, bgm: 0.8, sfx: 0.9, voice: 1 });
    });

    it('TC-03: 250 % clamps to 1, NaN and Infinity fall back to the default', () => {
      expect(
        normalizeGameplaySettings(withVolumes({ master: 250, bgm: NaN, sfx: Infinity, voice: 1 }))
          .defaultVolumes,
      ).toEqual({ master: 1, bgm: 0.8, sfx: 0.9, voice: 1 });
    });

    it('TC-03: defaultVolumes that is not an object falls back to the default volumes', () => {
      expect(
        normalizeGameplaySettings(gameplayWith({ defaultVolumes: 'loud' })).defaultVolumes,
      ).toEqual({ master: 1, bgm: 0.8, sfx: 0.9, voice: 1 });
    });
  });

  describe('TC-04: textSpeed and unmetChoiceDisplay (AC-01)', () => {
    it.each([
      [5, 20],
      [500, 100],
      [NaN, 40],
      [Infinity, 40],
      ['fast', 40],
      [20, 20],
      [100, 100],
      [55, 55],
    ])('TC-04: textSpeed %s becomes %s', (input, expected) => {
      expect(normalizeGameplaySettings(gameplayWith({ textSpeed: input })).textSpeed).toBe(
        expected,
      );
    });

    it("TC-04: unmetChoiceDisplay 'foo' falls back to 'disabled'", () => {
      expect(
        normalizeGameplaySettings(gameplayWith({ unmetChoiceDisplay: 'foo' })).unmetChoiceDisplay,
      ).toBe('disabled');
    });

    it("TC-04: valid unmetChoiceDisplay values 'hidden' and 'disabled' are kept", () => {
      expect(
        normalizeGameplaySettings(gameplayWith({ unmetChoiceDisplay: 'hidden' }))
          .unmetChoiceDisplay,
      ).toBe('hidden');
      expect(
        normalizeGameplaySettings(gameplayWith({ unmetChoiceDisplay: 'disabled' }))
          .unmetChoiceDisplay,
      ).toBe('disabled');
    });
  });

  describe('TC-05: unknown keys and immutability (AC-01)', () => {
    it('TC-05: drops unknown keys (__proto__, extra) from gameplay output', () => {
      const input = JSON.parse(
        '{"__proto__":{"polluted":true},"extra":1,"textSpeed":50,"defaultVolumes":{"master":1,"bgm":1,"sfx":1,"voice":1,"extra":2}}',
      ) as unknown;

      const result = normalizeGameplaySettings(input);

      expect(Object.keys(result).sort()).toEqual(
        ['autoForwardDelay', 'defaultVolumes', 'textSpeed', 'unmetChoiceDisplay'].sort(),
      );
      expect(Object.keys(result.defaultVolumes).sort()).toEqual(
        ['bgm', 'master', 'sfx', 'voice'].sort(),
      );
      expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(false);
      expect((result as unknown as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('TC-05: drops unknown keys from display output', () => {
      const input = JSON.parse(
        '{"__proto__":{"polluted":true},"extra":1,"width":1280,"height":720,"lockAspectRatio":false}',
      ) as unknown;

      const result = normalizeDisplaySettings(input);

      expect(Object.keys(result).sort()).toEqual(
        ['height', 'lockAspectRatio', 'orientation', 'width'].sort(),
      );
      expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(false);
    });

    it('TC-05: does not mutate the gameplay input and returns a new object', () => {
      const input = {
        unmetChoiceDisplay: 'hidden',
        textSpeed: 5,
        autoForwardDelay: 3,
        defaultVolumes: { master: 80, bgm: 0.5, sfx: -1, voice: 'x' },
        extra: true,
      };
      const snapshot = structuredClone(input);

      const result = normalizeGameplaySettings(input);

      expect(input).toEqual(snapshot);
      expect(result).not.toBe(input);
      expect(result.defaultVolumes).not.toBe(input.defaultVolumes);
    });

    it('TC-05: does not mutate the display input and returns a new object', () => {
      const input = {
        width: 1080.6,
        height: 1920,
        orientation: 'landscape',
        lockAspectRatio: false,
      };
      const snapshot = structuredClone(input);

      const result = normalizeDisplaySettings(input);

      expect(input).toEqual(snapshot);
      expect(result).not.toBe(input);
    });
  });

  describe('TC-06: display normalization (AC-01)', () => {
    it('TC-06: missing input gives 1920x1080, landscape, lock true', () => {
      expect(normalizeDisplaySettings(undefined)).toEqual(EXPECTED_DISPLAY_DEFAULTS);
      expect(normalizeDisplaySettings()).toEqual(EXPECTED_DISPLAY_DEFAULTS);
      expect(normalizeDisplaySettings(null)).toEqual(EXPECTED_DISPLAY_DEFAULTS);
      expect(normalizeDisplaySettings('wide')).toEqual(EXPECTED_DISPLAY_DEFAULTS);
    });

    it('TC-06: 100x100 clamps up to 320x240', () => {
      expect(normalizeDisplaySettings({ width: 100, height: 100, lockAspectRatio: true })).toEqual({
        width: 320,
        height: 240,
        orientation: 'landscape',
        lockAspectRatio: true,
      });
    });

    it('TC-06: 5000x5000 clamps down to 3840x2160', () => {
      expect(
        normalizeDisplaySettings({ width: 5000, height: 5000, lockAspectRatio: true }),
      ).toEqual({
        width: 3840,
        height: 2160,
        orientation: 'landscape',
        lockAspectRatio: true,
      });
    });

    it('TC-06: 1080.6x1920 rounds to 1081x1920 and is recomputed as portrait', () => {
      expect(
        normalizeDisplaySettings({
          width: 1080.6,
          height: 1920,
          orientation: 'landscape',
          lockAspectRatio: false,
        }),
      ).toEqual({ width: 1081, height: 1920, orientation: 'portrait', lockAspectRatio: false });
    });

    it('TC-06: orientation is recomputed from width/height even when the stored value says portrait', () => {
      expect(
        normalizeDisplaySettings({
          width: 1920,
          height: 1080,
          orientation: 'portrait',
          lockAspectRatio: true,
        }).orientation,
      ).toBe('landscape');
    });

    it('TC-06: invalid fields fall back field by field', () => {
      expect(
        normalizeDisplaySettings({ width: 'wide', height: NaN, lockAspectRatio: 'yes' }),
      ).toEqual(EXPECTED_DISPLAY_DEFAULTS);
      expect(normalizeDisplaySettings({ width: 1280, height: Infinity })).toEqual({
        width: 1280,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      });
    });
  });
});
