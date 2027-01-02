import type {
  EngineDiagnostic,
  Instruction,
  DialogueInstruction,
  ChoiceInstruction,
  PauseInstruction,
  InputInstruction,
  PlayInstruction,
} from '@vn-engine/shared-types';
import {
  VisualNovelVM,
  SceneNotFoundError,
  decodeLiteralBraces,
  type GuidedRunResult,
  type GuidedRunTarget,
  type GuidedRunWarning,
} from '@vn-engine/core-vm';
import { createRouteGuide } from '@vn-engine/dsl-compiler';
import type {
  DialogueFontSize,
  KernelAdapters,
  PlayerDisplayState,
  PlayerSettingsData,
  PlayerViewState,
  ProjectRuntimeSettings,
  RuntimeErrorInfo,
  SaveSlotData,
  BacklogEntry,
  VNRuntimeKernelOptions,
  LoadProgramOptions,
  TitleScreenConfig,
  ToastTone,
} from './contracts';
import { stripControlTags, stripRhythmTags } from './typewriter';
import {
  DEFAULT_PLAYER_DISPLAY,
  DEFAULT_PLAYER_SETTINGS,
  StorageQuotaError,
  gameplayToPlayerDefaults,
} from './contracts';

const TOAST_DURATION_MS = 2500;
const MAX_SAVE_BACKLOG_ENTRIES = 100;

const ROUTE_WARNING_META: Record<GuidedRunWarning['kind'], { code: string; message: string }> = {
  forced_condition: {
    code: 'W_ROUTE_FORCED_CONDITION',
    message: 'Route seek forced a condition branch to reach the target.',
  },
  forced_choice: {
    code: 'W_ROUTE_FORCED_CHOICE',
    message: 'Route seek forced a disabled choice to reach the target.',
  },
  input_default: {
    code: 'W_ROUTE_INPUT_DEFAULT',
    message: 'Route seek used the default value for an input prompt.',
  },
  adjusted_condition: {
    code: 'W_ROUTE_ADJUSTED_CONDITION',
    message: 'Route seek adjusted variables to satisfy a condition.',
  },
};

function formatAdjustedConditionMessage(
  assignments: GuidedRunWarning['assignments'],
  fallback: string,
): string {
  if (!assignments || assignments.length === 0) {
    return fallback;
  }
  const parts = assignments.map(
    ({ name, value }) =>
      `${name} = ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`,
  );
  return `Route seek set ${parts.join(', ')} to satisfy a condition.`;
}

/** Tạo bản sao nông mảng backlog để lượt chơi sau không làm đổi dữ liệu đã lưu trong slot. */
function cloneBacklog(entries?: readonly BacklogEntry[]): BacklogEntry[] {
  return (entries ?? []).map(e => ({ ...e }));
}

export class VNRuntimeKernel {
  private vm: VisualNovelVM;
  private adapters: KernelAdapters;
  private options?: VNRuntimeKernelOptions;
  private state: PlayerViewState;
  private subscribers: Set<(state: PlayerViewState) => void> = new Set();
  private seenDialogues: Set<string> = new Set();
  private isAutoPaused = false;
  private audioUnlocked = false;
  private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private skipTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingVoiceAssetId: string | null = null;
  private pendingRestoreSnapshot: string | null = null;
  private pendingDesyncSlot: SaveSlotData | null = null;
  private isAdvancing = false;
  private executionGeneration = 0;
  private pendingTitleOverrides: Map<
    string,
    { value: string | number | boolean; scope?: 'global' | 'local' }
  > = new Map();
  private runtimeErrorCounter = 0;
  private routeWarningCounter = 0;
  /**
   * Hẹn giờ đến hạn khi modal đang mở. Khi modal đóng: Auto chờ thêm một nhịp `autoDelayMs`
   * để câu thoại không đổi ngay trước mắt người chơi; Wait/Skip chạy tiếp ngay.
   */
  private heldTimedAdvance: 'auto' | 'skip' | 'other' | null = null;
  private program: Instruction[];
  private entryScene?: string;
  /** Tên file theo id để hiển thị trong hộp lỗi runtime. */
  private fileNames: Record<string, string> = {};
  /** Cài đặt dự án hiện tại (mặc định của player, TASK-APPLY-SETTINGS AC-07). */
  private projectSettings: ProjectRuntimeSettings = {};
  /** Các mục người chơi đã đổi; luôn khớp với overrides trong storage. */
  private playerOverrides: Partial<PlayerSettingsData> = {};
  /** Cờ đánh dấu đang bật skip do giữ phím (AC-12). */
  private heldSkipActive = false;

  constructor(program: Instruction[], adapters?: KernelAdapters, options?: VNRuntimeKernelOptions) {
    this.program = program;
    this.entryScene = options?.entryScene;
    this.adapters = adapters ?? {};
    this.options = options;
    this.vm = new VisualNovelVM(program);

    if (this.adapters.storage?.getSeenDialogues) {
      this.seenDialogues = new Set(this.adapters.storage.getSeenDialogues());
    }

    const defaultSlots: Array<SaveSlotData | null> = [null, null, null, null, null, null];
    const initialSlots = this.adapters.storage?.getSlots?.() ?? defaultSlots;
    const initialQuickSave = this.adapters.storage?.getQuickSave?.() ?? null;

    const initialMode = options?.initialMode ?? 'TITLE';
    const titleConfig = this.buildTitleConfig(options?.titleConfig);
    const hasSaveData = initialQuickSave !== null || initialSlots.some(s => s !== null);

    this.state = {
      mode: initialMode,
      playbackMode: 'NORMAL',
      isControlsHidden: false,
      isCleanArtMode: false,
      isAwaitingPauseAdvance: false,
      dialogue: {
        isVisible: false,
        rawText: '',
        isComplete: false,
        canAdvance: false,
        isSeen: false,
        speakerName: undefined,
        speakerColorHex: undefined,
      },
      activeChoices: null,
      activeInput: null,
      activeInspectModal: null,
      activeModal: 'none',
      runtimeError: null,
      settings: {
        textSpeed: DEFAULT_PLAYER_SETTINGS.textSpeed,
        autoDelayMs: DEFAULT_PLAYER_SETTINGS.autoDelayMs,
        fontSize: DEFAULT_PLAYER_SETTINGS.fontSize,
        boxOpacity: DEFAULT_PLAYER_SETTINGS.boxOpacity,
        unmetChoiceDisplay: 'disabled',
      },
      activeToast: null,
      titleConfig,
      hasSaveData,
      pendingConfirm: null,
      audio: {
        masterVolume: DEFAULT_PLAYER_SETTINGS.masterVolume,
        channelVolumes: {
          music: DEFAULT_PLAYER_SETTINGS.musicVolume,
          sound: DEFAULT_PLAYER_SETTINGS.sfxVolume,
          voice: DEFAULT_PLAYER_SETTINGS.voiceVolume,
          ambience: 1.0,
        },
        isMuted: false,
        currentTracks: {},
      },
      backlog: [],
      saveSlots: initialSlots,
      quickSaveSlot: initialQuickSave,
      desyncData: undefined,
      display: { ...DEFAULT_PLAYER_DISPLAY },
    };

    this.projectSettings = { ...options?.projectSettings };
    this.applyProjectDisplay();
    this.playerOverrides = this.readStoredOverrides();
    this.applyEffectiveSettings();
  }

  /**
   * Overrides của người chơi từ storage. Storage cũ không có getSettingsOverrides thì
   * object đầy đủ của getSettings() được coi là overrides của mọi key.
   */
  private readStoredOverrides(): Partial<PlayerSettingsData> {
    const storage = this.adapters.storage;
    if (storage?.getSettingsOverrides) return { ...storage.getSettingsOverrides() };
    if (storage?.getSettings) return { ...storage.getSettings() };
    return {};
  }

