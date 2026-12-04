import type { AssetCategory } from '@vn-engine/shared-types';

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'svg'] as const;
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'] as const;

export interface AssetImportContext {
  character?: string;
  relativePath?: string;
}

export type AssetSuggestion =
  | { ok: true; id: string; category: AssetCategory; ext: string; needsReview: boolean }
  | { ok: false; error: 'unsupported_extension'; ext: string };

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
  _fileName: string,
  _context?: AssetImportContext,
): AssetSuggestion {
  throw new Error('Not implemented');
}
