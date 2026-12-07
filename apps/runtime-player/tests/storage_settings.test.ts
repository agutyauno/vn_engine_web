// ============================================================================
// TASK-player-settings-modal, phase S1 (Contract & Storage)
// Spec: docs/tasks/TASK-player-settings-modal.md §3.1, §3.2 (storage), §3.4,
//       §2.4 risks 1-2, §7 items 1-2.
//
// Dùng Web Storage THẬT của jsdom (cài bởi tests/setup.ts). Không stub localStorage.
// ============================================================================

import { describe, it, expect, vi, beforeEach, afterEach, expectTypeOf } from 'vitest';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import {
  DEFAULT_PLAYER_SETTINGS,
  type DialogueFontSize,
  type KernelAdapters,
  type PlayerSettingsData,
} from '../src/core/contracts';

const P1_KEY = 'vn_engine_player_p1_settings';

const EXPECTED_DEFAULTS: PlayerSettingsData = {
  masterVolume: 1.0,
  musicVolume: 0.8,
  sfxVolume: 0.8,
  voiceVolume: 1.0,
  isMuted: false,
  textSpeed: 40,
  autoDelayMs: 1500,
  fontSize: 'medium',
  boxOpacity: 0.85,
  stageScaleMode: 'auto',
  hideSystemUI: false,
};

const EXPECTED_KEYS = [
  'autoDelayMs',
  'boxOpacity',
  'fontSize',
  'hideSystemUI',
  'isMuted',
  'masterVolume',
  'musicVolume',
  'sfxVolume',
  'stageScaleMode',
  'textSpeed',
  'voiceVolume',
];

function storeRaw(value: unknown, key: string = P1_KEY): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function readStored(key: string = P1_KEY): unknown {
  const raw = localStorage.getItem(key);
  return raw === null ? null : JSON.parse(raw);
}

function newAdapter(): StorageAdapter {
  return new StorageAdapter({ projectId: 'p1' });
}