  /**
   * Giá trị hiệu lực = DEFAULT_PLAYER_SETTINGS <- mặc định của dự án <- overrides,
   * áp vào state và audio adapter. Không persist.
   */
  private applyEffectiveSettings(): void {
    const gameplay = this.projectSettings.gameplay;
    const projectDefaults = gameplay ? gameplayToPlayerDefaults(gameplay) : {};
    this.applyPlayerSettings({
      ...DEFAULT_PLAYER_SETTINGS,
      ...projectDefaults,
      ...this.playerOverrides,
    });
  }

  /**
   * Thay cài đặt dự án (hot reload) và tính lại giá trị hiệu lực; overrides của người
   * chơi vẫn thắng. Không persist.
   */
  public setProjectSettings(settings: ProjectRuntimeSettings): void {
    this.projectSettings = { ...settings };
    this.applyProjectDisplay();
    this.applyEffectiveSettings();
    this.emit();
  }

  /**
   * Gán object display mới từ projectSettings.display (thiếu thì mặc định) để snapshot
   * cũ không đổi. `display` đã được sanitize ở adapter; `orientation` bị bỏ qua.
   */
  private applyProjectDisplay(): void {
    const display = this.projectSettings.display;
    const next: PlayerDisplayState = display
      ? { width: display.width, height: display.height, lockAspectRatio: display.lockAspectRatio }
      : { ...DEFAULT_PLAYER_DISPLAY };
    this.state.display = next;
  }

  private refreshHasSaveData(): void {
    this.state.hasSaveData =
      this.state.quickSaveSlot !== null || this.state.saveSlots.some(s => s !== null);
  }

  /**
   * Ghi một bộ PlayerSettingsData vào state (tạo object settings/audio mới để
   * snapshot cũ không đổi) và đồng bộ audio adapter. Kênh ambience giữ nguyên.
   * Không persist; bên gọi tự quyết định có saveSettings hay không.
   */
  private applyPlayerSettings(settings: PlayerSettingsData): void {
    this.state.isControlsHidden = settings.hideSystemUI;
    this.state.settings = {
      textSpeed: settings.textSpeed,
      autoDelayMs: settings.autoDelayMs,
      fontSize: settings.fontSize,
      boxOpacity: settings.boxOpacity,
      unmetChoiceDisplay: this.projectSettings.gameplay?.unmetChoiceDisplay ?? 'disabled',
    };
    this.state.audio = {
      ...this.state.audio,
      masterVolume: settings.masterVolume,
      isMuted: settings.isMuted,
      channelVolumes: {
        ...this.state.audio.channelVolumes,
        music: settings.musicVolume,
        sound: settings.sfxVolume,
        voice: settings.voiceVolume,
      },
    };
    this.adapters.audio?.setVolume?.('master', settings.masterVolume);
    this.adapters.audio?.setVolume?.('music', settings.musicVolume);
    this.adapters.audio?.setVolume?.('sound', settings.sfxVolume);
    this.adapters.audio?.setVolume?.('voice', settings.voiceVolume);
    this.adapters.audio?.setMute?.(settings.isMuted);
  }

  /** Ghi riêng các key người chơi vừa đổi (patch) thành overrides. */
  private persistSettings(patch: Partial<PlayerSettingsData>): void {
    this.playerOverrides = { ...this.playerOverrides, ...patch };
    this.adapters.storage?.saveSettings?.(patch);
  }

  private buildTitleConfig(partial?: Partial<TitleScreenConfig>): TitleScreenConfig {
    const rawTitle = partial?.title;
    const title =
      typeof rawTitle === 'string' && rawTitle.trim().length > 0 ? rawTitle.trim() : 'Visual Novel';
    return {
      ...partial,
      title,
    };
  }

  public setTitleConfig(config: Partial<TitleScreenConfig>): void {
    const oldBgmTrack = this.state.titleConfig.bgmTrack;
    this.state.titleConfig = this.buildTitleConfig(config);
    this.emit();

    if (
      this.audioUnlocked &&
      this.state.mode === 'TITLE' &&
      this.state.titleConfig.bgmTrack !== oldBgmTrack
    ) {
      if (this.state.titleConfig.bgmTrack) {
        void this.adapters.audio?.playMusic?.(this.state.titleConfig.bgmTrack, { loop: true });
      } else {
        void this.adapters.audio?.stopMusic?.();
      }
    }
  }

  public setEntryScene(scene?: string): void {
    this.entryScene = scene;
  }

  public getState(): PlayerViewState {
    return { ...this.state };
  }

  public subscribe(listener: (state: PlayerViewState) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = { ...this.state };
    for (const listener of this.subscribers) {
      listener(snapshot);
    }
  }

