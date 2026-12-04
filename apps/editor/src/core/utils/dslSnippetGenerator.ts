import type { AssetRef } from '@vn-engine/shared-types';

/**
 * Sinh đoạn mã DSL để chèn cho asset theo category và id (AC-13); trả về null với loại `ui`.
 */
export function generateDslSnippet(_asset: Pick<AssetRef, 'id' | 'category'>): string | null {
  throw new Error('Not implemented');
}
