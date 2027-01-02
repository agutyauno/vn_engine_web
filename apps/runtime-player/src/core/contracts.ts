import type {
  EngineDiagnostic,
  Instruction,
  PlayInstruction,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  RouteWaypoint,
} from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';

export type PlayerMode = 'TITLE' | 'GAMEPLAY' | 'INSPECT' | 'STANDBY' | 'HALTED';
export type TextPlaybackMode = 'NORMAL' | 'AUTO' | 'SKIP';

export type DialogueFontSize = 'small' | 'medium' | 'large';

/** Cách hiện lựa chọn không đủ điều kiện (TASK-APPLY-SETTINGS AC-09). */
export type UnmetChoiceDisplay = ProjectGameplaySettings['unmetChoiceDisplay'];

/**
 * Cài đặt dự án player nhận từ bundle hoặc hot reload (đã sanitize).
 * Gameplay là mặc định của player; lựa chọn của người chơi (overrides) vẫn thắng.
 */
export interface ProjectRuntimeSettings {
  /** Kích thước sân khấu và khoá tỷ lệ (Pha 3); `orientation` không được đọc. */
  display?: ProjectDisplaySettings;
  gameplay?: ProjectGameplaySettings;
}

export interface PlayerSettingsData {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  voiceVolume: number;
  isMuted: boolean;
  textSpeed: number;
  autoDelayMs: number;
  fontSize: DialogueFontSize;
  boxOpacity: number;
  stageScaleMode: 'auto' | 'native';
  /** Ẩn Control Bar (Hide System UI), lưu như cài đặt người chơi (TASK-player-ui-redesign AC-11). */
  hideSystemUI: boolean;
}

/** Kích thước sân khấu player đang áp dụng (TASK-APPLY-SETTINGS Pha 3, AC-12). */
export interface PlayerDisplayState {
  width: number;
  height: number;
  lockAspectRatio: boolean;
}

/** Sân khấu mặc định khi dự án không gửi display: 1920×1080, giữ tỷ lệ. */
export const DEFAULT_PLAYER_DISPLAY: Readonly<PlayerDisplayState> = Object.freeze({
  width: 1920,
  height: 1080,
  lockAspectRatio: true,
});

export const DEFAULT_PLAYER_SETTINGS: PlayerSettingsData = {
  masterVolume: 1.0,
  musicVolume: 0.8,
  sfxVolume: 0.8,
  voiceVolume: 1.0,
  isMuted: false,
  textSpeed: 40,
  autoDelayMs: 1500,
  fontSize: 'medium',
  boxOpacity: 0.85,
  stageScaleMode: 'auto',
  hideSystemUI: false,
};

/** Các key PlayerSettingsData mà cài đặt dự án điều khiển (TASK-APPLY-SETTINGS). */
export type ProjectControlledPlayerSettings = Pick<
  PlayerSettingsData,
  'textSpeed' | 'autoDelayMs' | 'masterVolume' | 'musicVolume' | 'sfxVolume' | 'voiceVolume'
>;

/** Mặc định player cho các trường dự án điều khiển (đầu vào đã sanitize). */
export function gameplayToPlayerDefaults(
  g: ProjectGameplaySettings,
): ProjectControlledPlayerSettings {
  return {
    textSpeed: g.textSpeed,
    autoDelayMs: g.autoForwardDelay,
    masterVolume: g.defaultVolumes.master,
    musicVolume: g.defaultVolumes.bgm,
    sfxVolume: g.defaultVolumes.sfx,
    voiceVolume: g.defaultVolumes.voice,
  };
}

/** Cấu hình title đã được phân giải thành URL/key, kernel không biết gì về AssetRef. */
export interface TitleScreenConfig {
  /** Fallback 'Visual Novel'. */
  title: string;
  /** Phiên bản game (lấy từ gameVersion). */
  version?: string;
  /** Tác giả, hiện ở màn Credits. */
  author?: string;
  /** Nội dung nhiều dòng của màn Credits (chữ thuần). */
  credits?: string;
  backgroundUrl?: string;
  logoUrl?: string;
  /** Key mà AudioAdapter.playMusic hiểu được. */
  bgmTrack?: string;
}

export type ToastTone = 'success' | 'info' | 'error';

export interface AudioAdapterContract {
  playMusic?(track: string, options?: { loop?: boolean; fadeInMs?: number }): Promise<void>;
  stopMusic?(fadeOutMs?: number): Promise<void>;
  playSound?(effect: string, options?: { volume?: number }): Promise<void>;
  playVoice(voiceFile: string): void | Promise<void>;
  stopVoice(): void;
  stopAll(): void;
  setVolume(channel: 'master' | 'music' | 'sound' | 'voice' | string, volume: number): void;
  applySideEffect(effect: Instruction): void;
  syncStateCatchUp(effects: Map<string, PlayInstruction>): void;
}

export type { StepResult } from '@vn-engine/shared-types';