  private clearTimers(): void {
    this.heldTimedAdvance = null;
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    if (this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    if (this.skipTimer) {
      clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
  }

  private scheduleAutoAdvance(): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.autoAdvanceTimer = setTimeout(() => {
      this.autoAdvanceTimer = null;
      this.advanceFromTimer('auto');
    }, this.state.settings.autoDelayMs);
  }

  /** Modal (trừ inspect, vì khối inspect có thoại bên trong), hộp xác nhận hoặc lỗi runtime đang mở. */
  private isInteractionBlocked(): boolean {
    return (
      this.hasRuntimeError() ||
      (this.state.activeModal !== 'none' && this.state.activeModal !== 'inspect') ||
      this.state.pendingConfirm !== null
    );
  }

  private hasRuntimeError(): boolean {
    return this.state.runtimeError !== null && this.state.runtimeError !== undefined;
  }

  /** Xoá trạng thái lỗi runtime và đưa modal từ 'runtime_error' về 'none'. */
  private clearRuntimeError(): void {
    this.state.runtimeError = null;
    if (this.state.activeModal === 'runtime_error') {
      this.state.activeModal = 'none';
    }
  }

  /** Chuyển kernel sang trạng thái lỗi runtime chặn gameplay và báo diagnostic một lần. */
  private enterRuntimeError(error: unknown): void {
    const code = error instanceof Error ? error.name : 'UnknownError';
    const message = error instanceof Error ? error.message : String(error);
    const vmState = this.vm.getState();
    const loc = this.program[vmState.instructionPointer]?.loc;
    const fileId = loc?.fileId;
    const fileName =
      fileId !== undefined && Object.prototype.hasOwnProperty.call(this.fileNames, fileId)
        ? this.fileNames[fileId]
        : undefined;
    const info: RuntimeErrorInfo = {
      code,
      message,
      sceneName: vmState.currentScene,
      fileName,
      line: loc?.line,
      showDetails: this.options?.showRuntimeErrorDetails ?? true,
    };

    this.clearTimers();
    this.adapters.audio?.stopVoice();
    // Lỗi xảy ra khi còn ở title (loadProgram vào scene): rời title nên dừng nhạc title.
    if (this.state.mode === 'TITLE') {
      void this.adapters.audio?.stopMusic?.();
    }
    this.isAutoPaused = false;
    this.heldSkipActive = false;
    this.state.mode = 'GAMEPLAY';
    this.state.playbackMode = 'NORMAL';
    this.state.isAwaitingPauseAdvance = false;
    this.state.activeChoices = null;
    this.state.activeInput = null;
    this.state.pendingConfirm = null;
    this.state.activeModal = 'runtime_error';
    this.state.runtimeError = info;
    this.state.desyncData = undefined;
    this.pendingRestoreSnapshot = null;
    this.pendingDesyncSlot = null;

    const now = Date.now();
    const diagnostic: EngineDiagnostic = {
      id: `runtime_${now}_${++this.runtimeErrorCounter}`,
      timestamp: now,
      category: 'runtime',
      severity: 'error',
      code,
      message,
      fileId: loc?.fileId,
      line: loc?.line,
    };
    this.options?.onRuntimeError?.(diagnostic);
    this.emit();
  }

  private advanceFromTimer(source: 'auto' | 'skip' | 'other' = 'other'): void {
    if (this.isInteractionBlocked()) {
      this.heldTimedAdvance = source;
      return;
    }
    void this.advance();
  }

  private resumeHeldTimedAdvance(): void {
    const held = this.heldTimedAdvance;
    if (held === null || this.isInteractionBlocked()) return;
    this.heldTimedAdvance = null;
    if (held === 'auto') {
      this.scheduleAutoAdvance();
    } else {
      void this.advance();
    }
  }

  private async beginGameplay(options?: { applyCatchUp?: boolean }): Promise<void> {
    this.clearTimers();
    await this.adapters.audio?.stopMusic?.();
    this.clearRuntimeError();
    this.state.mode = 'GAMEPLAY';
    this.state.isAwaitingPauseAdvance = false;
    this.state.pendingConfirm = null;
    this.isAutoPaused = false;
    if (options?.applyCatchUp) {
      try {
        this.applyCatchUpSync();
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }
      this.syncInspectModal();
    }
    await this.runForward();
  }

  /** Dọn toàn bộ trạng thái phiên chơi, modal, desync, âm thanh và bộ đếm khi Play/F5 chơi lại từ đầu. */
  private resetStateForRestart(): void {
    this.clearTimers();
    this.isAutoPaused = false;
    this.state.activeModal = 'none';
    this.state.activeInspectModal = null;
    this.state.desyncData = undefined;
    this.pendingDesyncSlot = null;
    this.pendingRestoreSnapshot = null;
    this.state.pendingConfirm = null;
    this.adapters.audio?.stopVoice();
    this.adapters.audio?.stopAll?.();
    this.state.audio = { ...this.state.audio, currentTracks: {} };
    this.pendingVoiceAssetId = null;
    this.heldSkipActive = false;
    this.state.playbackMode = 'NORMAL';
    this.state.activeChoices = null;
    this.state.activeInput = null;
    this.state.isAwaitingPauseAdvance = false;
  }

  /** Khởi tạo VM mới từ `this.program`, xoá backlog/dialogue và nhảy `entryScene` nếu có. */
  private prepareNewGame(): void {
    this.executionGeneration++;
    this.vm = new VisualNovelVM(this.program);
    this.state.backlog = [];
    this.state.activeChoices = null;
    this.state.activeInput = null;
    this.state.dialogue = {
      isVisible: false,
      rawText: '',
      isComplete: false,
      canAdvance: false,
      isSeen: false,
      speakerName: undefined,
      speakerColorHex: undefined,
    };
    this.state.isAwaitingPauseAdvance = false;

    if (this.entryScene) {
      try {
        this.vm.jumpToScene(this.entryScene);
      } catch {
        // Scene không tồn tại -> bỏ qua, chạy từ đầu
      }
    }
  }

  public async startNewGame(): Promise<void> {
    this.prepareNewGame();
    if (this.pendingTitleOverrides.size > 0) {
      try {
        this.vm.executePreamble();
        const firstSceneIndex = this.program.findIndex(instr => instr.type === 'SCENE');
        if (firstSceneIndex !== -1 && this.vm.getState().instructionPointer < firstSceneIndex) {
          const firstScene = this.program[firstSceneIndex];
          if (firstScene && firstScene.type === 'SCENE') {
            this.vm.jumpToScene(firstScene.name);
          }
        }
        for (const [name, entry] of this.pendingTitleOverrides) {
          this.vm.setVariable(name, entry.value, entry.scope);
        }
      } catch (error) {
        this.pendingTitleOverrides.clear();
        this.enterRuntimeError(error);
        return;
      }
      this.pendingTitleOverrides.clear();
    }
    await this.beginGameplay();
  }

  public returnToTitle(): void {
    this.clearTimers();
    this.adapters.audio?.stopVoice();
    // Rời game về title: dừng mọi âm thanh của game (nhạc, SFX lặp). Đang ở sẵn title thì
    // không gọi, để không cắt nhạc title đang phát.
    if (this.state.mode !== 'TITLE') {
      this.adapters.audio?.stopAll?.();
      this.state.audio = { ...this.state.audio, currentTracks: {} };
    }
    this.isAutoPaused = false;
    this.heldSkipActive = false;
    this.clearRuntimeError();
    this.state.mode = 'TITLE';
    this.state.playbackMode = 'NORMAL';
    this.state.isAwaitingPauseAdvance = false;
    this.state.dialogue.isVisible = false;
    this.state.activeChoices = null;
    this.state.activeInput = null;
    this.state.activeModal = 'none';
    this.state.pendingConfirm = null;
    this.emit();

    this.audioUnlocked = true;
    if (this.state.titleConfig.bgmTrack) {
      void this.adapters.audio?.playMusic?.(this.state.titleConfig.bgmTrack, { loop: true });
    }
  }

  public unlockAudio(): void {
    if (this.audioUnlocked) return;
    this.audioUnlocked = true;
    if (this.state.mode === 'TITLE' && this.state.titleConfig.bgmTrack) {
      void this.adapters.audio?.playMusic?.(this.state.titleConfig.bgmTrack, { loop: true });
    }
  }

  public async advance(): Promise<void> {
    if (
      this.state.mode !== 'GAMEPLAY' ||
      this.isAdvancing ||
      (this.state.activeInput !== null && this.state.activeInput !== undefined) ||
      this.isInteractionBlocked()
    ) {
      return;
    }
    this.isAdvancing = true;
    try {
      this.state.isAwaitingPauseAdvance = false;
      this.clearTimers();
      this.adapters.audio?.stopVoice();
      await this.runForward();
    } finally {
      this.isAdvancing = false;
    }
  }

  public completeDialogue(): void {
    if (this.hasRuntimeError()) {
      return;
    }
    this.state.dialogue.isComplete = true;
    this.emit();

    if (this.state.playbackMode === 'AUTO') {
      this.scheduleAutoAdvance();
    }
  }

  public async selectChoice(index: number): Promise<void> {
    if (!this.state.activeChoices || this.isInteractionBlocked()) {
      return;
    }

    if (index < 0 || !this.state.activeChoices[index]) {
      throw new Error(
        `Choice index ${index} is out of bounds (total choices: ${this.state.activeChoices.length})`,
      );
    }

    const choice = this.state.activeChoices[index]!;
    if (!choice.isSatisfied) {
      throw new Error(`Choice condition is not satisfied for option: ${choice.text}`);
    }

    if (this.isAdvancing) {
      return;
    }
    this.isAdvancing = true;

    try {
      this.clearTimers();
      this.adapters.audio?.stopVoice();

      try {
        this.vm.choose(index);
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }
      this.state.activeChoices = null;
      this.emit();

      if (this.isAutoPaused) {
        this.state.playbackMode = 'AUTO';
        this.isAutoPaused = false;
      }

      await this.runForward();
    } finally {
      this.isAdvancing = false;
    }
  }

  public async submitInput(value: string): Promise<void> {
    if (
      this.state.mode !== 'GAMEPLAY' ||
      this.state.activeInput === null ||
      this.state.activeInput === undefined ||
      this.isInteractionBlocked() ||
      this.isAdvancing
    ) {
      return;
    }
    this.isAdvancing = true;

    try {
      this.clearTimers();
      this.adapters.audio?.stopVoice();

      try {
        this.vm.submitInput(value);
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }
      this.state.activeInput = null;
      this.emit();

      if (this.isAutoPaused) {
        this.state.playbackMode = 'AUTO';
        this.isAutoPaused = false;
      }

      await this.runForward();
    } finally {
      this.isAdvancing = false;
    }
  }

  public rollback(): boolean {
    if (this.hasRuntimeError()) {
      return false;
    }
    this.clearTimers();
    const result = this.vm.rollback();
    if (!result.success) {
      return false;
    }

    this.adapters.audio?.stopVoice();
    try {
      this.applyCatchUpSync();
      this.syncInteractiveStateFromVm();
    } catch (err) {
      this.enterRuntimeError(err);
      return false;
    }

    // Chỉ pop backlog khi tương tác bị hoàn tác là thoại
    if (result.poppedInteractionType === 'DIALOGUE' && this.state.backlog.length > 0) {
      this.state.backlog.pop();
    }

    // Khôi phục trạng thái chờ tương tác nếu tua ngược vào điểm Pause
    if (result.restoredInteractionType === 'PAUSE') {
      this.state.isAwaitingPauseAdvance = true;
      this.state.dialogue.isComplete = true;
      this.state.dialogue.canAdvance = true;
      if (this.state.playbackMode === 'AUTO') {
        this.scheduleAutoAdvance();
      } else if (this.state.playbackMode === 'SKIP') {
        this.scheduleSkipAdvance();
      }
    } else {
      this.state.isAwaitingPauseAdvance = false;
    }

    this.emit();
    return true;
  }

  private async runForward(): Promise<void> {
    const generation = this.executionGeneration;
    let runResult;
    try {
      runResult = this.vm.runUntilInteractive();
    } catch (error) {
      this.enterRuntimeError(error);
      return;
    }

    for (const sideEffect of runResult.sideEffects) {
      if (this.adapters.renderer?.applySideEffect) {
        await this.adapters.renderer.applySideEffect(sideEffect);
        if (this.executionGeneration !== generation) {
          return;
        }
      }
      if (this.adapters.audio?.applySideEffect) {
        this.adapters.audio.applySideEffect(sideEffect);
      }
      if (sideEffect.type === 'PLAY') {
        const play = sideEffect as PlayInstruction;
        if (play.channel === 'voice') {
          this.pendingVoiceAssetId = play.assetId;
        }
        this.state.audio.currentTracks[play.channel] = play.assetId;
      } else if (sideEffect.type === 'STOP') {
        const stop = sideEffect as { channel: string };
        delete this.state.audio.currentTracks[stop.channel];
      } else if (sideEffect.type === 'INSPECT_BEGIN') {
        const inspect = sideEffect as { assetId: string; title?: string };
        this.state.activeInspectModal = {
          assetUrl: this.resolveInspectAssetUrl(inspect.assetId),
          title: inspect.title !== undefined ? decodeLiteralBraces(inspect.title) : undefined,
        };
        this.state.activeModal = 'inspect';
      } else if (sideEffect.type === 'INSPECT_END') {
        this.state.activeInspectModal = null;
        if (this.state.activeModal === 'inspect') {
          this.state.activeModal = 'none';
        }
      } else if (sideEffect.type === 'HIDE_DIALOGUE') {
        this.state.dialogue.isVisible = false;
        this.emit();
      }
    }

    const step = runResult.stepResult;
    if (step.type === 'SUSPEND_DIALOGUE') {
      if (step.instruction.type === 'DIALOGUE') {
        this.handleDialogue(step.instruction);
      }
    } else if (step.type === 'SUSPEND_CHOICE') {
      if (step.instruction.type === 'CHOICE') {
        try {
          this.handleChoice(step.instruction);
        } catch (error) {
          this.enterRuntimeError(error);
          return;
        }
      }
    } else if (step.type === 'SUSPEND_WAIT') {
      this.handleWait(step.duration);
    } else if (step.type === 'SUSPEND_PAUSE') {
      this.handlePause(step.instruction);
    } else if (step.type === 'SUSPEND_INPUT') {
      this.handleInput(step.instruction);
    } else if (step.type === 'HALTED') {
      // Hết kịch bản: VM chỉ tới đây sau khi người chơi bấm qua câu cuối (hoặc Auto/Skip làm thay).
      this.returnToTitle();
    }
  }

  /** Kernel không tự gán màu tên mặc định (AC-30); trả `undefined` để UI dùng màu theo theme. */
  private resolveSpeakerColor(_characterId?: string | null): string | undefined {
    return undefined;
  }

  private resolveSpeakerName(instruction?: DialogueInstruction | null): string | undefined {
    if (!instruction) return undefined;
    const speaker = instruction.speaker ?? instruction.character;
    if (!speaker) return undefined;
    return speaker.trim();
  }

  private handleDialogue(instruction: DialogueInstruction): void {
    const dialogueKey = this.vm.getCurrentDialogueKey();
    const isSeen = dialogueKey ? this.seenDialogues.has(dialogueKey) : false;

    if (this.state.playbackMode === 'SKIP' && !isSeen) {
      this.state.playbackMode = 'NORMAL';
      this.heldSkipActive = false;
    }

    if (dialogueKey) {
      this.seenDialogues.add(dialogueKey);
      this.adapters.storage?.saveSeenDialogue?.(dialogueKey);
    }

    const speakerName = this.resolveSpeakerName(instruction);
    const speakerColorHex = this.resolveSpeakerColor(instruction.character);
    const isSkipping = this.state.playbackMode === 'SKIP';

    this.state.dialogue = {
      isVisible: true,
      rawText: instruction.text,
      speakerName,
      speakerColorHex,
      isComplete: isSkipping,
      canAdvance: true,
      isSeen,
    };

    const backlogEntry: BacklogEntry = {
      id: `backlog_${Date.now()}_${this.state.backlog.length}`,
      speakerName,
      speakerColorHex,
      text: stripRhythmTags(instruction.text),
      voiceAssetId: this.pendingVoiceAssetId ?? undefined,
      timestamp: Date.now(),
    };
    this.state.backlog.push(backlogEntry);
    this.pendingVoiceAssetId = null;

    if (isSkipping) {
      this.scheduleSkipAdvance();
    }

    this.emit();
  }

  /**
   * Đồng bộ trạng thái tương tác (CHOICE và INPUT) từ VM sau khi khôi phục (load, rollback,
   * desync): dựng lại `activeChoices`/`activeInput` nếu VM đang dừng ở đó, ngược lại xoá.
   */
  private syncInteractiveStateFromVm(): void {
    const activeInstr = this.vm.getActiveInstruction();
    if (activeInstr?.type === 'CHOICE') {
      this.handleChoice(activeInstr);
    } else {
      this.state.activeChoices = null;
    }

    const activeInput = this.vm.getActiveInput();
    if (activeInput) {
      this.applyInputSuspend(activeInput);
    } else {
      this.state.activeInput = null;
    }
  }

  private applyInputSuspend(input: { prompt: string; defaultValue?: string }): void {
    if (this.state.playbackMode === 'AUTO') {
      this.isAutoPaused = true;
    }
    if (this.state.playbackMode === 'SKIP') {
      this.state.playbackMode = 'NORMAL';
      this.heldSkipActive = false;
    }
    this.state.activeInput = {
      prompt: decodeLiteralBraces(input.prompt),
      defaultValue: input.defaultValue ?? '',
    };
  }

  private handleInput(instruction: InputInstruction): void {
    this.clearTimers();
    this.applyInputSuspend(instruction);
    this.emit();
  }

  private handleChoice(_instruction: ChoiceInstruction): void {
    if (this.state.playbackMode === 'AUTO') {
      this.isAutoPaused = true;
    }
    if (this.state.playbackMode === 'SKIP') {
      this.state.playbackMode = 'NORMAL';
      this.heldSkipActive = false;
    }

    const availableChoices = this.vm.getAvailableChoices();
    this.state.activeChoices = availableChoices.map(c => ({
      text: decodeLiteralBraces(c.text),
      targetScene: c.targetScene,
      isSatisfied: c.enabled,
    }));

    this.emit();
  }

  private handleWait(duration: number): void {
    this.clearTimers();
    this.waitTimer = setTimeout(() => {
      this.waitTimer = null;
      this.advanceFromTimer();
    }, duration * 1000);
  }

  private handlePause(_instruction: PauseInstruction): void {
    this.state.isAwaitingPauseAdvance = true;
    this.state.dialogue.isComplete = true;
    this.state.dialogue.canAdvance = true;

    if (this.state.playbackMode === 'SKIP') {
      this.scheduleSkipAdvance();
    } else if (this.state.playbackMode === 'AUTO') {
      this.scheduleAutoAdvance();
    }

    this.emit();
  }

  /** Đồng bộ `activeModal` với trạng thái inspect sau catch-up (mở 'inspect' hoặc đóng về 'none'). */
  private syncInspectModal(): void {
    if (this.state.activeInspectModal !== null) {
      this.state.activeModal = 'inspect';
    } else if (this.state.activeModal === 'inspect') {
      this.state.activeModal = 'none';
    }
  }

  private emitRouteWarning(warning: GuidedRunWarning): void {
    const meta = ROUTE_WARNING_META[warning.kind];
    const message =
      warning.kind === 'adjusted_condition'
        ? formatAdjustedConditionMessage(warning.assignments, meta.message)
        : meta.message;
    const now = Date.now();
    this.options?.onWarning?.({
      id: `route_${now}_${++this.routeWarningCounter}`,
      timestamp: now,
      category: 'runtime',
      severity: 'warning',
      code: meta.code,
      message,
      fileId: warning.loc?.fileId,
      line: warning.loc?.line,
    });
  }

  private emitRoutePathIgnoredWarning(): void {
    const now = Date.now();
    this.options?.onWarning?.({
      id: `route_${now}_${++this.routeWarningCounter}`,
      timestamp: now,
      category: 'runtime',
      severity: 'warning',
      code: 'W_ROUTE_PATH_IGNORED',
      message: 'Route seek could not follow the pinned route; used the shortest route instead.',
    });
  }

  private emitRouteNotFoundWarning(
    reason: string,
    line?: number,
    fileId?: string,
    targetMissing = false,
  ): void {
    const now = Date.now();
    const fallbackDetail = targetMissing
      ? 'the target does not exist, started from the entry scene instead.'
      : 'jumped directly instead.';
    this.options?.onWarning?.({
      id: `route_${now}_${++this.routeWarningCounter}`,
      timestamp: now,
      category: 'runtime',
      severity: 'warning',
      code: 'W_ROUTE_NOT_FOUND',
      message: `Route to the target not found (${reason}); ${fallbackDetail}`,
      fileId: line !== undefined ? fileId : undefined,
      line,
    });
  }

  /** Asset id -> URL hiển thị cho inspect; không có resolver/không khớp thì giữ nguyên id. */
  private resolveInspectAssetUrl(assetId: string): string {
    return this.options?.assetGraphicResolver?.(assetId) ?? assetId;
  }

  private applyCatchUpSync(): void {
    const catchUp = this.vm.getStateCatchUp();
    if (this.adapters.renderer?.syncStateCatchUp) {
      void this.adapters.renderer.syncStateCatchUp({
        background: catchUp.background,
        sprites: catchUp.sprites,
      });
    }
    if (this.adapters.audio?.syncStateCatchUp) {
      this.adapters.audio.syncStateCatchUp(catchUp.audio);
    }

    if (catchUp.currentDialogue) {
      this.state.dialogue = {
        isVisible: true,
        rawText: catchUp.currentDialogue.text,
        speakerName: this.resolveSpeakerName(catchUp.currentDialogue),
        speakerColorHex: this.resolveSpeakerColor(catchUp.currentDialogue.character),
        isComplete: true,
        canAdvance: true,
        isSeen: true,
      };
    } else {
      this.state.dialogue.isVisible = false;
    }

    if (catchUp.activeInspect) {
      this.state.activeInspectModal = {
        assetUrl: this.resolveInspectAssetUrl(catchUp.activeInspect.assetId),
        title:
          catchUp.activeInspect.title !== undefined
            ? decodeLiteralBraces(catchUp.activeInspect.title)
            : undefined,
      };
    } else {
      this.state.activeInspectModal = null;
    }
  }

  /** Kernel đang đứng chờ ở một câu thoại hiển thị (không choice/input/wait/advance). */
  private isIdleOnDialogue(): boolean {
    return (
      this.state.mode === 'GAMEPLAY' &&
      this.state.dialogue.isVisible &&
      !this.state.activeChoices &&
      !this.state.activeInput &&
      this.waitTimer === null &&
      !this.isAdvancing
    );
  }

  /**
   * Câu thoại đã hiện xong và kernel đang chờ người chơi bấm: không gõ chữ dở, không có
   * choice/input mở, không có `wait` đang chạy, không đang advance.
   */
  private isIdleOnCompletedLine(): boolean {
    return this.isIdleOnDialogue() && this.state.dialogue.isComplete;
  }

  /** Hẹn skipTimer 0ms để tự chuyển câu kế tiếp, dọn timer cũ nếu đang tồn tại. */
  private scheduleSkipAdvance(): void {
    if (this.skipTimer) {
      clearTimeout(this.skipTimer);
    }
    this.skipTimer = setTimeout(() => {
      this.skipTimer = null;
      this.advanceFromTimer('skip');
    }, 0);
  }

  public toggleAuto(): void {
    if (this.hasRuntimeError()) {
      return;
    }
    this.heldSkipActive = false;
    if (this.state.playbackMode === 'AUTO') {
      this.state.playbackMode = 'NORMAL';
      this.isAutoPaused = false;
      this.clearTimers();
    } else {
      // Huỷ bước Skip đang chờ (0ms hoặc bị giữ khi mở modal) để Auto tự đếm đúng autoDelayMs.
      if (this.heldTimedAdvance === 'skip') {
        this.heldTimedAdvance = null;
      }
      if (this.skipTimer) {
        clearTimeout(this.skipTimer);
        this.skipTimer = null;
      }
      this.state.playbackMode = 'AUTO';
      if (this.state.isAwaitingPauseAdvance || this.isIdleOnCompletedLine()) {
        this.scheduleAutoAdvance();
      }
    }
    this.emit();
  }

  private enterSkipMode(): void {
    this.isAutoPaused = false;
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    if (this.heldTimedAdvance === 'auto') {
      this.heldTimedAdvance = null;
    }
    this.state.playbackMode = 'SKIP';
    if (this.state.isAwaitingPauseAdvance) {
      this.scheduleSkipAdvance();
    } else if (this.isIdleOnDialogue() && this.state.dialogue.isSeen) {
      // Câu đã đọc: đánh dấu xong ngay để UI không gõ lại nếu tắt Skip giữa chừng.
      this.state.dialogue = { ...this.state.dialogue, isComplete: true };
      this.scheduleSkipAdvance();
    }
  }

  private exitSkipMode(): void {
    this.isAutoPaused = false;
    this.state.playbackMode = 'NORMAL';
    if (this.heldTimedAdvance === 'skip') {
      this.heldTimedAdvance = null;
    }
    if (this.skipTimer) {
      clearTimeout(this.skipTimer);
      this.skipTimer = null;
    }
  }

  public toggleSkip(): void {
    if (this.hasRuntimeError()) {
      return;
    }
    this.heldSkipActive = false;
    if (this.state.playbackMode === 'SKIP') {
      this.exitSkipMode();
    } else {
      this.enterSkipMode();
    }
    this.emit();
  }

  /** Bật SKIP tạm thời khi người chơi giữ phím (AC-12); bỏ qua nếu đã ở SKIP hoặc có lỗi runtime. */
  public startHeldSkip(): void {
    if (this.hasRuntimeError() || this.state.playbackMode === 'SKIP') {
      return;
    }
    this.heldSkipActive = true;
    this.enterSkipMode();
    this.emit();
  }

  /** Tắt SKIP do giữ phím (AC-12); chỉ về NORMAL khi đang giữ và đang SKIP. */
  public endHeldSkip(): void {
    if (this.hasRuntimeError()) {
      return;
    }
    const wasHeld = this.heldSkipActive;
    this.heldSkipActive = false;
    if (!wasHeld || this.state.playbackMode !== 'SKIP') {
      return;
    }
    this.exitSkipMode();
    this.emit();
  }

  public toggleHideControls(): void {
    const hideSystemUI = !this.state.isControlsHidden;
    this.state.isControlsHidden = hideSystemUI;
    this.persistSettings({ hideSystemUI });
    this.emit();
  }

  public toggleCleanArt(): void {
    this.state.isCleanArtMode = !this.state.isCleanArtMode;
    this.emit();
  }

  public toggleMute(): void {
    const isMuted = !this.state.audio.isMuted;
    this.state.audio = { ...this.state.audio, isMuted };
    this.adapters.audio?.setMute?.(isMuted);
    this.persistSettings({ isMuted });
    this.emit();
  }

  public openModal(modal: 'save' | 'load' | 'backlog' | 'settings'): void {
    if (this.hasRuntimeError() && modal !== 'load') {
      return;
    }
    this.state.activeModal = modal;
    this.emit();
  }

  public closeModal(): void {
    if (this.hasRuntimeError()) {
      if (this.state.activeModal === 'runtime_error') {
        return;
      }
      this.state.activeModal = 'runtime_error';
      this.emit();
      return;
    }
    this.state.activeModal = 'none';
    this.emit();
    this.resumeHeldTimedAdvance();
  }

  public closeInspect(): void {
    this.state.activeInspectModal = null;
    if (this.state.activeModal === 'inspect') {
      this.state.activeModal = 'none';
    }
    this.emit();
  }

  public setAudioVolume(channel: string, volume: number): void {
    if (channel === 'master') {
      this.state.audio = { ...this.state.audio, masterVolume: volume };
      this.adapters.audio?.setVolume?.('master', volume);
      this.persistSettings({ masterVolume: volume });
      this.emit();
      return;
    }

    const canonical = channel === 'sfx' ? 'sound' : channel === 'bgm' ? 'music' : channel;
    this.state.audio = {
      ...this.state.audio,
      channelVolumes: { ...this.state.audio.channelVolumes, [canonical]: volume },
    };
    this.adapters.audio?.setVolume?.(canonical, volume);
    if (canonical === 'music') this.persistSettings({ musicVolume: volume });
    else if (canonical === 'sound') this.persistSettings({ sfxVolume: volume });
    else if (canonical === 'voice') this.persistSettings({ voiceVolume: volume });
    this.emit();
  }

  public setTextSpeed(charsPerSec: number): void {
    this.state.settings = { ...this.state.settings, textSpeed: charsPerSec };
    this.persistSettings({ textSpeed: charsPerSec });
    this.emit();
  }

  public setAutoDelay(delayMs: number): void {
    this.state.settings = { ...this.state.settings, autoDelayMs: delayMs };
    this.persistSettings({ autoDelayMs: delayMs });
    this.emit();
  }

  public setFontSize(size: DialogueFontSize): void {
    this.state.settings = { ...this.state.settings, fontSize: size };
    this.persistSettings({ fontSize: size });
    this.emit();
  }

  public setBoxOpacity(opacity: number): void {
    this.state.settings = { ...this.state.settings, boxOpacity: opacity };
    this.persistSettings({ boxOpacity: opacity });
    this.emit();
  }

  /** Xoá overrides của người chơi và về giá trị của dự án (AC-08). Không persist. */
  public restoreDefaultSettings(): void {
    this.playerOverrides = {};
    this.adapters.storage?.clearSettings?.();
    this.applyEffectiveSettings();
    this.emit();
  }

  public showToast(message: string, tone: ToastTone = 'info'): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.state.activeToast = { message, id: Date.now(), tone };
    this.emit();

    this.toastTimer = setTimeout(() => {
      this.state.activeToast = null;
      this.toastTimer = null;
      this.emit();
    }, TOAST_DURATION_MS);
  }

