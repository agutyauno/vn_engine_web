import type { AssetCategory } from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'svg'] as const;
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'] as const;

export interface AssetImportContext {
  character?: string;
  relativePath?: string;
}

export type AssetSuggestion =
  | { ok: true; id: string; category: AssetCategory; ext: string; needsReview: boolean }
  | { ok: false; error: 'unsupported_extension'; ext: string };

const IMAGE_EXT_SET: ReadonlySet<string> = new Set(IMAGE_EXTENSIONS);
const AUDIO_EXT_SET: ReadonlySet<string> = new Set(AUDIO_EXTENSIONS);

const IMAGE_PREFIXES = ['bg_', 'cg_', 'ui_'] as const;
const AUDIO_PREFIXES = ['bgm_', 'sfx_', 'se_', 'voice_'] as const;

function splitFileName(fileName: string): { base: string; ext: string } {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot < 0 || lastDot === fileName.length - 1) {
    return { base: fileName, ext: '' };
  }
  return {
    base: fileName.slice(0, lastDot),
    ext: fileName.slice(lastDot + 1).toLowerCase(),
  };
}

function slugifyRaw(raw: string): { slug: string; wasEmpty: boolean } {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (cleaned.length === 0) {
    return { slug: 'asset', wasEmpty: true };
  }
  return { slug: cleaned, wasEmpty: false };
}

function normalizeSegment(segment: string): string {
  return /^[0-9]/.test(segment) ? `_${segment}` : segment;
}

function hasAnyPrefix(value: string, prefixes: readonly string[]): boolean {
  return prefixes.some(prefix => value.startsWith(prefix));
}

function extractSpriteParentCharacter(relativePath?: string): string | undefined {
  if (!relativePath) return undefined;
  const parts = relativePath.split(/[\\/]/).filter(part => part.length > 0);
  if (parts.length < 3) return undefined;
  const grandparent = parts[parts.length - 3];
  const parent = parts[parts.length - 2];
  if (grandparent === undefined || parent === undefined) return undefined;
  if (grandparent.toLowerCase() !== 'sprites') return undefined;
  return parent;
}

function resolveCharacter(
  context?: AssetImportContext,
): { characterId: string; characterWasEmpty: boolean } | null {
  const rawCharacter =
    context?.character && context.character.trim().length > 0
      ? context.character
      : extractSpriteParentCharacter(context?.relativePath);
  if (rawCharacter === undefined) return null;

  const { slug, wasEmpty } = slugifyRaw(rawCharacter);
  return {
    characterId: normalizeSegment(slug),
    characterWasEmpty: wasEmpty,
  };
}

function suggestAudio(rawSlug: string, wasEmpty: boolean, ext: string): AssetSuggestion {
  let category: AssetCategory = 'bgm';
  let wrongGroupPrefix = false;

  if (rawSlug.startsWith('bgm_')) {
    category = 'bgm';
  } else if (rawSlug.startsWith('sfx_') || rawSlug.startsWith('se_')) {
    category = 'sfx';
  } else if (rawSlug.startsWith('voice_')) {
    category = 'voice';
  } else if (hasAnyPrefix(rawSlug, IMAGE_PREFIXES)) {
    wrongGroupPrefix = true;
  }

  const id = normalizeSegment(rawSlug);
  const needsReview = wasEmpty || wrongGroupPrefix || validateAssetId(id, category, []) !== null;
  return { ok: true, id, category, ext, needsReview };
}

function suggestImageWithCharacter(
  rawSlug: string,
  wasEmpty: boolean,
  ext: string,
  characterId: string,
  characterWasEmpty: boolean,
): AssetSuggestion {
  const normalizedFileSlug = normalizeSegment(rawSlug);
  let id: string;

  if (wasEmpty) {
    id = `${characterId}.asset`;
  } else if (normalizedFileSlug === characterId) {
    id = characterId;
  } else if (rawSlug === 'default') {
    id = `${characterId}.default`;
  } else if (normalizedFileSlug.startsWith(`${characterId}_`)) {
    const expr = normalizeSegment(normalizedFileSlug.slice(characterId.length + 1));
    id = `${characterId}.${expr}`;
  } else {
    id = `${characterId}.${normalizedFileSlug}`;
  }

  const needsReview = wasEmpty || characterWasEmpty || validateAssetId(id, 'sprite', []) !== null;
  return { ok: true, id, category: 'sprite', ext, needsReview };
}