export interface AudioChannelState {
  masterVolume: number;
  channelVolumes: Record<string, number>;
  isMuted: boolean;
  currentTracks: Record<string, string | undefined>;
}

export interface SaveSlotData {
  slotIndex: number;
  timestamp: number;
  thumbnailDataUrl: string;
  currentScene: string;
  previewText: string;
  speakerName?: string;
  dialogueCounter: number;
  serializedState: string;
  scriptHash?: string;
  /** Tối đa 100 mục backlog cuối cùng tính tới lúc lưu. */
  backlog?: BacklogEntry[];
}

export interface BacklogEntry {
  id: string;
  speakerName?: string;
  speakerColorHex?: string;
  text: string;
  voiceAssetId?: string;
  timestamp: number;
}

export interface TypewriterSegment {
  text: string;
  color?: string;
  pauseAfterMs?: number;
  speedMultiplier?: number;
}

export interface BacklogTextSegment {
  text: string;
  color?: string;
}

export interface DesyncModalData {
  slotIndex: number;
  currentHash: string;
  saveHash: string;
  sceneName: string;
}

/** Thông tin lỗi runtime VM hiển thị trong hộp lỗi của player. */
export interface RuntimeErrorInfo {
  code: string;
  message: string;
  sceneName?: string;
  /** Tên file trong project; không biết thì không có. */
  fileName?: string;
  line?: number;
  showDetails: boolean;
}

export interface PlayerViewState {
  mode: PlayerMode;
  playbackMode: TextPlaybackMode;
  isControlsHidden: boolean;
  isCleanArtMode: boolean;
  isAwaitingPauseAdvance: boolean;
  dialogue: {
    isVisible: boolean;
    speakerName?: string;
    speakerColorHex?: string;
    rawText: string;
    isComplete: boolean;
    canAdvance: boolean;
    isSeen: boolean;
  };
  activeChoices: Array<{
    text: string;
    targetScene: string;
    isSatisfied: boolean;
  }> | null;
  activeInput?: {
    prompt: string;
    defaultValue: string;
  } | null;
  activeInspectModal: {
    assetUrl: string;
    title?: string;
  } | null;
  activeModal:
    'none' | 'save' | 'load' | 'backlog' | 'settings' | 'inspect' | 'desync' | 'runtime_error';
  /** Lỗi runtime VM đang chặn gameplay; kernel luôn đặt (mặc định null), tuỳ chọn để state giả trong test thiếu trường vẫn hợp lệ. */
  runtimeError?: RuntimeErrorInfo | null;
  settings: {
    textSpeed: number;
    autoDelayMs: number;
    fontSize: DialogueFontSize;
    boxOpacity: number;
    /**
     * Lấy từ dự án (AC-09). Kernel luôn đặt giá trị; tuỳ chọn trong kiểu để state dựng
     * tay (test, UI cũ) thiếu trường vẫn hợp lệ, khi đó coi như 'disabled'.
     */
    unmetChoiceDisplay?: UnmetChoiceDisplay;
  };
  activeToast: {
    message: string;
    id: number;
    tone: ToastTone;
  } | null;
  titleConfig: TitleScreenConfig;
  hasSaveData: boolean;
  pendingConfirm: 'quick_load_overwrite' | null;
  audio: AudioChannelState;
  backlog: BacklogEntry[];
  saveSlots: Array<SaveSlotData | null>;
  quickSaveSlot: SaveSlotData | null;
  desyncData?: DesyncModalData;
  /**
   * Kích thước sân khấu theo dự án (AC-12). Kernel luôn đặt giá trị; tuỳ chọn trong
   * kiểu để state dựng tay thiếu trường vẫn hợp lệ, khi đó UI dùng DEFAULT_PLAYER_DISPLAY.
   */
  display?: PlayerDisplayState;
}

export interface KernelAdapters {
  renderer?: {
    applySideEffect: (instr: Instruction) => Promise<void>;
    syncStateCatchUp: (catchUp: CatchUpVisualState) => Promise<void>;
    captureThumbnail?: () => Promise<string>;
  };
  audio?: {
    applySideEffect: (instr: Instruction) => void;
    syncStateCatchUp: (activeAudio: Map<string, PlayInstruction>) => void;
    stopVoice: () => void;
    stopAll?: () => void;
    setVolume?: (channel: string, volume: number) => void;
    setMute?: (muted: boolean) => void;
    playVoice?: (assetId: string) => void;
    playMusic?: (track: string, options?: { loop?: boolean; fadeInMs?: number }) => Promise<void>;
    stopMusic?: (fadeOutMs?: number) => Promise<void>;
  };
  storage?: {
    getSeenDialogues: () => Set<string>;
    saveSeenDialogue: (key: string) => void;
    saveSeenDialogues?: (seen: Set<string>) => void;
    getSlots?: () => Array<SaveSlotData | null>;
    getQuickSave?: () => SaveSlotData | null;
    saveSlot?: (data: SaveSlotData) => Promise<void>;
    loadSlot?: (slotIndex: number) => Promise<SaveSlotData | null>;
    /** Object đầy đủ (mặc định + overrides); kernel chỉ dùng khi thiếu getSettingsOverrides. */
    getSettings?: () => PlayerSettingsData;
    /** Chỉ các mục người chơi đã đổi. */
    getSettingsOverrides?: () => Partial<PlayerSettingsData>;
    /** Gộp patch vào overrides. */
    saveSettings?: (settings: Partial<PlayerSettingsData>) => void;
    /** Xoá mọi overrides (Restore Defaults). */
    clearSettings?: () => void;
    deleteSlot?: (slotIndex: number) => Promise<void>;
    getMostRecentSave?: () => SaveSlotData | null;
  };
}

