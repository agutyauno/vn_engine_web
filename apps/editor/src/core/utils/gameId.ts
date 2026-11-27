import type { Project } from '@vn-engine/shared-types';

/** Khuôn của mã game: đủ cho UUID và các id sinh cục bộ, an toàn làm khoá lưu trữ. */
export const GAME_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Mã game hiệu lực: save của người chơi trong gói xuất bản gắn vào giá trị này. */
export function resolveGameId(project: Pick<Project, 'id' | 'gameId'>): string {
  return project.gameId ?? project.id;
}