/** Spy pass-through trên Storage.prototype.setItem, đếm số lần ghi vào một key. */
function spySettingsWrites(key: string = P1_KEY): () => number {
  const spy = vi.spyOn(Storage.prototype, 'setItem');
  return () => spy.mock.calls.filter(call => call[0] === key).length;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

// ---------------------------------------------------------------------------
// §3.1 Contract
// ---------------------------------------------------------------------------
describe('[S1] PlayerSettingsData contract (§3.1)', () => {
  it('DEFAULT_PLAYER_SETTINGS matches spec values exactly', () => {
    expect(DEFAULT_PLAYER_SETTINGS).toStrictEqual(EXPECTED_DEFAULTS);
  });

  it('DEFAULT_PLAYER_SETTINGS has no legacy autoDelay key (§7.1 rename)', () => {
    expect(DEFAULT_PLAYER_SETTINGS).not.toHaveProperty('autoDelay');
    expect(Object.keys(DEFAULT_PLAYER_SETTINGS).sort()).toEqual(EXPECTED_KEYS);
  });

  it('DialogueFontSize is the union small | medium | large', () => {
    expectTypeOf<DialogueFontSize>().toEqualTypeOf<'small' | 'medium' | 'large'>();
    expectTypeOf<PlayerSettingsData['fontSize']>().toEqualTypeOf<DialogueFontSize>();
    expectTypeOf<PlayerSettingsData['autoDelayMs']>().toEqualTypeOf<number>();
    expectTypeOf<PlayerSettingsData['isMuted']>().toEqualTypeOf<boolean>();
    expectTypeOf<PlayerSettingsData['boxOpacity']>().toEqualTypeOf<number>();
  });
});

// ---------------------------------------------------------------------------
// §3.2 KernelAdapters.storage (type level, §7.2)
// ---------------------------------------------------------------------------
describe('[S1] KernelAdapters.storage settings contract (§3.2, §7.2)', () => {
  type StorageContract = NonNullable<KernelAdapters['storage']>;

  it('declares optional getSettings/saveSettings with the spec signatures', () => {
    expectTypeOf<NonNullable<StorageContract['getSettings']>>().toEqualTypeOf<
      () => PlayerSettingsData
    >();
    expectTypeOf<NonNullable<StorageContract['saveSettings']>>().toEqualTypeOf<
      (settings: Partial<PlayerSettingsData>) => void
    >();
  });

  it('StorageAdapter is assignable to KernelAdapters.storage and exposes settings methods', () => {
    const storage: StorageContract = new StorageAdapter({ projectId: 'p1' });
    expect(typeof storage.getSettings).toBe('function');
    expect(typeof storage.saveSettings).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// §3.4 getSettings
// ---------------------------------------------------------------------------
describe('[S1] StorageAdapter.getSettings (§3.4)', () => {
  it('returns defaults when storage is empty', () => {
    expect(newAdapter().getSettings()).toStrictEqual(EXPECTED_DEFAULTS);
  });

  it('returns a copy: mutating the result does not mutate DEFAULT_PLAYER_SETTINGS', () => {
    const adapter = newAdapter();
    const result = adapter.getSettings();
    expect(result).not.toBe(DEFAULT_PLAYER_SETTINGS);
    result.textSpeed = 99;
    result.fontSize = 'large';
    expect(DEFAULT_PLAYER_SETTINGS.textSpeed).toBe(40);
    expect(DEFAULT_PLAYER_SETTINGS.fontSize).toBe('medium');
    expect(adapter.getSettings()).toStrictEqual(EXPECTED_DEFAULTS);
  });

  it('reads valid stored settings from vn_engine_player_${projectId}_settings', () => {
    const stored: PlayerSettingsData = {
      masterVolume: 0.5,
      musicVolume: 0.3,
      sfxVolume: 0.2,
      voiceVolume: 0.9,
      isMuted: true,
      textSpeed: 75,
      autoDelayMs: 3000,
      fontSize: 'large',
      boxOpacity: 0.7,
      stageScaleMode: 'native',
      hideSystemUI: false,
    };
    storeRaw(stored);
    expect(newAdapter().getSettings()).toStrictEqual(stored);
  });

  it('fills missing fields of a partial stored object with defaults', () => {
    storeRaw({ textSpeed: 70 });
    expect(newAdapter().getSettings()).toStrictEqual({ ...EXPECTED_DEFAULTS, textSpeed: 70 });
  });

  describe('key partitioning (same prefix scheme as existing keys, ADR-024)', () => {
    it.each([
      [{ projectId: 'p1', isPreview: false }, 'vn_engine_player_p1_settings'],
      [{ projectId: 'p1', isPreview: true }, 'vn_engine_preview_p1_settings'],
      [{ isPreview: false }, 'vn_engine_player_settings'],
      [{ isPreview: true }, 'vn_engine_preview_settings'],
    ])('options %j use key %s', (options, key) => {
      storeRaw({ textSpeed: 77 }, key);
      expect(new StorageAdapter(options).getSettings().textSpeed).toBe(77);
    });

    it('flushes to the partitioned key', () => {
      const adapter = new StorageAdapter({ projectId: 'p1', isPreview: true });
      adapter.saveSettings({ textSpeed: 55 });
      adapter.flushSettings();
      expect(localStorage.getItem('vn_engine_preview_p1_settings')).not.toBeNull();
      expect(localStorage.getItem('vn_engine_player_p1_settings')).toBeNull();
    });

    it('does not leak settings across projects or between preview and player', () => {
      storeRaw({ textSpeed: 77 }, 'vn_engine_player_p1_settings');
      expect(new StorageAdapter({ projectId: 'p2' }).getSettings().textSpeed).toBe(40);
      expect(new StorageAdapter({ projectId: 'p1', isPreview: true }).getSettings().textSpeed).toBe(
        40,
      );
    });
  });

  describe('corrupt payloads fall back to defaults (§2.4 risk 2)', () => {
    it.each([
      ['corrupt JSON', '{not json'],
      ['JSON null', 'null'],
      ['number', '42'],
      ['string', '"hello"'],
      ['boolean', 'true'],
      ['array', '[1,2,3]'],
      ['array of objects', '[{"textSpeed":70}]'],
      ['NaN literal (invalid JSON)', '{"masterVolume": NaN}'],
    ])('%s -> defaults', (_label, raw) => {
      localStorage.setItem(P1_KEY, raw);
      expect(newAdapter().getSettings()).toStrictEqual(EXPECTED_DEFAULTS);
    });
  });

  describe('numeric clamping and fallback', () => {
    const numericFields: Array<{
      field:
        | 'masterVolume'
        | 'musicVolume'
        | 'sfxVolume'
        | 'voiceVolume'
        | 'textSpeed'
        | 'autoDelayMs'
        | 'boxOpacity';
      min: number;
      max: number;
    }> = [
      { field: 'masterVolume', min: 0, max: 1 },
      { field: 'musicVolume', min: 0, max: 1 },
      { field: 'sfxVolume', min: 0, max: 1 },
      { field: 'voiceVolume', min: 0, max: 1 },
      { field: 'textSpeed', min: 1, max: 100 },
      { field: 'autoDelayMs', min: 500, max: 5000 },
      { field: 'boxOpacity', min: 0.6, max: 1.0 },
    ];

    for (const { field, min, max } of numericFields) {
      describe(field, () => {
        it('null (serialized NaN) -> default', () => {
          storeRaw({ [field]: NaN });
          expect(newAdapter().getSettings()[field]).toBe(EXPECTED_DEFAULTS[field]);
        });

        it('numeric string -> default (no coercion)', () => {
          storeRaw({ [field]: String(min) });
          expect(newAdapter().getSettings()[field]).toBe(EXPECTED_DEFAULTS[field]);
        });

        it('object / boolean -> default', () => {
          storeRaw({ [field]: { valueOf: 1 } });
          expect(newAdapter().getSettings()[field]).toBe(EXPECTED_DEFAULTS[field]);
          storeRaw({ [field]: true });
          expect(newAdapter().getSettings()[field]).toBe(EXPECTED_DEFAULTS[field]);
        });

        it(`below min clamps to ${min}`, () => {
          storeRaw({ [field]: min - 1 });
          expect(newAdapter().getSettings()[field]).toBe(min);
          storeRaw({ [field]: -999999 });
          expect(newAdapter().getSettings()[field]).toBe(min);
        });

        it(`above max clamps to ${max}`, () => {
          storeRaw({ [field]: max + 1 });
          expect(newAdapter().getSettings()[field]).toBe(max);
          storeRaw({ [field]: 1e9 });
          expect(newAdapter().getSettings()[field]).toBe(max);
        });

        it('boundary values are kept', () => {
          storeRaw({ [field]: min });
          expect(newAdapter().getSettings()[field]).toBe(min);
          storeRaw({ [field]: max });
          expect(newAdapter().getSettings()[field]).toBe(max);
        });
      });
    }
  });

  describe('enum and boolean fields', () => {
    it.each(['small', 'medium', 'large'] as const)('fontSize %s is kept', size => {
      storeRaw({ fontSize: size });
      expect(newAdapter().getSettings().fontSize).toBe(size);
    });

    it.each([['huge'], ['LARGE'], [''], [16], [null], [{}]])(
      'invalid fontSize %j -> medium',
      value => {
        storeRaw({ fontSize: value });
        expect(newAdapter().getSettings().fontSize).toBe('medium');
      },
    );

    it('isMuted boolean values are kept', () => {
      storeRaw({ isMuted: true });
      expect(newAdapter().getSettings().isMuted).toBe(true);
      storeRaw({ isMuted: false });
      expect(newAdapter().getSettings().isMuted).toBe(false);
    });

    it.each([['true'], [1], [0], [null], [{}]])(
      'non-boolean isMuted %j -> default false',
      value => {
        storeRaw({ isMuted: value });
        expect(newAdapter().getSettings().isMuted).toBe(false);
      },
    );

    it('stageScaleMode native is kept', () => {
      storeRaw({ stageScaleMode: 'native' });
      expect(newAdapter().getSettings().stageScaleMode).toBe('native');
    });

    it.each([['auto'], ['NATIVE'], ['stretch'], [1], [null]])(
      'stageScaleMode %j -> auto',
      value => {
        storeRaw({ stageScaleMode: value });
        expect(newAdapter().getSettings().stageScaleMode).toBe('auto');
      },
    );
  });

  describe('legacy autoDelay key (§7.1)', () => {
    it('reads legacy autoDelay when autoDelayMs is absent', () => {
      storeRaw({ autoDelay: 2000 });
      const result = newAdapter().getSettings();
      expect(result.autoDelayMs).toBe(2000);
      expect(result).not.toHaveProperty('autoDelay');
    });

    it('autoDelayMs wins when both keys are present', () => {
      storeRaw({ autoDelay: 2000, autoDelayMs: 3500 });
      expect(newAdapter().getSettings().autoDelayMs).toBe(3500);
    });

    it('legacy autoDelay is clamped to 500..5000', () => {
      storeRaw({ autoDelay: 100 });
      expect(newAdapter().getSettings().autoDelayMs).toBe(500);
      storeRaw({ autoDelay: 99999 });
      expect(newAdapter().getSettings().autoDelayMs).toBe(5000);
    });
  });

  describe('prototype pollution and unknown keys (§2.4 risk 2)', () => {
    it('__proto__ payload does not pollute Object.prototype and result has only known keys', () => {
      localStorage.setItem(
        P1_KEY,
        '{"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted2": true}}, "textSpeed": 60, "extra": "x"}',
      );
      const result = newAdapter().getSettings();

      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted2')).toBe(false);
      expect('polluted' in {}).toBe(false);
      expect(Object.keys(result).sort()).toEqual(EXPECTED_KEYS);
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(Object.prototype.hasOwnProperty.call(result, 'polluted')).toBe(false);
      expect('polluted' in result).toBe(false);
      expect(result.textSpeed).toBe(60);
    });

    // TASK-APPLY-SETTINGS AC-06: storage chỉ ghi overrides, nên chỉ còn key đã đổi.
    it('flushing after reading a polluted payload writes only the changed known key', () => {
      localStorage.setItem(P1_KEY, '{"__proto__": {"polluted": true}, "extra": 1}');
      const adapter = newAdapter();
      adapter.saveSettings({ textSpeed: 61 });
      adapter.flushSettings();

      const stored = readStored();
      expect(stored).not.toBeNull();
      expect(Object.keys(stored ?? {}).sort()).toEqual(['textSpeed']);
      expect('polluted' in {}).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// §3.4 saveSettings / flushSettings (§2.4 risk 1: 200ms debounce)
// ---------------------------------------------------------------------------
describe('[S1] StorageAdapter.saveSettings debounce (§3.4, §2.4 risk 1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  // TASK-APPLY-SETTINGS AC-06: chỉ ghi overrides (key đã đổi), không ghi cả object.
  it('does not write before 200ms and writes only the changed key at 200ms', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.saveSettings({ textSpeed: 70 });
    vi.advanceTimersByTime(199);
    expect(localStorage.getItem(P1_KEY)).toBeNull();
    expect(writes()).toBe(0);

    vi.advanceTimersByTime(1);
    expect(writes()).toBe(1);
    expect(readStored()).toStrictEqual({ textSpeed: 70 });
  });

  it('merges the partial with current stored settings', () => {
    storeRaw({ ...EXPECTED_DEFAULTS, musicVolume: 0.4, fontSize: 'small' });
    const adapter = newAdapter();

    adapter.saveSettings({ textSpeed: 90 });
    vi.advanceTimersByTime(200);

    expect(readStored()).toStrictEqual({
      ...EXPECTED_DEFAULTS,
      musicVolume: 0.4,
      fontSize: 'small',
      textSpeed: 90,
    });
  });

  it('repeated calls within the window reset the timer and produce one merged write', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.saveSettings({ masterVolume: 0.1 });
    vi.advanceTimersByTime(150);
    adapter.saveSettings({ masterVolume: 0.2, isMuted: true });
    vi.advanceTimersByTime(150);
    adapter.saveSettings({ boxOpacity: 0.7 });
    vi.advanceTimersByTime(150);
    expect(writes()).toBe(0);

    vi.advanceTimersByTime(50);
    expect(writes()).toBe(1);
    // TASK-APPLY-SETTINGS AC-06: chỉ các key đã đổi.
    expect(readStored()).toStrictEqual({
      masterVolume: 0.2,
      isMuted: true,
      boxOpacity: 0.7,
    });

    vi.advanceTimersByTime(1000);
    expect(writes()).toBe(1);
  });

  it('getSettings during a pending debounce returns the pending merged values', () => {
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 70 });
    adapter.saveSettings({ fontSize: 'large' });

    const pending = adapter.getSettings();
    expect(pending).toStrictEqual({ ...EXPECTED_DEFAULTS, textSpeed: 70, fontSize: 'large' });
    expect(localStorage.getItem(P1_KEY)).toBeNull();

    // Trả về bản sao: sửa kết quả không làm đổi giá trị đang chờ ghi.
    pending.textSpeed = 1;
    expect(adapter.getSettings().textSpeed).toBe(70);
  });

  it('a later save after a completed write starts a new debounce window', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.saveSettings({ textSpeed: 10 });
    vi.advanceTimersByTime(200);
    adapter.saveSettings({ textSpeed: 20 });
    vi.advanceTimersByTime(199);
    expect(writes()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(writes()).toBe(2);
    // TASK-APPLY-SETTINGS AC-06: chỉ key đã đổi.
    expect(readStored()).toStrictEqual({ textSpeed: 20 });
  });
});

describe('[S1] StorageAdapter.flushSettings (§3.4, §7.5)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('writes pending settings immediately', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.saveSettings({ voiceVolume: 0.3 });
    adapter.flushSettings();

    expect(writes()).toBe(1);
    // TASK-APPLY-SETTINGS AC-06: chỉ key đã đổi.
    expect(readStored()).toStrictEqual({ voiceVolume: 0.3 });
  });

  it('clears the debounce timer: advancing time afterwards causes no extra write', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.saveSettings({ voiceVolume: 0.3 });
    adapter.flushSettings();
    vi.advanceTimersByTime(1000);

    expect(writes()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is a no-op when nothing is pending', () => {
    const writes = spySettingsWrites();
    const adapter = newAdapter();

    adapter.flushSettings();
    expect(writes()).toBe(0);
    expect(localStorage.getItem(P1_KEY)).toBeNull();

    adapter.saveSettings({ textSpeed: 33 });
    adapter.flushSettings();
    adapter.flushSettings();
    expect(writes()).toBe(1);
  });

  it('after flush, getSettings reads the persisted values', () => {
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 33, fontSize: 'small' });
    adapter.flushSettings();
    expect(adapter.getSettings()).toStrictEqual({
      ...EXPECTED_DEFAULTS,
      textSpeed: 33,
      fontSize: 'small',
    });
  });

  it('swallows StorageQuotaError on settings write (settings are non-critical)', () => {
    const adapter = newAdapter();
    // Đảm bảo phương thức tồn tại, để test không pass nhờ TypeError bị nuốt.
    expect(typeof adapter.flushSettings).toBe('function');

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    adapter.saveSettings({ textSpeed: 80 });
    expect(() => adapter.flushSettings()).not.toThrow();
  });

  it('swallows StorageQuotaError when the debounce timer fires', () => {
    const adapter = newAdapter();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });

    adapter.saveSettings({ textSpeed: 80 });
    expect(() => vi.advanceTimersByTime(200)).not.toThrow();
  });
});

