import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';

const SNIPPET_BUILDERS: Record<AssetCategory, (id: string) => string | null> = {
  background: id => `background ${id}`,
  sprite: id => `show ${id}`,
  bgm: id => `play music ${id}`,
  sfx: id => `play sound ${id}`,
  voice: id => `play voice ${id}`,
  ui: () => null,
};

/**
 * Sinh đoạn mã DSL để chèn cho asset theo category và id (AC-13); trả về null với loại `ui`.
 */
export function generateDslSnippet(asset: Pick<AssetRef, 'id' | 'category'>): string | null {
  return SNIPPET_BUILDERS[asset.category](asset.id);
}
