// ============================================================================
// PROJECT SETTINGS SANITIZER (TASK-APPLY-SETTINGS Pha 2, §4)
// Đọc displaySettings/gameplaySettings từ bundle hoặc HOT_RELOAD (dữ liệu không tin cậy).
// Player không import từ apps/editor (ranh giới app), nên quy tắc §4 được cài lại ở đây.
// ============================================================================

import type { ProjectDisplaySettings, ProjectGameplaySettings } from '@vn-engine/shared-types';

// Phép ánh xạ thuần nằm ở contracts để core không phụ thuộc adapter; re-export ở đây
// để bên ngoài dùng chung một điểm nhập với các hàm sanitize.
export { gameplayToPlayerDefaults, type ProjectControlledPlayerSettings } from '../core/contracts';

type DefaultVolumes = ProjectGameplaySettings['defaultVolumes'];

const DEFAULT_DISPLAY: Readonly<ProjectDisplaySettings> = Object.freeze({
  width: 1920,
  height: 1080,
  orientation: 'landscape',
  lockAspectRatio: true,
});

const DEFAULT_VOLUMES: Readonly<DefaultVolumes> = Object.freeze({
  master: 1,
  bgm: 0.8,
  sfx: 0.9,
  voice: 1,
});

const DEFAULT_GAMEPLAY = Object.freeze({
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
} as const);

const WIDTH_RANGE = { min: 320, max: 3840 } as const;
const HEIGHT_RANGE = { min: 240, max: 2160 } as const;
const TEXT_SPEED_RANGE = { min: 20, max: 100 } as const;
const AUTO_DELAY_RANGE = { min: 500, max: 5000 } as const;
/** Delay hữu hạn `<=` ngưỡng này là giây (dữ liệu cũ). */
const LEGACY_DELAY_SECONDS_MAX = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Chỉ đọc own property, nên `__proto__` hay key kế thừa không lọt vào. */
function readOwn(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeDimension(value: unknown, fallback: number, min: number, max: number): number {
  const n = finiteNumber(value);
  return n === undefined ? fallback : clamp(Math.round(n), min, max);
}

function sanitizeVolume(value: unknown, fallback: number): number {
  const n = finiteNumber(value);
  if (n === undefined) return fallback;
  // `> 1` là phần trăm cũ.
  return clamp(n > 1 ? n / 100 : n, 0, 1);
}

function sanitizeVolumes(input: unknown): DefaultVolumes {
  const record = isRecord(input) ? input : {};
  return {
    master: sanitizeVolume(readOwn(record, 'master'), DEFAULT_VOLUMES.master),
    bgm: sanitizeVolume(readOwn(record, 'bgm'), DEFAULT_VOLUMES.bgm),
    sfx: sanitizeVolume(readOwn(record, 'sfx'), DEFAULT_VOLUMES.sfx),
    voice: sanitizeVolume(readOwn(record, 'voice'), DEFAULT_VOLUMES.voice),
  };
}

/**
 * Gameplay của dự án theo §4. Không phải record thì `undefined`; có thì trả object mới
 * chỉ gồm key đã biết (chuẩn hoá cả đơn vị cũ). Không mutate input, không ném lỗi.
 */
export function sanitizeProjectGameplay(input: unknown): ProjectGameplaySettings | undefined {
  if (!isRecord(input)) return undefined;

  const unmet = readOwn(input, 'unmetChoiceDisplay');
  const unmetChoiceDisplay: ProjectGameplaySettings['unmetChoiceDisplay'] =
    unmet === 'hidden' || unmet === 'disabled' ? unmet : DEFAULT_GAMEPLAY.unmetChoiceDisplay;

  const speed = finiteNumber(readOwn(input, 'textSpeed'));
  const textSpeed =
    speed === undefined
      ? DEFAULT_GAMEPLAY.textSpeed
      : clamp(speed, TEXT_SPEED_RANGE.min, TEXT_SPEED_RANGE.max);

  const delay = finiteNumber(readOwn(input, 'autoForwardDelay'));
  const autoForwardDelay =
    delay === undefined
      ? DEFAULT_GAMEPLAY.autoForwardDelay
      : clamp(
          delay <= LEGACY_DELAY_SECONDS_MAX ? delay * 1000 : delay,
          AUTO_DELAY_RANGE.min,
          AUTO_DELAY_RANGE.max,
        );

  return {
    unmetChoiceDisplay,
    textSpeed,
    autoForwardDelay,
    defaultVolumes: sanitizeVolumes(readOwn(input, 'defaultVolumes')),
  };
}

/**
 * Display của dự án theo §4. Không phải record thì `undefined`; `orientation` được
 * tính lại từ width/height. Pha 2 chỉ sanitize và truyền qua, chưa áp dụng.
 */
export function sanitizeProjectDisplay(input: unknown): ProjectDisplaySettings | undefined {
  if (!isRecord(input)) return undefined;

  const width = sanitizeDimension(
    readOwn(input, 'width'),
    DEFAULT_DISPLAY.width,
    WIDTH_RANGE.min,
    WIDTH_RANGE.max,
  );
  const height = sanitizeDimension(
    readOwn(input, 'height'),
    DEFAULT_DISPLAY.height,
    HEIGHT_RANGE.min,
    HEIGHT_RANGE.max,
  );
  const lock = readOwn(input, 'lockAspectRatio');
  return {
    width,
    height,
    orientation: height > width ? 'portrait' : 'landscape',
    lockAspectRatio: typeof lock === 'boolean' ? lock : DEFAULT_DISPLAY.lockAspectRatio,
  };
}