describe('[S1] settings persistence round trip', () => {
  it('a fresh StorageAdapter with the same options reads flushed settings', () => {
    const first = new StorageAdapter({ projectId: 'p1', isPreview: true });
    first.saveSettings({
      masterVolume: 0.25,
      isMuted: true,
      autoDelayMs: 4000,
      fontSize: 'large',
      boxOpacity: 0.6,
    });
    first.flushSettings();

    const second = new StorageAdapter({ projectId: 'p1', isPreview: true });
    expect(second.getSettings()).toStrictEqual({
      ...EXPECTED_DEFAULTS,
      masterVolume: 0.25,
      isMuted: true,
      autoDelayMs: 4000,
      fontSize: 'large',
      boxOpacity: 0.6,
    });
  });

  it('a fresh StorageAdapter reads settings written by the debounce timer', () => {
    vi.useFakeTimers();
    const first = newAdapter();
    first.saveSettings({ textSpeed: 12 });
    vi.advanceTimersByTime(200);

    expect(newAdapter().getSettings()).toStrictEqual({ ...EXPECTED_DEFAULTS, textSpeed: 12 });
  });
});

// ---------------------------------------------------------------------------
// TASK-APPLY-SETTINGS Pha 2, AC-06: storage chỉ lưu các mục người chơi đã đổi.
// Spec: docs/tasks/TASK-apply-project-settings.md §5 Pha 2 (AC-06, TC-13, TC-14).
// ---------------------------------------------------------------------------
describe('TASK-APPLY-SETTINGS: StorageAdapter settings overrides (AC-06)', () => {
  it('TC-13: KernelAdapters.storage exposes optional getSettingsOverrides/clearSettings', () => {
    type StorageContract = NonNullable<KernelAdapters['storage']>;
    expectTypeOf<NonNullable<StorageContract['getSettingsOverrides']>>().toEqualTypeOf<
      () => Partial<PlayerSettingsData>
    >();
    expectTypeOf<NonNullable<StorageContract['clearSettings']>>().toEqualTypeOf<() => void>();

    const storage: StorageContract = newAdapter();
    expect(typeof storage.getSettingsOverrides).toBe('function');
    expect(typeof storage.clearSettings).toBe('function');
  });

  it('TC-13: nothing stored -> overrides are {}', () => {
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({});
  });

  it('TC-13: saveSettings({textSpeed:70}) then flush -> overrides only {textSpeed:70}', () => {
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 70 });
    adapter.flushSettings();

    expect(adapter.getSettingsOverrides()).toStrictEqual({ textSpeed: 70 });
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({ textSpeed: 70 });
    expect(readStored()).toStrictEqual({ textSpeed: 70 });
  });

  it('TC-13: pending (not yet flushed) patches are visible as overrides', () => {
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 70 });
    adapter.saveSettings({ musicVolume: 0.3 });

    expect(adapter.getSettingsOverrides()).toStrictEqual({ textSpeed: 70, musicVolume: 0.3 });
    adapter.flushSettings();
  });

  it('TC-13: saveSettings merges the patch into existing overrides', () => {
    storeRaw({ fontSize: 'large' });
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 70 });
    adapter.flushSettings();

    expect(newAdapter().getSettingsOverrides()).toStrictEqual({ fontSize: 'large', textSpeed: 70 });
  });

  it('TC-13: getSettings still returns DEFAULT_PLAYER_SETTINGS + overrides', () => {
    storeRaw({ textSpeed: 70 });
    const result = newAdapter().getSettings();
    expect(result).toStrictEqual({ ...EXPECTED_DEFAULTS, textSpeed: 70 });
  });

  it('TC-13: overrides returns a copy', () => {
    storeRaw({ textSpeed: 70 });
    const adapter = newAdapter();
    const first = adapter.getSettingsOverrides();
    first.textSpeed = 1;
    expect(adapter.getSettingsOverrides()).toStrictEqual({ textSpeed: 70 });
  });

  it('TC-14: legacy full object counts as overrides of every key', () => {
    // Bản lưu cũ có trước hideSystemUI (TASK-player-ui-redesign AC-11, không migration).
    const legacy: Omit<PlayerSettingsData, 'hideSystemUI'> = {
      masterVolume: 0.5,
      musicVolume: 0.3,
      sfxVolume: 0.2,
      voiceVolume: 0.9,
      isMuted: true,
      textSpeed: 75,
      autoDelayMs: 3000,
      fontSize: 'large',
      boxOpacity: 0.7,
      stageScaleMode: 'native',
    };
    storeRaw(legacy);

    const overrides = newAdapter().getSettingsOverrides();
    expect(overrides).toStrictEqual(legacy);
    expect(Object.keys(overrides).sort()).toEqual(EXPECTED_KEYS.filter(k => k !== 'hideSystemUI'));
    expect(newAdapter().getSettings().hideSystemUI).toBe(false);
  });

  it('TC-14: legacy autoDelay key is read as an autoDelayMs override', () => {
    storeRaw({ autoDelay: 2000 });
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({ autoDelayMs: 2000 });
  });

  it('TC-14: keys with a wrong type are dropped, valid keys are sanitized', () => {
    storeRaw({
      textSpeed: '70',
      musicVolume: 3,
      isMuted: 'yes',
      fontSize: 'huge',
      boxOpacity: null,
      stageScaleMode: 'stretch',
      autoDelayMs: 4000,
      extra: 1,
    });

    expect(newAdapter().getSettingsOverrides()).toStrictEqual({
      musicVolume: 1,
      autoDelayMs: 4000,
    });
  });

  it('TC-14: unknown keys and __proto__ never become overrides', () => {
    localStorage.setItem(P1_KEY, '{"__proto__": {"polluted": true}, "extra": 1, "textSpeed": 60}');
    const overrides = newAdapter().getSettingsOverrides();
    expect(overrides).toStrictEqual({ textSpeed: 60 });
    expect('polluted' in {}).toBe(false);
  });

  it.each([
    ['corrupt JSON', '{not json'],
    ['JSON null', 'null'],
    ['array', '[1,2,3]'],
    ['string', '"hello"'],
  ])('TC-14: corrupt payload (%s) -> overrides {}', (_label, raw) => {
    localStorage.setItem(P1_KEY, raw);
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({});
  });

  it('TC-14: clearSettings removes stored overrides', () => {
    storeRaw({ textSpeed: 70, fontSize: 'large' });
    const adapter = newAdapter();

    adapter.clearSettings();

    expect(adapter.getSettingsOverrides()).toStrictEqual({});
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({});
    expect(newAdapter().getSettings()).toStrictEqual(EXPECTED_DEFAULTS);
  });

  it('TC-14: clearSettings drops a pending debounced patch', () => {
    vi.useFakeTimers();
    const adapter = newAdapter();
    adapter.saveSettings({ textSpeed: 70 });

    adapter.clearSettings();
    vi.advanceTimersByTime(1000);
    adapter.flushSettings();

    expect(adapter.getSettingsOverrides()).toStrictEqual({});
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({});
  });

  it('TC-14: clearSettings only affects its own partitioned key', () => {
    storeRaw({ textSpeed: 70 }, 'vn_engine_player_p1_settings');
    storeRaw({ textSpeed: 30 }, 'vn_engine_preview_p1_settings');

    newAdapter().clearSettings();

    expect(new StorageAdapter({ projectId: 'p1', isPreview: true }).getSettingsOverrides()).toEqual(
      { textSpeed: 30 },
    );
  });
});

