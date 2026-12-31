// ==========================================
// CẤU TRÚC PROJECT & METADATA (TAD 2.3, system_architecture.md 3.1)
// ==========================================

export interface ProjectDisplaySettings {
  width: number;
  height: number;
  orientation: 'landscape' | 'portrait';
  lockAspectRatio: boolean;
}
export type DisplaySettings = ProjectDisplaySettings;

export interface ProjectGameplaySettings {
  unmetChoiceDisplay: 'hidden' | 'disabled';
  textSpeed: number;
  autoForwardDelay: number;
  defaultVolumes: {
    master: number;
    bgm: number;
    sfx: number;
    voice: number;
  };
}
export type GameplaySettings = ProjectGameplaySettings;

export interface ProjectEditorSettings {
  autoSave: boolean;
  autoSaveDebounceMs: number;
  /** Bật thì scene có thể chạy hết mà không có goto/end/return là lỗi biên dịch. Không có = tắt. */
  requireExplicitSceneEndings?: boolean;
}
export type EditorSettings = ProjectEditorSettings;

/** Branding cho Title Screen; mỗi trường là AssetRef.id (TASK-title-branding-and-saveload-system §3.1). */
export interface ProjectTitleSettings {
  backgroundAssetId?: string;
  logoAssetId?: string;
  bgmAssetId?: string;
  /** Nội dung nhiều dòng của màn Credits; trống thì màn Credits chỉ hiện tên game, tác giả, phiên bản. */
  credits?: string;
}

export interface ProjectMetadata {
  id: string; // UUIDv4
  title: string;
  description?: string;
  author?: string; // Hiện "By <author>" ở màn Credits; trống thì ẩn dòng đó
  gameVersion?: string; // Phiên bản game do tác giả nhập (vd "1.2.0"), hiện ở Title và Credits; khác `version`
  version: number; // Optimistic Concurrency Check (ADR-011)
  ownerId: string; // Supabase auth.uid() (ADR-019)
  defaultLanguage: string;
  entryScene?: string;
  updatedAt?: number;
  displaySettings?: ProjectDisplaySettings;
  gameplaySettings?: ProjectGameplaySettings;
  editorSettings?: ProjectEditorSettings;
  publishedGameId?: string; // Lưu game-id trên Cloudflare R2 khi publish (TAD 7.1, ADR-019)
  titleSettings?: ProjectTitleSettings; // optional nên project cũ không cần migrate
  /**
   * Mã game mà save của người chơi gắn vào; giữ nguyên khi nhân bản và khôi phục sao lưu.
   * Không có thì dùng `id` (TASK-GAME-ID).
   */
  gameId?: string;
}

export interface Project extends ProjectMetadata {
  files: ScriptFile[]; // Danh sách file kịch bản đa chương
  variables: VariableDeclaration[];
  assets: AssetRef[];
  uiScreens: UICustomScreen[];
  customScripts: CustomScriptScreen[];
}

export interface ScriptFile {
  id: string; // UUIDv4
  name: string; // Tên chương: "chapter1.vns"
  content: string; // Nội dung DSL
  order: number;
  version: number;
  updatedBy?: string; // Supabase auth.uid() của người sửa gần nhất (P1)
}

export interface VariableDeclaration {
  name: string;
  type: 'string' | 'number' | 'boolean';
  defaultValue: string | number | boolean;
}

export type AssetCategory = 'background' | 'sprite' | 'bgm' | 'sfx' | 'voice' | 'ui';

export interface AssetRef {
  /** Khoá duy nhất, chữ thường. Sprite: '<sprite>' (default) hoặc '<sprite>.<variant>'. */
  id: string;
  category: AssetCategory;
  /** Đuôi file, chữ thường, không có dấu chấm (ví dụ 'png'). Không hiển thị cho người dùng. */
  ext: string;
  storageUrl: string; // URL CDN Cloudflare R2
  sizeBytes: number;
  version?: number; // Optimistic Concurrency Check (ADR-011)
}

export interface UICustomScreen {
  id: string; // UUIDv4
  name: string;
  targetSlot:
    'dialogueBox' | 'choiceMenu' | 'backlog' | 'mainMenu' | 'settingsMenu' | 'saveLoadScreen';
  template: string;
  cssContent?: string;
  version?: number;
}

export interface CustomScriptScreen {
  id: string; // UUIDv4
  name: string;
  scriptContent: string;
  version?: number;
}
