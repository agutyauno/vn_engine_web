import type { AssetCategory } from '@vn-engine/shared-types';
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS } from './assetImport';

export type MediaGroup = 'image' | 'audio';

export interface CategoryOption {
  value: AssetCategory;
  label: string;
}

export interface PendingFileReplacement {
  file: File;
  ext: string;
}

export type FileValidationResult =
  { ok: true; file: File; ext: string } | { ok: false; error: string };

export const IMAGE_CATEGORIES: ReadonlyArray<CategoryOption> = [
  { value: 'background', label: 'Background' },
  { value: 'sprite', label: 'Sprite' },
  { value: 'ui', label: 'UI' },
];

export const AUDIO_CATEGORIES: ReadonlyArray<CategoryOption> = [
  { value: 'bgm', label: 'BGM' },
  { value: 'sfx', label: 'SFX' },
  { value: 'voice', label: 'Voice' },
];

export const IMAGE_ACCEPT = IMAGE_EXTENSIONS.map(ext => `.${ext}`).join(',');
export const AUDIO_ACCEPT = AUDIO_EXTENSIONS.map(ext => `.${ext}`).join(',');

const IMAGE_EXT_SET: ReadonlySet<string> = new Set(IMAGE_EXTENSIONS);
const AUDIO_EXT_SET: ReadonlySet<string> = new Set(AUDIO_EXTENSIONS);

/**
 * Returns the media group (`'image'` or `'audio'`) for a given asset category.
 */
export function getMediaGroup(category: AssetCategory): MediaGroup {
  return category === 'bgm' || category === 'sfx' || category === 'voice' ? 'audio' : 'image';
}

/**
 * Returns selectable categories within the specified media group.
 */
export function getCategoryOptionsForGroup(group: MediaGroup): ReadonlyArray<CategoryOption> {
  return group === 'audio' ? AUDIO_CATEGORIES : IMAGE_CATEGORIES;
}

/**
 * Extracts the lowercase file extension without a leading dot, or `''` if absent.
 */
export function extractLowerExt(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot < 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).toLowerCase();
}

/**
 * Formats byte count into a human-readable file size (`B`, `KB`, or `MB`).
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1048576) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/**
 * Formats the asset metadata summary line (`EXT · size` plus `W×H` for loaded images).
 */
export function formatAssetInfoLine(
  ext: string,
  sizeBytes: number,
  mediaGroup: MediaGroup,
  dimensions: { width: number; height: number } | null,
): string {
  const displayExt = ext.toUpperCase();
  const displaySize = formatFileSize(sizeBytes);
  return mediaGroup === 'image' && dimensions
    ? `${displayExt} · ${displaySize} · ${dimensions.width}×${dimensions.height}`
    : `${displayExt} · ${displaySize}`;
}

/**
 * Validates a replacement file chosen via "Change File" against the expected media group.
 */
export function validateReplacementFile(
  file: File,
  expectedGroup: MediaGroup,
  categoryForError: AssetCategory,
): FileValidationResult {
  const ext = extractLowerExt(file.name);
  const isImage = IMAGE_EXT_SET.has(ext);
  const isAudio = AUDIO_EXT_SET.has(ext);

  if (!isImage && !isAudio) {
    return {
      ok: false,
      error: ext ? `Unsupported file type (.${ext}).` : 'Unsupported file type.',
    };
  }

  const fileGroup: MediaGroup = isAudio ? 'audio' : 'image';
  if (fileGroup !== expectedGroup) {
    return {
      ok: false,
      error: `File type does not match ${categoryForError}.`,
    };
  }

  return { ok: true, file, ext };
}