export interface PlayerUIActions {
  startNewGame: () => void;
  returnToTitle: () => void;
  advance: () => void;
  completeDialogue: () => void;
  selectChoice: (index: number) => void;
  submitInput?: (value: string) => void;
  rollback: () => void;
  toggleAuto: () => void;
  toggleSkip: () => void;
  /** Giữ Ctrl để skip (AC-12); tuỳ chọn để mock cũ vẫn hợp kiểu. */
  startHeldSkip?: () => void;
  endHeldSkip?: () => void;
  toggleHideControls: () => void;
  toggleCleanArt: () => void;
  toggleMute: () => void;
  openModal: (modal: 'save' | 'load' | 'backlog' | 'settings') => void;
  closeModal: () => void;
  closeInspect: () => void;
  setAudioVolume: (channel: string, volume: number) => void;
  setTextSpeed: (charsPerSec: number) => void;
  setAutoDelay: (delayMs: number) => void;
  setFontSize: (size: DialogueFontSize) => void;
  setBoxOpacity: (opacity: number) => void;
  restoreDefaultSettings: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  saveSlot: (slotIndex: number) => Promise<void>;
  loadSlot: (slotIndex: number) => Promise<void>;
  quickSave: () => Promise<void>;
  quickLoad: () => Promise<void>;
  replayVoice: (assetId: string) => void;
  resolveDesync: (choice: 'continue' | 'restart' | 'cancel') => void;
  continueGame: () => Promise<void>;
  deleteSlot: (slotIndex: number) => Promise<void>;
  confirmPending: () => Promise<void>;
  cancelPending: () => void;
  unlockAudio: () => void;
}

export interface PlayerUIContract {
  state: PlayerViewState;
  actions: PlayerUIActions;
}

export interface VNRuntimeKernelOptions {
  initialMode?: PlayerMode;
  projectId?: string;
  titleConfig?: Partial<TitleScreenConfig>;
  entryScene?: string;
  /** Resolve an asset key (e.g. an inspect image) to a displayable URL. */
  assetGraphicResolver?: (key: string, variant?: string) => string | undefined;
  /** Cài đặt dự án (đã sanitize) làm mặc định cho settings của player. */
  projectSettings?: ProjectRuntimeSettings;
  /** Hiện chi tiết kỹ thuật trong hộp lỗi runtime. Mặc định true. */
  showRuntimeErrorDetails?: boolean;
  /** Gọi một lần mỗi khi kernel vào trạng thái lỗi runtime. */
  onRuntimeError?: (diagnostic: EngineDiagnostic) => void;
  /** Gọi cho mỗi cảnh báo của lượt nhảy có đích (mã `W_ROUTE_*`, `severity: 'warning'`). */
  onWarning?: (diagnostic: EngineDiagnostic) => void;
}

export interface LoadProgramOptions {
  scene?: string;
  line?: number;
  /** File chứa `line`; có thì chỉ tìm lệnh đích trong file đó. */
  fileId?: string;
  /** Tên file theo id, chỉ để hiển thị trong hộp lỗi. */
  fileNames?: Record<string, string>;
  /** Các điểm dừng cần đi qua theo thứ tự khi chạy tới đích. */
  routeWaypoints?: RouteWaypoint[];
  preserveState?: boolean;
  /** Play/F5 - chơi lại từ đầu. */
  restart?: boolean;
  projectId?: string;
  assets?: unknown[];
  startAtTitle?: boolean;
  /** Đang ở TITLE thì bắt đầu game ngay (người dùng bấm Play ở chế độ Scene). */
  startGameplay?: boolean;
}

// Lỗi dùng chung giữa kernel và StorageAdapter: đặt ở contracts để core
// không phụ thuộc vào một adapter cụ thể.
/** Ném khi localStorage đầy quota; KHÔNG bật memory fallback (TASK-PLY-SAVEFIX). */
export class StorageQuotaError extends Error {
  public readonly key: string;

  constructor(key: string) {
    super(`Storage quota exceeded while writing "${key}"`);
    this.key = key;
    this.name = 'StorageQuotaError';
  }
}
