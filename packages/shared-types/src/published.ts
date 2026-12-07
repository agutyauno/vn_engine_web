import type { Instruction } from './instruction';
import type {
  AssetRef,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectTitleSettings,
} from './project';

export const PUBLISHED_BUNDLE_FORMAT_VERSION = 1 as const;

/**
 * Định dạng gói game đã xuất bản (Published Game Bundle - ADR-019 / TASK-PLY-LOADER).
 * Chứa toàn bộ bytecode program, asset metadata và cấu hình cần thiết để player chạy độc lập.
 */
export interface PublishedGameBundle {
  formatVersion: 1;
  projectId: string;
  title: string;
  titleSettings?: ProjectTitleSettings;
  entryScene?: string;
  /** Cài đặt Display của dự án, đã chuẩn hoá khi build (TASK-APPLY-SETTINGS). */
  displaySettings?: ProjectDisplaySettings;
  /** Cài đặt Gameplay của dự án, đã chuẩn hoá khi build (TASK-APPLY-SETTINGS). */
  gameplaySettings?: ProjectGameplaySettings;
  /** Tác giả, lấy từ ProjectMetadata.author khi build. */
  author?: string;
  /** Phiên bản game do tác giả nhập (vd "1.2.0"), lấy từ ProjectMetadata.gameVersion; khác `version` dùng cho concurrency. */
  gameVersion?: string;
  program: Instruction[];
  assets: AssetRef[];
  publishedAt: number;
}