  public replayVoice(assetId: string): void {
    this.adapters.audio?.playVoice?.(assetId);
  }

  private async buildSaveSlotData(slotIndex: number): Promise<SaveSlotData> {
    const thumbnailDataUrl = (await this.adapters.renderer?.captureThumbnail?.()) ?? '';
    const serializedState = this.vm.serialize({
      projectId: this.options?.projectId,
    });
    const vmState = this.vm.getState();
    const currentDialogue = vmState.currentDialogue;
    const previewRawText = this.vm.getStateCatchUp().currentDialogue?.text;

    return {
      slotIndex,
      timestamp: Date.now(),
      thumbnailDataUrl,
      currentScene: vmState.currentScene,
      previewText: previewRawText ? stripControlTags(previewRawText) : '',
      speakerName: this.resolveSpeakerName(currentDialogue),
      dialogueCounter: vmState.instructionPointer,
      serializedState,
      scriptHash: this.vm.getScriptHash(),
      backlog: cloneBacklog(this.state.backlog.slice(-MAX_SAVE_BACKLOG_ENTRIES)),
    };
  }

  public async saveSlot(slotIndex: number): Promise<void> {
    if (this.hasRuntimeError()) {
      return;
    }
    if (slotIndex < 1 || slotIndex > 6) {
      throw new Error(`Invalid slot index: ${slotIndex}. Regular slots are 1-6.`);
    }

    const slotData = await this.buildSaveSlotData(slotIndex);

    if (!(await this.persistSlot(slotData))) return;
    const nextSlots = [...this.state.saveSlots];
    nextSlots[slotIndex - 1] = slotData;
    this.state.saveSlots = nextSlots;
    this.refreshHasSaveData();
    this.emit();
  }