// ---------------------------------------------------------------------------
// TASK-player-ui-redesign, Pha 3: hideSystemUI là cài đặt người chơi (AC-11).
// ---------------------------------------------------------------------------
describe('TASK-player-ui-redesign: StorageAdapter hideSystemUI (AC-11)', () => {
  it('TC-19: stored hideSystemUI true is kept as an override and in getSettings', () => {
    storeRaw({ hideSystemUI: true });
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({ hideSystemUI: true });
    expect(newAdapter().getSettings().hideSystemUI).toBe(true);
  });

  it('TC-19: stored hideSystemUI false is kept as an override', () => {
    storeRaw({ hideSystemUI: false });
    expect(newAdapter().getSettingsOverrides()).toStrictEqual({ hideSystemUI: false });
  });

  it.each([['yes'], [1], [0], ['true'], [null], [{}]])(
    'TC-19: non-boolean hideSystemUI %j is dropped on read',
    value => {
      storeRaw({ hideSystemUI: value, textSpeed: 70 });
      expect(newAdapter().getSettingsOverrides()).toStrictEqual({ textSpeed: 70 });
      expect(newAdapter().getSettings().hideSystemUI).toBe(false);
    },
  );

  it('TC-19: saveSettings({ hideSystemUI: true }) round-trips through flush', () => {
    const adapter = newAdapter();
    adapter.saveSettings({ hideSystemUI: true });
    adapter.flushSettings();
    expect(readStored()).toStrictEqual({ hideSystemUI: true });
    expect(newAdapter().getSettings().hideSystemUI).toBe(true);
  });
});
