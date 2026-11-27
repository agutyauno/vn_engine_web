import type { ProjectDisplaySettings, ProjectGameplaySettings } from '@vn-engine/shared-types';

type DefaultVolumes = ProjectGameplaySettings['defaultVolumes'];

/** Mặc định Display duy nhất của dự án (TASK-APPLY-SETTINGS §4). */
export const DEFAULT_PROJECT_DISPLAY_SETTINGS: Readonly<ProjectDisplaySettings> = Object.freeze({
  width: 1920,
  height: 1080,
  orientation: 'landscape',
  lockAspectRatio: true,
});

/**
 * Mặc định Gameplay duy nhất của dự án (TASK-APPLY-SETTINGS §4).
 * Đơn vị: textSpeed ký tự/giây, autoForwardDelay ms, volume 0–1.
 */
export const DEFAULT_PROJECT_GAMEPLAY_SETTINGS: Readonly<ProjectGameplaySettings> = Object.freeze({
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
  defaultVolumes: Object.freeze({ master: 1, bgm: 0.8, sfx: 0.9, voice: 1 }),
});

const WIDTH_RANGE = { min: 320, max: 3840 } as const;
const HEIGHT_RANGE = { min: 240, max: 2160 } as const;
const TEXT_SPEED_RANGE = { min: 20, max: 100 } as const;
const AUTO_DELAY_RANGE = { min: 500, max: 5000 } as const;
/** Giá trị delay hữu hạn `<=` ngưỡng này được coi là giây (dữ liệu cũ). */
const LEGACY_DELAY_SECONDS_MAX = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOwn(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeDimension(value: unknown, fallback: number, min: number, max: number): number {
  const n = finiteNumber(value);
  return n === undefined ? fallback : clamp(Math.round(n), min, max);
}

function normalizeVolume(value: unknown, fallback: number): number {
  const n = finiteNumber(value);
  if (n === undefined) return fallback;
  return clamp(n > 1 ? n / 100 : n, 0, 1);
}

function normalizeVolumes(input: unknown): DefaultVolumes {
  const defaults = DEFAULT_PROJECT_GAMEPLAY_SETTINGS.defaultVolumes;
  const record = isRecord(input) ? input : {};
  return {
    master: normalizeVolume(readOwn(record, 'master'), defaults.master),
    bgm: normalizeVolume(readOwn(record, 'bgm'), defaults.bgm),
    sfx: normalizeVolume(readOwn(record, 'sfx'), defaults.sfx),
    voice: normalizeVolume(readOwn(record, 'voice'), defaults.voice),
  };
}

/**
 * Chuẩn hoá Display theo §4. Không ném lỗi, luôn trả object mới chỉ gồm các key đã biết;
 * `orientation` được tính lại từ width/height.
 */
export function normalizeDisplaySettings(input?: unknown): ProjectDisplaySettings {
  const defaults = DEFAULT_PROJECT_DISPLAY_SETTINGS;
  const record = isRecord(input) ? input : {};
  const width = normalizeDimension(
    readOwn(record, 'width'),
    defaults.width,
    WIDTH_RANGE.min,
    WIDTH_RANGE.max,
  );
  const height = normalizeDimension(
    readOwn(record, 'height'),
    defaults.height,
    HEIGHT_RANGE.min,
    HEIGHT_RANGE.max,
  );
  const lock = readOwn(record, 'lockAspectRatio');
  return {
    width,
    height,
    orientation: height > width ? 'portrait' : 'landscape',
    lockAspectRatio: typeof lock === 'boolean' ? lock : defaults.lockAspectRatio,
  };
}

/**
 * Chuẩn hoá Gameplay theo §4, kể cả đơn vị cũ (delay theo giây, volume theo phần trăm).
 * Không ném lỗi, luôn trả object mới chỉ gồm các key đã biết.
 */
export function normalizeGameplaySettings(input?: unknown): ProjectGameplaySettings {
  const defaults = DEFAULT_PROJECT_GAMEPLAY_SETTINGS;
  const record = isRecord(input) ? input : {};

  const unmet = readOwn(record, 'unmetChoiceDisplay');
  const unmetChoiceDisplay: ProjectGameplaySettings['unmetChoiceDisplay'] =
    unmet === 'hidden' || unmet === 'disabled' ? unmet : defaults.unmetChoiceDisplay;

  const speed = finiteNumber(readOwn(record, 'textSpeed'));
  const textSpeed =
    speed === undefined
      ? defaults.textSpeed
      : clamp(speed, TEXT_SPEED_RANGE.min, TEXT_SPEED_RANGE.max);

  const delay = finiteNumber(readOwn(record, 'autoForwardDelay'));
  const autoForwardDelay =
    delay === undefined
      ? defaults.autoForwardDelay
      : clamp(
          delay <= LEGACY_DELAY_SECONDS_MAX ? delay * 1000 : delay,
          AUTO_DELAY_RANGE.min,
          AUTO_DELAY_RANGE.max,
        );

  return {
    unmetChoiceDisplay,
    textSpeed,
    autoForwardDelay,
    defaultVolumes: normalizeVolumes(readOwn(record, 'defaultVolumes')),
  };
}