  /**
   * Ghi slot xuống storage. Trả false (kèm toast) khi đầy quota để bên gọi
   * không cập nhật state cho một bản save không tồn tại; lỗi khác ném tiếp.
   */
  private async persistSlot(slotData: SaveSlotData): Promise<boolean> {
    try {
      await this.adapters.storage?.saveSlot?.(slotData);
      return true;
    } catch (err) {
      if (err instanceof StorageQuotaError) {
        this.showToast('Save failed: storage is full', 'error');
        return false;
      }
      throw err;
    }
  }

  public async loadSlot(slotIndex: number): Promise<void> {
    let slot: SaveSlotData | null = null;
    if (slotIndex >= 1 && slotIndex <= 6) {
      slot = this.state.saveSlots[slotIndex - 1] ?? null;
    }
    if (!slot && this.adapters.storage?.loadSlot) {
      slot = await this.adapters.storage.loadSlot(slotIndex);
    }

    if (!slot) {
      throw new Error(`Save slot ${slotIndex} is empty`);
    }

    await this.loadSlotData(slot);
  }

  public async quickSave(): Promise<void> {
    if (this.hasRuntimeError()) {
      return;
    }
    const slotData = await this.buildSaveSlotData(0);

    if (!(await this.persistSlot(slotData))) return;
    this.state.quickSaveSlot = slotData;
    this.refreshHasSaveData();
    this.showToast('Quick saved', 'success');
  }