function suggestImageByTable(rawSlug: string, wasEmpty: boolean, ext: string): AssetSuggestion {
  if (rawSlug.startsWith('bg_') || rawSlug.startsWith('cg_')) {
    const id = normalizeSegment(rawSlug);
    const needsReview = wasEmpty || validateAssetId(id, 'background', []) !== null;
    return { ok: true, id, category: 'background', ext, needsReview };
  }
  if (rawSlug.startsWith('ui_')) {
    const id = normalizeSegment(rawSlug);
    const needsReview = wasEmpty || validateAssetId(id, 'ui', []) !== null;
    return { ok: true, id, category: 'ui', ext, needsReview };
  }

  const wrongGroupPrefix = hasAnyPrefix(rawSlug, AUDIO_PREFIXES);
  const firstUnderscore = rawSlug.indexOf('_');
  let id: string;
  let hasMultipleUnderscores = false;

  if (firstUnderscore === -1) {
    id = normalizeSegment(rawSlug);
  } else {
    const character = normalizeSegment(rawSlug.slice(0, firstUnderscore));
    const rest = rawSlug.slice(firstUnderscore + 1);
    hasMultipleUnderscores = rest.includes('_');
    id = `${character}.${normalizeSegment(rest)}`;
  }

  const needsReview =
    wasEmpty ||
    wrongGroupPrefix ||
    hasMultipleUnderscores ||
    validateAssetId(id, 'sprite', []) !== null;
  return { ok: true, id, category: 'sprite', ext, needsReview };
}

/**
 * Gợi ý id, category, ext và cờ cần kiểm tra từ tên file khi nhập asset (AC-18, AC-29).
 *
 * - Lấy đuôi file viết thường; đuôi không thuộc ảnh/âm thanh trả `{ ok: false, error: 'unsupported_extension', ext }`.
 * - Slug hoá phần tên (bỏ đuôi, viết thường, ký tự ngoài `[a-z0-9]` thành `_`, cắt `_` hai đầu, thêm `_` nếu bắt đầu bằng số, rỗng thành `asset` và đánh dấu `needsReview`).
 * - Với ảnh, ưu tiên `context.character`, tiếp theo đường dẫn `sprites/<nhân vật>/<file>` (không phân biệt hoa thường tên thư mục `sprites`), rồi bảng AC-18 (`bg_`/`cg_`, `ui_`, còn lại là sprite tách tối đa một dấu `.`).
 * - Với âm thanh, luôn theo bảng AC-18 (`bgm_`, `sfx_`/`se_`, `voice_`, còn lại là `bgm`).
 * - Đánh dấu `needsReview` khi sprite có từ hai `_` trở lên, slug rỗng, tiền tố sai nhóm, hoặc `validateAssetId` báo lỗi.
 */
export function suggestAssetFromFileName(
  fileName: string,
  context?: AssetImportContext,
): AssetSuggestion {
  const { base, ext } = splitFileName(fileName);
  const isImage = IMAGE_EXT_SET.has(ext);
  const isAudio = AUDIO_EXT_SET.has(ext);

  if (!isImage && !isAudio) {
    return { ok: false, error: 'unsupported_extension', ext };
  }

  const { slug: rawSlug, wasEmpty } = slugifyRaw(base);

  if (isAudio) {
    return suggestAudio(rawSlug, wasEmpty, ext);
  }

  const characterCtx = resolveCharacter(context);
  if (characterCtx !== null) {
    return suggestImageWithCharacter(
      rawSlug,
      wasEmpty,
      ext,
      characterCtx.characterId,
      characterCtx.characterWasEmpty,
    );
  }

  return suggestImageByTable(rawSlug, wasEmpty, ext);
}
