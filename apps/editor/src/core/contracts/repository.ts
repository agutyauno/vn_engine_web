import type {
  Project,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectEditorSettings,
  ScriptFile,
} from '@vn-engine/shared-types';

export type { Project, ProjectDisplaySettings, ProjectGameplaySettings, ProjectEditorSettings };

export type DisplaySettings = ProjectDisplaySettings;
export type GameplaySettings = ProjectGameplaySettings;
export type EditorSettings = ProjectEditorSettings;

export interface StorageEstimate {
  usedBytes: number;
  quotaBytes: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description?: string;
  updatedAt: number;
  canvasWidth: number;
  canvasHeight: number;
  orientation: 'landscape' | 'portrait';
  scriptCount: number;
  assetCount: number;
  totalSizeBytes: number;
  coverAssetId?: string;
}

export interface CreateProjectParams {
  title: string;
  description?: string;
  displaySettings: ProjectDisplaySettings;
  gameplaySettings?: Partial<ProjectGameplaySettings>;
  editorSettings?: Partial<ProjectEditorSettings>;
}

export interface AssetBlobRecord {
  projectId: string;
  assetId: string;
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
  updatedAt: number;
}

export interface ProjectRepository {
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project | null>;
  createProject(params: CreateProjectParams): Promise<Project>;
  updateProject(project: Project): Promise<void>;
  deleteProject(id: string): Promise<void>;
  duplicateProject(id: string, newTitle: string): Promise<Project>;
  getStorageUsage(): Promise<StorageEstimate>;
  /** File của asset được lưu riêng theo từng project: hai project dùng cùng assetId không đụng nhau. */
  getAssetBlob(projectId: string, assetId: string): Promise<Blob | null>;
  saveAssetBlob(projectId: string, assetId: string, blob: Blob): Promise<void>;
  /** Lưu project và xoá file của các asset trong một transaction; lỗi thì không đổi gì. */
  saveProjectWithAssetDeletions(project: Project, assetIds: readonly string[]): Promise<void>;
  /**
   * Ghi project mới cùng mọi file asset (khoá là assetId) trong một transaction: thất bại thì
   * không ghi gì. Từ chối nếu ID project đã tồn tại.
   */
  createProjectWithAssets(project: Project, blobs: ReadonlyMap<string, Blob>): Promise<void>;
  /**
   * Lưu project và đổi khoá blob trong một transaction trên project và kho blob;
   * lỗi thì không đổi gì.
   */
  saveProjectWithAssetRenames(
    project: Project,
    renames: ReadonlyArray<{ from: string; to: string }>,
  ): Promise<void>;
}

export class LegacyAssetFormatError extends Error {
  constructor(message = 'This project uses an outdated asset format.') {
    super(message);
    this.name = 'LegacyAssetFormatError';
  }
}

export interface DraftSnapshot {
  projectId: string;
  /** Bản sao project.files tại lúc chụp. */
  files: ScriptFile[];
  /** project.updatedAt trong store tại lúc chụp (thời điểm sửa gần nhất). */
  projectUpdatedAt: number;
  /** Date.now() lúc chụp; chỉ để hiển thị. */
  capturedAt: number;
}

export interface DraftSnapshotRepository {
  getSnapshot(projectId: string): Promise<DraftSnapshot | null>;
  /** Ghi đè nháp hiện có của cùng projectId. */
  saveSnapshot(snapshot: DraftSnapshot): Promise<void>;
  /** Không lỗi khi không có nháp. */
  deleteSnapshot(projectId: string): Promise<void>;
}