  public async quickLoad(): Promise<void> {
    if (this.hasRuntimeError()) {
      return;
    }
    const slot =
      this.state.quickSaveSlot ?? (await this.adapters.storage?.getQuickSave?.()) ?? null;

    if (!slot) {
      this.showToast('No quick save found', 'info');
      return;
    }

    if (this.state.mode === 'GAMEPLAY' && this.state.backlog.length > 0) {
      this.state.pendingConfirm = 'quick_load_overwrite';
      this.emit();
      return;
    }

    await this.performQuickLoad(slot);
  }

  private async performQuickLoad(slot: SaveSlotData): Promise<void> {
    await this.loadSlotData(slot);
  }

  public async confirmPending(): Promise<void> {
    if (this.state.pendingConfirm === 'quick_load_overwrite') {
      this.state.pendingConfirm = null;
      const slot =
        this.state.quickSaveSlot ?? (await this.adapters.storage?.getQuickSave?.()) ?? null;
      if (slot) {
        await this.performQuickLoad(slot);
      } else {
        this.emit();
      }
    }
  }

  public cancelPending(): void {
    this.state.pendingConfirm = null;
    this.emit();
    this.resumeHeldTimedAdvance();
  }

  public async continueGame(): Promise<void> {
    let mostRecent: SaveSlotData | null = null;
    if (this.adapters.storage?.getMostRecentSave) {
      mostRecent = this.adapters.storage.getMostRecentSave();
    } else {
      let best: SaveSlotData | null = this.state.quickSaveSlot;
      for (const slot of this.state.saveSlots) {
        if (slot && (best === null || slot.timestamp > best.timestamp)) {
          best = slot;
        }
      }
      mostRecent = best;
    }

    if (!mostRecent) return;

    await this.loadSlotData(mostRecent);
  }

  public async deleteSlot(slotIndex: number): Promise<void> {
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 6) {
      throw new RangeError(`Invalid slot index: ${slotIndex}. Expected 0 (quicksave) or 1-6.`);
    }

    await this.adapters.storage?.deleteSlot?.(slotIndex);

    if (slotIndex === 0) {
      this.state.quickSaveSlot = null;
    } else {
      const nextSlots = [...this.state.saveSlots];
      nextSlots[slotIndex - 1] = null;
      this.state.saveSlots = nextSlots;
    }

    this.refreshHasSaveData();
    this.emit();
  }

  private restoreSyncAndInteractiveState(): boolean {
    try {
      this.applyCatchUpSync();
      this.syncInteractiveStateFromVm();
      return true;
    } catch (error) {
      this.enterRuntimeError(error);
      return false;
    }
  }

  private async loadSlotData(slot: SaveSlotData): Promise<void> {
    this.pendingTitleOverrides.clear();
    const previousStateJson = this.vm.serialize();
    this.pendingRestoreSnapshot = previousStateJson;
    this.pendingDesyncSlot = slot;

    let restoreResult: ReturnType<VisualNovelVM['restore']>;
    try {
      restoreResult = this.vm.restore(slot.serializedState);
    } catch {
      // Xoá snapshot tạm để không sót lại sang lần hot reload sau nếu slot hỏng.
      this.pendingRestoreSnapshot = null;
      this.pendingDesyncSlot = null;
      this.showToast('Could not load save: the save data is damaged.', 'error');
      return;
    }

    // Chỉ tắt nhạc Title sau khi restore thành công để save hỏng không làm mất nhạc Title.
    if (this.state.mode === 'TITLE') {
      await this.adapters.audio?.stopMusic?.();
    }

    if (restoreResult.desyncWarning) {
      this.isAutoPaused = false;
      this.state.activeInput = null;
      this.state.activeChoices = null;
      this.state.activeModal = 'desync';
      this.state.desyncData = {
        slotIndex: slot.slotIndex,
        currentHash: restoreResult.currentHash ?? this.vm.getScriptHash(),
        saveHash: restoreResult.savedHash ?? slot.scriptHash ?? '',
        sceneName: slot.currentScene,
      };
      this.emit();
      return;
    }

    this.clearTimers();
    this.isAutoPaused = false;
    if (!this.restoreSyncAndInteractiveState()) {
      return;
    }
    this.clearRuntimeError();
    this.state.backlog = cloneBacklog(slot.backlog);

    const activeInstr = this.vm.getActiveInstruction();
    if (activeInstr && activeInstr.type === 'PAUSE') {
      this.state.isAwaitingPauseAdvance = true;
      this.state.dialogue.isComplete = true;
      this.state.dialogue.canAdvance = true;
      if (this.state.playbackMode === 'AUTO') {
        this.scheduleAutoAdvance();
      }
    } else {
      this.state.isAwaitingPauseAdvance = false;
    }

    this.state.mode = 'GAMEPLAY';
    this.state.activeModal = 'none';
    this.state.pendingConfirm = null;
    this.pendingRestoreSnapshot = null;
    this.pendingDesyncSlot = null;
    this.emit();
  }

  public resolveDesync(choice: 'continue' | 'restart' | 'cancel'): void {
    this.pendingTitleOverrides.clear();
    if (choice === 'cancel') {
      if (this.pendingRestoreSnapshot) {
        this.vm.restore(this.pendingRestoreSnapshot);
      }
      this.clearTimers();
      this.isAutoPaused = false;
      if (this.hasRuntimeError()) {
        // Giữ nguyên trạng thái lỗi từ trước khi mở hộp desync, không đặt hẹn giờ.
        this.state.activeModal = 'runtime_error';
        this.state.activeChoices = null;
        this.state.activeInput = null;
        this.state.isAwaitingPauseAdvance = false;
        this.state.desyncData = undefined;
        this.pendingRestoreSnapshot = null;
        this.pendingDesyncSlot = null;
        this.emit();
        return;
      }
      if (!this.restoreSyncAndInteractiveState()) {
        return;
      }
      const activeInstr = this.vm.getActiveInstruction();
      if (activeInstr && activeInstr.type === 'PAUSE') {
        this.state.isAwaitingPauseAdvance = true;
        this.state.dialogue.isComplete = true;
        this.state.dialogue.canAdvance = true;
        if (this.state.playbackMode === 'AUTO') {
          this.scheduleAutoAdvance();
        }
      } else {
        this.state.isAwaitingPauseAdvance = false;
      }
      this.state.activeModal = 'none';
      this.state.desyncData = undefined;
      this.pendingRestoreSnapshot = null;
      this.pendingDesyncSlot = null;
      this.emit();
      if (this.state.mode === 'TITLE') {
        // VM ở Title có thể còn nhớ âm thanh của lượt chơi trước (returnToTitle không tạo lại VM),
        // nên syncStateCatchUp vừa phát lại chúng: dừng hết rồi mới phát lại nhạc Title.
        this.adapters.audio?.stopAll?.();
        if (this.state.titleConfig.bgmTrack) {
          void this.adapters.audio?.playMusic?.(this.state.titleConfig.bgmTrack, { loop: true });
        }
      }
    } else if (choice === 'continue') {
      this.clearTimers();
      this.isAutoPaused = false;
      if (!this.restoreSyncAndInteractiveState()) {
        return;
      }
      this.clearRuntimeError();
      this.state.backlog = cloneBacklog(this.pendingDesyncSlot?.backlog);
      const activeInstr = this.vm.getActiveInstruction();
      if (activeInstr && activeInstr.type === 'PAUSE') {
        this.state.isAwaitingPauseAdvance = true;
        this.state.dialogue.isComplete = true;
        this.state.dialogue.canAdvance = true;
        if (this.state.playbackMode === 'AUTO') {
          this.scheduleAutoAdvance();
        }
      } else {
        this.state.isAwaitingPauseAdvance = false;
      }
      this.state.mode = 'GAMEPLAY';
      this.state.activeModal = 'none';
      this.state.desyncData = undefined;
      this.pendingRestoreSnapshot = null;
      this.pendingDesyncSlot = null;
      this.emit();
    } else if (choice === 'restart') {
      try {
        if (this.pendingDesyncSlot) {
          this.vm.jumpToScene(this.pendingDesyncSlot.currentScene, {
            seedCatchUp: true,
          });
        }
        this.clearTimers();
        this.isAutoPaused = false;
        this.applyCatchUpSync();
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }
      this.clearRuntimeError();
      this.state.backlog = [];
      this.state.activeInput = null;
      this.state.activeChoices = null;
      this.state.isAwaitingPauseAdvance = false;
      this.state.mode = 'GAMEPLAY';
      this.state.activeModal = 'none';
      this.state.desyncData = undefined;
      this.pendingRestoreSnapshot = null;
      this.pendingDesyncSlot = null;
      this.emit();
    }
  }

  public getVariables(): Record<string, unknown> {
    const vars: Record<string, unknown> = { ...this.vm.getState().variables };
    for (const [name, entry] of this.pendingTitleOverrides) {
      vars[name] = entry.value;
    }
    return vars;
  }

  public getLocalVariables(): Record<string, unknown> {
    return { ...this.vm.getState().localVariables };
  }

  public setVariable(name: string, value: unknown, scope?: 'global' | 'local'): void {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      if (this.state.mode === 'TITLE') {
        this.pendingTitleOverrides.delete(name);
        this.pendingTitleOverrides.set(name, { value, scope });
        this.emit();
        return;
      }
      this.vm.setVariable(name, value, scope);
      this.emit();
    }
  }

  public async loadProgram(program: Instruction[], options?: LoadProgramOptions): Promise<void> {
    this.executionGeneration++;
    // Gán trước mọi chỗ có thể lỗi; lần nạp thiếu fileNames sẽ xoá tên cũ.
    this.fileNames = options?.fileNames ?? {};
    this.clearRuntimeError();
    this.program = program;
    this.clearTimers();
    this.isAutoPaused = false;
    this.state.isAwaitingPauseAdvance = false;
    this.state.activeInput = null;

    if (options?.restart && (this.state.mode === 'GAMEPLAY' || this.state.mode === 'TITLE')) {
      this.pendingTitleOverrides.clear();
      this.resetStateForRestart();
      if (options.startAtTitle) {
        this.vm = new VisualNovelVM(program);
        this.returnToTitle();
        return;
      }
      this.prepareNewGame();
      // Phát state đã dọn (đóng modal, ẩn dialogue) trước khi chạy kịch bản
      this.emit();
      await this.beginGameplay({ applyCatchUp: true });
      return;
    }

    if (
      this.state.mode === 'GAMEPLAY' &&
      options?.line === undefined &&
      !options?.scene &&
      !options?.restart &&
      !options?.startAtTitle
    ) {
      // Nếu hộp desync đang mở khi hot reload, coi như Cancel trước để khôi phục lượt chơi trước lúc tải save.
      if (this.state.activeModal === 'desync') {
        if (this.pendingRestoreSnapshot) {
          try {
            this.vm.restore(this.pendingRestoreSnapshot);
          } catch (error) {
            this.enterRuntimeError(error);
            return;
          }
        }
        this.state.desyncData = undefined;
        this.pendingRestoreSnapshot = null;
        this.pendingDesyncSlot = null;
        this.state.activeModal = 'none';
      }

      const oldVm = this.vm;
      const newVm = new VisualNovelVM(program);
      const currentScene = oldVm.getState().currentScene;
      const hasTargetScene =
        Boolean(currentScene) &&
        program.some(instr => instr.type === 'SCENE' && instr.name === currentScene);

      if (!hasTargetScene) {
        console.warn(
          `[VN Engine] Hot reload: scene "${currentScene}" no longer exists, restarting from the beginning.`,
        );
        this.resetStateForRestart();
        this.prepareNewGame();
        this.emit();
        await this.beginGameplay({ applyCatchUp: true });
        return;
      }

      try {
        // Truyền scriptHash mới để restore() neo theo sceneOffset mà không ghi cảnh báo desync.
        const snapshot = oldVm.serialize({
          projectId: this.options?.projectId,
          scriptHash: newVm.getScriptHash(),
        });
        newVm.restore(snapshot);
        // Gán this.vm trước các bước có thể ném sau restore để enterRuntimeError báo theo kịch bản mới.
        this.vm = newVm;
        this.vm.mergeMissingPreambleVariables();
        this.vm.refreshCurrentDialogueFromProgram();
        this.applyCatchUpSync();
        this.syncInteractiveStateFromVm();
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }

      this.syncInspectModal();

      const activeInstr = this.vm.getActiveInstruction();
      if (activeInstr?.type === 'PAUSE') {
        this.state.isAwaitingPauseAdvance = true;
        this.state.dialogue.isComplete = true;
        this.state.dialogue.canAdvance = true;
      } else {
        this.state.isAwaitingPauseAdvance = false;
      }

      if (
        this.state.playbackMode === 'AUTO' &&
        !this.state.activeChoices &&
        !this.state.activeInput &&
        (this.state.isAwaitingPauseAdvance || this.isIdleOnCompletedLine())
      ) {
        this.scheduleAutoAdvance();
      }

      this.emit();
      return;
    }

    if (options?.startAtTitle) {
      const isCurrentlyGameplay = this.state.mode === 'GAMEPLAY';
      const shouldPreserve = options.preserveState ?? isCurrentlyGameplay;
      const preservedVars = shouldPreserve ? this.getVariables() : {};

      this.vm = new VisualNovelVM(program, {
        variables: preservedVars as Record<string, string | number | boolean>,
      });
      this.returnToTitle();
      return;
    }

    const targetLine = options?.line;
    const targetScene = options?.scene;
    const guidedTarget: GuidedRunTarget | null =
      targetLine !== undefined
        ? { line: targetLine, fileId: options?.fileId }
        : targetScene
          ? { scene: targetScene }
          : null;

    if (guidedTarget !== null) {
      // Dọn trạng thái tương tác và override title của lượt cũ trước khi tua từ đầu theo đường đi.
      this.pendingTitleOverrides.clear();
      this.state.activeChoices = null;
      this.state.pendingConfirm = null;
      this.state.desyncData = undefined;
      this.pendingRestoreSnapshot = null;
      this.pendingDesyncSlot = null;
      this.state.activeModal = 'none';

      this.vm = new VisualNovelVM(program);

      let guidedResult: GuidedRunResult;
      try {
        guidedResult = this.vm.runGuided({
          target: guidedTarget,
          createGuide: idx => createRouteGuide(program, idx),
          startScene: this.entryScene,
          ...(options?.routeWaypoints !== undefined ? { waypoints: options.routeWaypoints } : {}),
        });
      } catch (error) {
        this.enterRuntimeError(error);
        return;
      }

      if (!guidedResult.reached && guidedResult.reason === 'waypoint_unreachable') {
        // Điểm dừng không khả thi ở mức lệnh: bỏ cảnh báo lượt đầu, chạy lại không điểm dừng.
        this.vm = new VisualNovelVM(program);
        try {
          guidedResult = this.vm.runGuided({
            target: guidedTarget,
            createGuide: idx => createRouteGuide(program, idx),
            startScene: this.entryScene,
          });
        } catch (error) {
          this.enterRuntimeError(error);
          return;
        }
        this.emitRoutePathIgnoredWarning();
      }

      if (guidedResult.reached) {
        for (const warning of guidedResult.warnings) {
          this.emitRouteWarning(warning);
        }
        this.state.backlog = [];
      } else {
        // Không tới được đích: tạo lại VM sạch và thử nhảy thẳng theo cách cũ.
        this.vm = new VisualNovelVM(program);
        let targetMissing = false;
        try {
          if (targetLine !== undefined) {
            if (!this.vm.jumpToLine(targetLine, options?.fileId, { seedCatchUp: true })) {
              targetMissing = true;
            }
          } else if (targetScene) {
            this.vm.jumpToScene(targetScene, { seedCatchUp: true });
          }
        } catch (error) {
          if (error instanceof SceneNotFoundError) {
            targetMissing = true;
          } else {
            this.enterRuntimeError(error);
            return;
          }
        }

        if (targetMissing) {
          // Đích không tồn tại: tạo lại VM sạch và bắt đầu từ entryScene (hoặc đầu kịch bản).
          this.vm = new VisualNovelVM(program);
          if (this.entryScene) {
            try {
              this.vm.jumpToScene(this.entryScene);
            } catch {
              /* scene không tồn tại -> chạy từ đầu */
            }
          }
        }

        this.state.backlog = [];
        this.emitRouteNotFoundWarning(
          guidedResult.reason,
          targetLine,
          options?.fileId,
          targetMissing,
        );
      }

      if (
        this.state.mode === 'STANDBY' ||
        (options?.startGameplay && this.state.mode === 'TITLE')
      ) {
        await this.beginGameplay({ applyCatchUp: true });
        return;
      }

      if (this.state.mode === 'GAMEPLAY') {
        try {
          this.applyCatchUpSync();
        } catch (error) {
          this.enterRuntimeError(error);
          return;
        }
        this.syncInspectModal();
        await this.runForward();
        if (this.hasRuntimeError()) {
          return;
        }
        this.emit();
      } else {
        this.emit();
      }
      return;
    }

    const shouldPreserve = options?.preserveState ?? false;
    const preservedVars = shouldPreserve ? this.getVariables() : {};

    this.vm = new VisualNovelVM(program, {
      variables: preservedVars as Record<string, string | number | boolean>,
    });

    if (this.state.mode === 'STANDBY' || (options?.startGameplay && this.state.mode === 'TITLE')) {
      if (this.entryScene) {
        try {
          this.vm.jumpToScene(this.entryScene);
        } catch {
          // Scene không tồn tại -> bỏ qua, chạy từ đầu
        }
      }
      await this.beginGameplay({ applyCatchUp: false });
      return;
    }

    this.emit();
  }
}
