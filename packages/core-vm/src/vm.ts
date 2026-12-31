// ==========================================
// MÁY ẢO VISUAL NOVEL (VISUAL NOVEL VM CORE)
// ==========================================

import type {
  Instruction,
  VMState,
  CallFrame,
  CallStackAnchor,
  StepResult,
  VMSnapshot,
  RollbackResult,
  SaveFileData,
  InteractionType,
  DialogueInstruction,
  BackgroundInstruction,
  ShowInstruction,
  PlayInstruction,
  AssignInstruction,
  InputInstruction,
  ChoiceInstruction,
  SourceLocation,
  RouteGuide,
  RoutePosition,
  RouteCallFrame,
  ExpressionAST,
  RouteWaypoint,
} from '@vn-engine/shared-types';
import { CURRENT_SAVE_VERSION } from '@vn-engine/shared-types';
import { SandboxEvaluator, isForbiddenVariableName, type AllowedFunction } from './evaluator';
import { solveCondition, type ConditionAssignment } from './condition_solver';
import { SnapshotRingBuffer } from './ring_buffer';
import {
  InstructionBudgetExceededError,
  InvalidChoiceError,
  InvalidInputError,
  SceneNotFoundError,
  EmptyCallStackError,
  VMRuntimeError,
  InvalidSaveDataError,
  PrototypePollutionError,
} from './errors';
import { migrateSaveData, validateVMState } from './migration';
import { interpolate } from './interpolation';

export interface VMOptions {
  ringBufferCapacity?: number;
  maxInstructionBudget?: number;
  customFunctions?: Record<string, AllowedFunction>;
  initialVariables?: Record<string, string | number | boolean>;
  emptyCallStackBehavior?: 'throw' | 'halt';
}

export interface RunResult {
  stepResult: StepResult;
  sideEffects: Instruction[];
}

/**
 * Kết quả khôi phục trạng thái Save Game (TAD 4.4 / Bug 3.3)
 */
export interface RestoreResult {
  desyncWarning: boolean;
  savedHash?: string;
  currentHash?: string;
}

/**
 * Đích cần tua tới khi chạy có dẫn đường (`VisualNovelVM.runGuided`).
 */
export type GuidedRunTarget = { line: number; fileId?: string } | { scene: string };

/**
 * Cảnh báo phát sinh tại điểm ép nhánh hoặc dùng giá trị mặc định trong `runGuided`.
 */
export interface GuidedRunWarning {
  kind: 'forced_condition' | 'forced_choice' | 'input_default' | 'adjusted_condition';
  instructionIndex: number;
  loc?: SourceLocation;
  /** Chỉ có với `adjusted_condition`. */
  assignments?: ConditionAssignment[];
}

/**
 * Kết quả trả về của `VisualNovelVM.runGuided`.
 */
export type GuidedRunResult =
  | { reached: true; targetIndex: number; warnings: GuidedRunWarning[] }
  | {
      reached: false;
      reason: 'target_not_found' | 'no_route' | 'halted' | 'step_limit' | 'waypoint_unreachable';
      targetIndex: number | null;
      /** Chỉ có với `waypoint_unreachable`: vị trí điểm dừng lỗi trong mảng. */
      waypointIndex?: number;
      warnings: GuidedRunWarning[];
    };

/**
 * Tính mã băm FNV-1a 32-bit cho mảng chỉ lệnh bytecode program.
 * Đảm bảo tính tất định (deterministic), không phụ thuộc môi trường.
 */
export function computeScriptHash(program: readonly unknown[]): string {
  const str = JSON.stringify(program);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Tạo object mới chỉ chép các key riêng (own enumerable), loại bỏ key bị cấm để tránh prototype pollution.
 */
function omitForbiddenKeys<T>(record: Record<string, T> | undefined): Record<string, T> {
  const result: Record<string, T> = {};
  if (!record) return result;
  for (const [key, value] of Object.entries(record)) {
    if (!isForbiddenVariableName(key)) {
      result[key] = value;
    }
  }
  return result;
}

export class VisualNovelVM {
  private program: Instruction[];
  private state: VMState;
  private evaluator: SandboxEvaluator;
  private ringBuffer: SnapshotRingBuffer;
  private dialogueCounter = 0;
  private sceneIndexMap: Map<string, number> = new Map();
  private dialogueKeyMap: Map<number, string> = new Map();
  private maxInstructionBudget: number;
  private emptyCallStackBehavior: 'throw' | 'halt';
  private preambleExecuted = false;
  private cachedScriptHash: string | null = null;
  private initialVariables: Record<string, string | number | boolean>;
  private pendingInteractiveCapture: { type: 'CHOICE' | 'INPUT'; ip: number } | null = null;

  constructor(program: Instruction[], initialState?: Partial<VMState>, options?: VMOptions) {
    this.program = program;
    this.maxInstructionBudget = options?.maxInstructionBudget ?? 100000;
    this.ringBuffer = new SnapshotRingBuffer(options?.ringBufferCapacity ?? 50);
    this.evaluator = new SandboxEvaluator(options?.customFunctions);
    this.emptyCallStackBehavior = options?.emptyCallStackBehavior ?? 'throw';
    this.initialVariables = omitForbiddenKeys(options?.initialVariables);

    // Khởi tạo trạng thái mặc định (chuẩn hóa activeSprites, không còn characterDisplayOverrides)
    this.state = {
      currentScene: initialState?.currentScene ?? '',
      instructionPointer: initialState?.instructionPointer ?? 0,
      callStack: (initialState?.callStack ?? []).map(frame =>
        frame.savedLocalVariables
          ? { ...frame, savedLocalVariables: omitForbiddenKeys(frame.savedLocalVariables) }
          : { ...frame },
      ),
      variables: {
        ...this.initialVariables,
        ...omitForbiddenKeys(initialState?.variables),
      },
      localVariables: omitForbiddenKeys(initialState?.localVariables),
      customScriptState: { ...(initialState?.customScriptState ?? {}) },
      activeInspect: initialState?.activeInspect ?? null,
      activeBackground: initialState?.activeBackground,
      activeSprites: { ...(initialState?.activeSprites ?? {}) },
      activeAudio: { ...(initialState?.activeAudio ?? {}) },
      currentDialogue: initialState?.currentDialogue,
      activeExecutingPc: initialState?.activeExecutingPc ?? initialState?.instructionPointer ?? 0,
    };

    // Lập bản đồ chỉ mục Scene để nhảy O(1) và sinh khóa định danh câu thoại
    this.buildSceneIndexMap();

    // Nếu chưa có currentScene, lấy scene đầu tiên nếu có
    if (!this.state.currentScene && this.program.length > 0) {
      const firstScene = this.program.find(i => i.type === 'SCENE');
      if (firstScene && firstScene.type === 'SCENE') {
        this.state.currentScene = firstScene.name;
      }
    }
  }

  /**
   * Lập chỉ mục vị trí các lệnh SCENE trong Bytecode và ánh xạ khóa câu thoại (Read Text Tracking)
   */
  private buildSceneIndexMap(): void {
    this.sceneIndexMap.clear();
    this.dialogueKeyMap.clear();
    let currentScene = '';
    let sceneDialogueCount = 0;

    for (let i = 0; i < this.program.length; i++) {
      const instr = this.program[i]!;
      if (instr.type === 'SCENE') {
        currentScene = instr.name;
        sceneDialogueCount = 0;
        this.sceneIndexMap.set(instr.name, i);
      } else if (instr.type === 'LABEL') {
        this.sceneIndexMap.set(instr.name, i);
      } else if (instr.type === 'DIALOGUE') {
        const speakerKey = instr.speaker ?? instr.character ?? '';
        const key = `${currentScene || 'global'}#${sceneDialogueCount}:${speakerKey}:${instr.text}`;
        this.dialogueKeyMap.set(i, key);
        sceneDialogueCount++;
      }
    }
  }

  private getEvalContext(): Record<string, string | number | boolean> {
    return {
      ...this.state.variables,
      ...this.state.localVariables,
    };
  }

  /**
   * Tra cứu vị trí của scene đích (hỗ trợ cả tên đầy đủ và tên cục bộ), trả về null nếu không thấy.
   */
  private tryResolveSceneIndex(targetScene: string): number | null {
    // 1. Tìm chính xác tên
    if (this.sceneIndexMap.has(targetScene)) {
      return this.sceneIndexMap.get(targetScene)!;
    }

    // 2. Nếu là local scene bắt đầu bằng dấu chấm (.sub)
    if (targetScene.startsWith('.')) {
      const parentName = this.state.currentScene.split('.')[0]!;
      const resolved = `${parentName}${targetScene}`;
      if (this.sceneIndexMap.has(resolved)) {
        return this.sceneIndexMap.get(resolved)!;
      }
    }

    return null;
  }

  /**
   * Tra cứu vị trí của scene đích (hỗ trợ cả tên đầy đủ và tên cục bộ)
   */
  private resolveSceneIndex(targetScene: string): number {
    const resolved = this.tryResolveSceneIndex(targetScene);
    if (resolved !== null) {
      return resolved;
    }

    throw new SceneNotFoundError(targetScene);
  }

  /**
   * Kiểm tra tên biến có nằm trong danh sách bị cấm (prototype pollution) hay không.
   */
  private assertValidVariableName(name: string): void {
    if (isForbiddenVariableName(name)) {
      throw new PrototypePollutionError(name);
    }
  }

  /**
   * Ghi giá trị biến vào global hoặc local variables sau khi xác thực tên biến.
   */
  private writeVariable(
    name: string,
    value: string | number | boolean,
    scope: 'global' | 'local',
  ): void {
    this.assertValidVariableName(name);
    if (scope === 'local') {
      this.state.localVariables[name] = value;
    } else {
      this.state.variables[name] = value;
    }
  }

  /**
   * Thực thi các lệnh ASSIGN toàn cục ở phần đầu chương trình (Preamble)
   */
  public executePreamble(): void {
    if (this.preambleExecuted) return;

    let i = 0;
    while (i < this.program.length) {
      const instr = this.program[i]!;
      if (instr.type === 'SCENE') {
        break;
      }
      if (instr.type === 'ASSIGN' && instr.scope === 'global') {
        const assign = instr as AssignInstruction;
        try {
          this.assertValidVariableName(assign.variable);
          const evalVal = this.evaluator.evaluate(assign.value, this.getEvalContext());
          if (evalVal !== null) {
            this.writeVariable(assign.variable, evalVal, 'global');
          }
        } catch (error) {
          // Trỏ con trỏ lệnh vào lệnh preamble lỗi để bên gọi báo đúng dòng; lần gọi sau chạy lại từ đầu.
          this.state.instructionPointer = i;
          throw error;
        }
      }
      i++;
    }
    // Chỉ coi là đã chạy khi cả preamble chạy xong không ném.
    this.preambleExecuted = true;
  }

  /**
   * Bổ sung các biến toàn cục trong preamble chưa có trong state hiện tại (phục vụ hot reload).
   * Không ghi đè biến đã tồn tại; giữ nguyên cờ preambleExecuted và chỉ đổi con trỏ lệnh khi gặp lỗi để báo đúng dòng.
   */
  public mergeMissingPreambleVariables(): void {
    for (let i = 0; i < this.program.length; i++) {
      const instr = this.program[i]!;
      if (instr.type === 'SCENE') {
        break;
      }
      if (instr.type === 'ASSIGN' && instr.scope === 'global') {
        if (Object.prototype.hasOwnProperty.call(this.state.variables, instr.variable)) {
          continue;
        }
        try {
          this.assertValidVariableName(instr.variable);
          const evalVal = this.evaluator.evaluate(instr.value, this.getEvalContext());
          if (evalVal !== null) {
            this.writeVariable(instr.variable, evalVal, 'global');
          }
        } catch (error) {
          // Trỏ con trỏ lệnh vào lệnh preamble lỗi để bên gọi báo đúng dòng.
          this.state.instructionPointer = i;
          throw error;
        }
      }
    }
  }

  /**
   * Quét và nạp trạng thái hiển thị tích lũy tới điểm nhảy (cho Run from Line / Scene khi VM mới)
   */
  private seedCatchUpStateUpTo(targetIndex: number): void {
    for (let i = 0; i < targetIndex; i++) {
      const instr = this.program[i]!;
      if (instr.type === 'BACKGROUND') {
        this.state.activeBackground = instr;
      } else if (instr.type === 'SHOW') {
        if (!this.state.activeSprites) this.state.activeSprites = {};
        const spriteKey = instr.targetId;
        this.state.activeSprites[spriteKey] = instr;
      } else if (instr.type === 'HIDE') {
        if (this.state.activeSprites) {
          const spriteKey = instr.targetId;
          delete this.state.activeSprites[spriteKey];
        }
      } else if (instr.type === 'PLAY') {
        const isPersistent =
          instr.loop === true || instr.channel === 'music' || instr.channel === 'ambience';
        if (isPersistent) {
          if (!this.state.activeAudio) this.state.activeAudio = {};
          this.state.activeAudio[instr.channel] = instr;
        } else if (this.state.activeAudio && this.state.activeAudio[instr.channel]) {
          delete this.state.activeAudio[instr.channel];
        }
      } else if (instr.type === 'STOP') {
        if (this.state.activeAudio) {
          delete this.state.activeAudio[instr.channel];
        }
      } else if (instr.type === 'DIALOGUE') {
        this.state.currentDialogue = instr;
      } else if (instr.type === 'HIDE_DIALOGUE') {
        this.state.currentDialogue = undefined;
      } else if (instr.type === 'INSPECT_BEGIN') {
        this.state.activeInspect = { assetId: instr.assetId, title: instr.title };
      } else if (instr.type === 'INSPECT_END') {
        this.state.activeInspect = null;
      }
    }
  }

  /**
   * Nhảy con trỏ lệnh nội bộ (không kích hoạt lại Preamble hay ghi đè state catch-up)
   */
  private jumpTo(targetIndex: number, sceneName?: string): void {
    this.state.instructionPointer = targetIndex;
    this.state.activeExecutingPc = targetIndex;
    this.pendingInteractiveCapture = null;
    if (sceneName) {
      this.state.currentScene = sceneName;
    } else if (targetIndex < this.program.length) {
      const instr = this.program[targetIndex]!;
      if (instr.type === 'SCENE') {
        this.state.currentScene = instr.name;
      }
    }
  }

  /**
   * Lưu snapshot tại điểm dừng tương tác (CHOICE hoặc INPUT) để khi người chơi bấm Rollback
   * sẽ đóng overlay/menu và quay về câu thoại trước đó thay vì bị lùi 2 bước.
   * Chỉ bỏ qua nếu vẫn đang dừng tại cùng lần tạm dừng (khớp pendingInteractiveCapture),
   * đảm bảo quay lại cùng instructionPointer sau khi đã choose/submitInput/jump vẫn chụp snapshot mới.
   */
  private captureInteractiveSnapshot(
    interactionType: Extract<InteractionType, 'CHOICE' | 'INPUT'>,
  ): void {
    const ip = this.state.instructionPointer;
    if (
      this.pendingInteractiveCapture &&
      this.pendingInteractiveCapture.type === interactionType &&
      this.pendingInteractiveCapture.ip === ip
    ) {
      return;
    }

    const snapshot: VMSnapshot = {
      timestamp: Date.now(),
      dialogueIndex: this.dialogueCounter,
      state: JSON.parse(JSON.stringify(this.state)),
      interactionType,
    };
    this.ringBuffer.push(snapshot);
    this.pendingInteractiveCapture = { type: interactionType, ip };
  }

  /**
   * Đồng bộ cờ chống trùng snapshot tương tác theo loại snapshot vừa khôi phục khi rollback/rollforward.
   */
  private syncPendingInteractiveCapture(interactionType?: InteractionType): void {
    this.pendingInteractiveCapture =
      interactionType === 'CHOICE' || interactionType === 'INPUT'
        ? { type: interactionType, ip: this.state.instructionPointer }
        : null;
  }

  /**
   * Tạm dừng máy ảo tại lệnh INPUT, chụp snapshot và trả bản sao lệnh có prompt đã nội suy.
   */
  private suspendAtInput(instr: InputInstruction): {
    type: 'SUSPEND_INPUT';
    instruction: InputInstruction;
  } {
    this.state.activeExecutingPc = this.state.instructionPointer;
    this.captureInteractiveSnapshot('INPUT');
    const evalContext = this.getEvalContext();
    return {
      type: 'SUSPEND_INPUT',
      instruction: {
        ...instr,
        prompt: interpolate(instr.prompt, evalContext, this.evaluator),
      },
    };
  }

  /**
   * Lưu snapshot tại điểm dừng PAUSE để phục vụ tua lùi (Rollback)
   */
  private capturePauseSnapshot(): void {
    const snapshot: VMSnapshot = {
      timestamp: Date.now(),
      dialogueIndex: this.dialogueCounter,
      state: JSON.parse(JSON.stringify(this.state)),
      interactionType: 'PAUSE',
    };
    this.ringBuffer.push(snapshot);
  }

  /**
   * Khởi động máy ảo tại một vị trí xác định (dùng cho Player hoặc Editor "Run this scene / line")
   */
  public startAt(target: { scene?: string; line?: number; fileId?: string }): boolean {
    this.executePreamble();
    if (target.scene) {
      this.jumpToScene(target.scene, { seedCatchUp: true });
      return true;
    }
    if (target.line !== undefined) {
      return this.jumpToLine(target.line, target.fileId, { seedCatchUp: true });
    }
    return false;
  }

  /**
   * Nhảy con trỏ lệnh tới scene mục tiêu (Public API)
   */
  public jumpToScene(targetScene: string, options?: { seedCatchUp?: boolean }): void {
    this.executePreamble();
    const targetIndex = this.resolveSceneIndex(targetScene);
    if (options?.seedCatchUp) {
      this.seedCatchUpStateUpTo(targetIndex);
    }
    this.jumpTo(targetIndex);
    const sceneInstr = this.program[targetIndex]!;
    if (sceneInstr && sceneInstr.type === 'SCENE') {
      this.state.currentScene = sceneInstr.name;
    }
  }

  /**
   * Tìm chỉ số lệnh có `loc.line >= line` gần nhất (lọc theo `fileId` nếu có, kèm nhánh dự phòng khi chương trình không có `loc`).
   * Trả về -1 nếu không tìm thấy.
   */
  private findLineTargetIndex(line: number, fileId?: string): number {
    let targetIndex = -1;
    let minDiff = Infinity;

    for (let i = 0; i < this.program.length; i++) {
      const instr = this.program[i]!;
      if (!instr.loc) continue;
      if (fileId && instr.loc.fileId && instr.loc.fileId !== fileId) continue;

      if (instr.loc.line >= line) {
        const diff = instr.loc.line - line;
        if (diff < minDiff) {
          minDiff = diff;
          targetIndex = i;
          if (diff === 0) break;
        }
      }
    }

    if (targetIndex === -1 && this.program.length > 0 && !this.program.some(i => i.loc)) {
      targetIndex = Math.min(Math.max(line, 0), this.program.length - 1);
    }

    return targetIndex;
  }

  /**
   * Nhảy con trỏ lệnh tới câu lệnh gần nhất tương ứng với dòng kịch bản trong file
   */
  public jumpToLine(line: number, fileId?: string, options?: { seedCatchUp?: boolean }): boolean {
    const targetIndex = this.findLineTargetIndex(line, fileId);

    if (targetIndex !== -1) {
      this.executePreamble();
      if (options?.seedCatchUp) {
        this.seedCatchUpStateUpTo(targetIndex);
      }
      this.jumpTo(targetIndex);
      // Cập nhật currentScene tương ứng
      for (let i = targetIndex; i >= 0; i--) {
        const instr = this.program[i]!;
        if (instr.type === 'SCENE') {
          this.state.currentScene = instr.name;
          break;
        }
      }
      return true;
    }
    return false;
  }

  /**
   * Thực thi duy nhất 1 instruction tại instructionPointer
   */
  public step(): StepResult {
    if (!this.preambleExecuted) {
      this.executePreamble();
    }

    if (this.state.instructionPointer >= this.program.length) {
      return { type: 'HALTED' };
    }

    const currentIp = this.state.instructionPointer;
    this.state.activeExecutingPc = currentIp;
    const instr = this.program[currentIp]!;

    switch (instr.type) {
      case 'SCENE': {
        this.state.currentScene = instr.name;
        if (!instr.name.includes('.__')) {
          this.state.localVariables = {};
        }
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'LABEL': {
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'DIALOGUE': {
        this.state.instructionPointer++;
        this.dialogueCounter++;
        this.state.currentDialogue = instr;

        // Lưu snapshot phục vụ Rollback ngay tại điểm bắt đầu câu thoại
        const snapshot: VMSnapshot = {
          timestamp: Date.now(),
          dialogueIndex: this.dialogueCounter,
          state: JSON.parse(JSON.stringify(this.state)),
          interactionType: 'DIALOGUE',
        };
        this.ringBuffer.push(snapshot);

        const evalContext = this.getEvalContext();
        const interpolatedText = interpolate(instr.text, evalContext, this.evaluator);
        const interpolatedDisplayNameOverride = instr.displayNameOverride
          ? interpolate(instr.displayNameOverride, evalContext, this.evaluator)
          : undefined;

        return {
          type: 'SUSPEND_DIALOGUE',
          instruction: {
            ...instr,
            text: interpolatedText,
            displayNameOverride: interpolatedDisplayNameOverride,
          },
        };
      }

      case 'WAIT': {
        this.state.instructionPointer++;
        return {
          type: 'SUSPEND_WAIT',
          instruction: instr,
          duration: instr.duration,
        };
      }

      case 'PAUSE': {
        this.state.activeExecutingPc = this.state.instructionPointer;
        this.state.instructionPointer++;
        this.capturePauseSnapshot();
        return { type: 'SUSPEND_PAUSE', instruction: instr };
      }

      case 'BACKGROUND': {
        this.state.activeBackground = instr;
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'SHOW': {
        if (!this.state.activeSprites) this.state.activeSprites = {};
        const spriteKey = instr.targetId;
        this.state.activeSprites[spriteKey] = instr;
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'HIDE': {
        if (this.state.activeSprites) {
          const spriteKey = instr.targetId;
          delete this.state.activeSprites[spriteKey];
        }
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'HIDE_DIALOGUE': {
        this.state.currentDialogue = undefined;
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'PLAY': {
        const isPersistent =
          instr.loop === true || instr.channel === 'music' || instr.channel === 'ambience';
        if (isPersistent) {
          if (!this.state.activeAudio) this.state.activeAudio = {};
          this.state.activeAudio[instr.channel] = instr;
        } else if (this.state.activeAudio && this.state.activeAudio[instr.channel]) {
          delete this.state.activeAudio[instr.channel];
        }
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'STOP': {
        if (this.state.activeAudio) {
          delete this.state.activeAudio[instr.channel];
        }
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'RUN_SCRIPT':
      case 'SPAWN_SCRIPT': {
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'INSPECT_BEGIN': {
        const evalContext = this.getEvalContext();
        const interpolatedTitle = instr.title
          ? interpolate(instr.title, evalContext, this.evaluator)
          : undefined;
        this.state.activeInspect = {
          assetId: instr.assetId,
          title: interpolatedTitle,
        };
        this.state.instructionPointer++;
        return {
          type: 'SIDE_EFFECT',
          instruction: {
            ...instr,
            title: interpolatedTitle,
          },
        };
      }

      case 'INSPECT_END': {
        this.state.activeInspect = null;
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'ASSIGN': {
        this.assertValidVariableName(instr.variable);
        const evalVal = this.evaluator.evaluate(instr.value, this.getEvalContext());
        if (evalVal !== null) {
          this.writeVariable(instr.variable, evalVal, instr.scope === 'local' ? 'local' : 'global');
        }
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'GOTO': {
        const targetIndex = this.resolveSceneIndex(instr.targetScene);
        this.jumpTo(targetIndex);
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'CONDITIONAL_GOTO': {
        const conditionResult = this.evaluator.evaluate(instr.condition, this.getEvalContext());
        if (conditionResult) {
          const targetIndex = this.resolveSceneIndex(instr.targetScene);
          this.jumpTo(targetIndex);
        } else {
          this.state.instructionPointer++;
        }
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'LOOP_START': {
        const conditionResult = this.evaluator.evaluate(instr.condition, this.getEvalContext());
        if (!conditionResult) {
          // Thoát khỏi vòng lặp: nhảy tới loopEndTargetScene
          const targetIndex = this.resolveSceneIndex(instr.loopEndTargetScene);
          this.jumpTo(targetIndex);
        } else {
          // Tiếp tục vào thân vòng lặp
          this.state.instructionPointer++;
        }
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'LOOP_END': {
        // Quay ngược lại điểm kiểm tra điều kiện của vòng lặp
        const targetIndex = this.resolveSceneIndex(instr.loopStartTargetScene);
        this.jumpTo(targetIndex);
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'CALL': {
        // Lưu frame quay lại vào callStack kèm biến local của caller
        this.state.callStack.push({
          scene: this.state.currentScene,
          targetScene: instr.targetScene,
          ip: this.state.instructionPointer + 1,
          savedLocalVariables: { ...this.state.localVariables },
        });
        const targetIndex = this.resolveSceneIndex(instr.targetScene);
        this.jumpTo(targetIndex);
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'RETURN': {
        if (this.state.callStack.length === 0) {
          if (this.emptyCallStackBehavior === 'halt') {
            console.warn(
              `[VN Engine Warning] Script executed 'return' while call stack is empty. Game halted safely.`,
            );
            this.state.instructionPointer = this.program.length;
            return { type: 'HALTED' };
          }
          throw new EmptyCallStackError();
        }
        const frame = this.state.callStack.pop()!;
        this.state.currentScene = frame.scene;
        this.state.instructionPointer = frame.ip;
        this.state.localVariables = { ...(frame.savedLocalVariables ?? {}) };
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'HALT': {
        if (this.state.callStack.length > 0) {
          console.warn(
            `[VN Engine Warning] Script executed 'end' while call stack is not empty (${this.state.callStack.length} frames). Game terminated immediately.`,
          );
        }
        this.state.instructionPointer = this.program.length;
        return { type: 'HALTED' };
      }

      case 'SCENE_END': {
        const topFrame = this.state.callStack[this.state.callStack.length - 1];
        if (topFrame && topFrame.targetScene === instr.sceneName) {
          console.warn(
            `[VN Engine Warning] Scene '${instr.sceneName}' reached end without an explicit 'return' statement. Implicit return to caller executed.`,
          );
          const frame = this.state.callStack.pop()!;
          this.state.currentScene = frame.scene;
          this.state.instructionPointer = frame.ip;
          this.state.localVariables = { ...(frame.savedLocalVariables ?? {}) };
        } else {
          this.state.instructionPointer++;
        }
        return { type: 'SIDE_EFFECT', instruction: instr };
      }

      case 'CHOICE': {
        this.captureInteractiveSnapshot('CHOICE');
        const evalContext = this.getEvalContext();
        const interpolatedChoices = instr.choices.map(c => ({
          ...c,
          text: interpolate(c.text, evalContext, this.evaluator),
        }));

        // Tạm dừng máy ảo tại hộp thoại lựa chọn, không tự động tăng instructionPointer
        return {
          type: 'SUSPEND_CHOICE',
          instruction: {
            ...instr,
            choices: interpolatedChoices,
          },
        };
      }

      case 'INPUT': {
        return this.suspendAtInput(instr);
      }

      default:
        this.state.instructionPointer++;
        return { type: 'SIDE_EFFECT', instruction: instr };
    }
  }

  /**
   * Chạy liên tục cho đến khi gặp điểm tương tác (DIALOGUE hoặc CHOICE) hoặc game HALTED.
   * Thu thập toàn bộ các side-effects (đổi phông nền, xuất hiện nhân vật, phát nhạc, gán biến).
   * Có bộ đếm ngắt an toàn instructionBudgetCounter chống vòng lặp vô hạn.
   */
  public runUntilInteractive(maxSteps?: number): RunResult {
    const budget = maxSteps ?? this.maxInstructionBudget;
    const sideEffects: Instruction[] = [];
    let steps = 0;

    while (steps < budget) {
      if (this.state.instructionPointer >= this.program.length) {
        return { stepResult: { type: 'HALTED' }, sideEffects };
      }

      const currentInstr = this.program[this.state.instructionPointer]!;

      // Nếu đang đứng ngay tại CHOICE (đã suspend trước đó mà chưa choose)
      if (currentInstr.type === 'CHOICE') {
        this.state.activeExecutingPc = this.state.instructionPointer;
        this.captureInteractiveSnapshot('CHOICE');
        const evalContext = this.getEvalContext();
        const interpolatedChoices = currentInstr.choices.map(c => ({
          ...c,
          text: interpolate(c.text, evalContext, this.evaluator),
        }));
        return {
          stepResult: {
            type: 'SUSPEND_CHOICE',
            instruction: {
              ...currentInstr,
              choices: interpolatedChoices,
            },
          },
          sideEffects,
        };
      }

      // Nếu đang đứng ngay tại INPUT (đã suspend trước đó mà chưa submitInput)
      if (currentInstr.type === 'INPUT') {
        return {
          stepResult: this.suspendAtInput(currentInstr),
          sideEffects,
        };
      }

      const result = this.step();
      steps++;

      if (
        result.type === 'SUSPEND_DIALOGUE' ||
        result.type === 'SUSPEND_CHOICE' ||
        result.type === 'SUSPEND_WAIT' ||
        result.type === 'SUSPEND_PAUSE' ||
        result.type === 'SUSPEND_INPUT'
      ) {
        return { stepResult: result, sideEffects };
      }

      if (result.type === 'HALTED') {
        return { stepResult: result, sideEffects };
      }

      if (result.type === 'SIDE_EFFECT') {
        sideEffects.push(result.instruction);
      }
    }

    throw new InstructionBudgetExceededError(
      budget,
      this.state.currentScene,
      this.state.instructionPointer,
    );
  }

  /**
   * Chuyển trạng thái VM hiện tại sang `RoutePosition` cho bộ tìm đường.
   */
  private toRoutePosition(
    instructionIndex: number = this.state.instructionPointer,
    extraFrame?: RouteCallFrame,
  ): RoutePosition {
    const callStack: RouteCallFrame[] = this.state.callStack.map(f =>
      f.targetScene !== undefined
        ? { returnIndex: f.ip, targetScene: f.targetScene }
        : { returnIndex: f.ip },
    );
    if (extraFrame) {
      callStack.push(extraFrame);
    }
    return { instructionIndex, callStack };
  }

  /**
   * Ghi các biến được bộ giải điều kiện tìm ra (vào local nếu đang tồn tại biến local cùng tên, ngược lại vào global).
   */
  private applyConditionAssignments(assignments: readonly ConditionAssignment[]): void {
    for (const { name, value } of assignments) {
      const scope: 'global' | 'local' = Object.prototype.hasOwnProperty.call(
        this.state.localVariables,
        name,
      )
        ? 'local'
        : 'global';
      this.writeVariable(name, value, scope);
    }
  }

  /**
   * Quyết định nhánh đi tại lệnh rẽ điều kiện (`CONDITIONAL_GOTO` hoặc `LOOP_START`) dựa trên `RouteGuide`.
   * Khi `preferShorter` bật, ưu tiên nhánh kia nếu có khoảng cách nhỏ hơn hẳn nhánh thật (hoặc nhánh thật bị chặn).
   * Khi đổi sang nhánh kia, thử giải biến cho `condition` đạt `wantForOther` trước khi ép nhánh.
   * Trả về `false` nếu cả hai nhánh đều không dẫn tới đích.
   */
  private stepGuidedBranch(
    ip: number,
    loc: SourceLocation | undefined,
    condition: ExpressionAST,
    wantForOther: boolean,
    realBranchIsJump: boolean,
    jumpSceneName: string,
    guide: RouteGuide,
    addWarning: (
      kind: GuidedRunWarning['kind'],
      instructionIndex: number,
      warningLoc: SourceLocation | undefined,
      assignments?: ConditionAssignment[],
    ) => void,
    preferShorter: boolean,
  ): boolean {
    const takeBranch = (posIdx: number, isJump: boolean): true => {
      this.state.activeExecutingPc = ip;
      if (isJump) {
        this.jumpTo(posIdx);
      } else {
        this.state.instructionPointer++;
      }
      return true;
    };

    const realPosIdx = realBranchIsJump ? this.resolveSceneIndex(jumpSceneName) : ip + 1;
    const realDist = guide.distance(this.toRoutePosition(realPosIdx));

    if (!preferShorter && realDist !== null) {
      return takeBranch(realPosIdx, realBranchIsJump);
    }

    const otherIsJump = !realBranchIsJump;
    const otherPosIdx = realBranchIsJump ? ip + 1 : this.tryResolveSceneIndex(jumpSceneName);
    const otherDist =
      otherPosIdx !== null ? guide.distance(this.toRoutePosition(otherPosIdx)) : null;

    if (otherPosIdx === null || otherDist === null) {
      return realDist !== null ? takeBranch(realPosIdx, realBranchIsJump) : false;
    }

    if (preferShorter && realDist !== null && otherDist >= realDist) {
      return takeBranch(realPosIdx, realBranchIsJump);
    }

    const assignments = solveCondition(
      condition,
      wantForOther,
      this.getEvalContext(),
      this.evaluator,
    );
    if (assignments !== null) {
      this.applyConditionAssignments(assignments);
      addWarning('adjusted_condition', ip, loc, assignments);
    } else {
      addWarning('forced_condition', ip, loc);
    }

    return takeBranch(otherPosIdx, otherIsJump);
  }

  /**
   * Kiểm tra tính hợp lệ tĩnh của danh sách điểm dừng trước khi chạy preamble.
   * Trả về chỉ số điểm dừng đầu tiên không hợp lệ, hoặc `null` nếu tất cả đều hợp lệ.
   */
  private findInvalidWaypointIndex(waypoints: ReadonlyArray<RouteWaypoint>): number | null {
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      if (!wp) return i;

      const idx = wp.instructionIndex;
      if (!Number.isInteger(idx) || idx < 0 || idx >= this.program.length) {
        return i;
      }

      const instr = this.program[idx];
      if (!instr) return i;

      if (
        instr.type !== 'SCENE' &&
        instr.type !== 'CHOICE' &&
        instr.type !== 'GOTO' &&
        instr.type !== 'CALL' &&
        instr.type !== 'SCENE_END'
      ) {
        return i;
      }

      if (instr.type === 'CHOICE') {
        if (
          wp.optionIndex === undefined ||
          !Number.isInteger(wp.optionIndex) ||
          wp.optionIndex < 0 ||
          wp.optionIndex >= instr.choices.length
        ) {
          return i;
        }
      } else if (wp.optionIndex !== undefined) {
        return i;
      }
    }

    return null;
  }

  /**
   * Thực thi một lựa chọn trong `runGuided`; nếu lựa chọn bị tắt theo điều kiện thì thử giải biến trước khi ép.
   */
  private applyGuidedChoice(
    ip: number,
    loc: SourceLocation | undefined,
    choice: ChoiceInstruction['choices'][number],
    enabled: boolean,
    evalContext: Record<string, string | number | boolean>,
    addWarning: (
      kind: GuidedRunWarning['kind'],
      instructionIndex: number,
      warningLoc: SourceLocation | undefined,
      assignments?: ConditionAssignment[],
    ) => void,
  ): void {
    if (enabled) {
      this.state.activeExecutingPc = ip;
      this.applyChoice(choice);
      return;
    }

    const adjustedAssignments = choice.condition
      ? solveCondition(choice.condition, true, evalContext, this.evaluator)
      : null;
    if (adjustedAssignments !== null) {
      this.applyConditionAssignments(adjustedAssignments);
      this.state.activeExecutingPc = ip;
      this.applyChoice(choice);
      addWarning('adjusted_condition', ip, loc, adjustedAssignments);
    } else {
      this.state.activeExecutingPc = ip;
      this.applyChoice(choice);
      addWarning('forced_choice', ip, loc);
    }
  }

  /**
   * Chạy thật từ `startScene` (hoặc `SCENE` đầu tiên) tới lệnh đích theo dẫn đường của `RouteGuide`,
   * lần lượt đi qua các điểm dừng `waypoints` (nếu có).
   * Giả định được gọi trên VM mới tạo; không tự reset biến hay call stack.
   */
  public runGuided(options: {
    target: GuidedRunTarget;
    createGuide: (targetIndex: number) => RouteGuide;
    startScene?: string;
    maxSteps?: number;
    waypoints?: ReadonlyArray<RouteWaypoint>;
  }): GuidedRunResult {
    // 1. Giải đích (ưu tiên target_not_found trước khi kiểm điểm dừng)
    const resolvedTarget =
      'scene' in options.target
        ? this.tryResolveSceneIndex(options.target.scene)
        : this.findLineTargetIndex(options.target.line, options.target.fileId);

    if (resolvedTarget === null || resolvedTarget === -1) {
      return {
        reached: false,
        reason: 'target_not_found',
        targetIndex: null,
        warnings: [],
      };
    }
    const targetIndex = resolvedTarget;

    // 2. Kiểm tra mọi điểm dừng trước khi chạy preamble
    const waypoints = options.waypoints ?? [];
    if (waypoints.length > 0) {
      const invalidWaypoint = this.findInvalidWaypointIndex(waypoints);
      if (invalidWaypoint !== null) {
        return {
          reached: false,
          reason: 'waypoint_unreachable',
          targetIndex,
          waypointIndex: invalidWaypoint,
          warnings: [],
        };
      }
    }

    // 3. Chuỗi đích theo đoạn và cache guide theo từng chỉ số đích (dùng chung cho cả hai lượt)
    const segmentTargets: number[] = [...waypoints.map(w => w.instructionIndex), targetIndex];
    const guideCache = new Map<number, RouteGuide>();
    const getGuide = (idx: number): RouteGuide => {
      let cached = guideCache.get(idx);
      if (!cached) {
        cached = options.createGuide(idx);
        guideCache.set(idx, cached);
      }
      return cached;
    };

    const maxSteps = options.maxSteps ?? 100000;

    // Lưu trạng thái ban đầu để chạy lại lượt hai nếu lượt đầu chạm step_limit
    const savedState: VMState = JSON.parse(JSON.stringify(this.state));
    const savedPreambleExecuted = this.preambleExecuted;
    const savedDialogueCounter = this.dialogueCounter;

    const firstResult = this.runGuidedPass(
      targetIndex,
      waypoints,
      segmentTargets,
      getGuide,
      options.startScene,
      maxSteps,
      false,
    );
    if (firstResult.reached || firstResult.reason !== 'step_limit') {
      return firstResult;
    }

    // Khôi phục VM về trước lượt đầu và chạy lượt hai (ưu tiên đường gần khi gặp lại)
    this.state = savedState;
    this.preambleExecuted = savedPreambleExecuted;
    this.dialogueCounter = savedDialogueCounter;
    this.ringBuffer.clear();
    this.pendingInteractiveCapture = null;

    return this.runGuidedPass(
      targetIndex,
      waypoints,
      segmentTargets,
      getGuide,
      options.startScene,
      maxSteps,
      true,
    );
  }

  /**
   * Thực thi một lượt dẫn đường qua toàn bộ các đoạn tới `targetIndex`.
   * Khi `preferShorterOnRevisit` bật, lệnh rẽ gặp lại trong cùng đoạn ưu tiên nhánh gần đích hơn.
   */
  private runGuidedPass(
    targetIndex: number,
    waypoints: ReadonlyArray<RouteWaypoint>,
    segmentTargets: number[],
    getGuide: (idx: number) => RouteGuide,
    startScene: string | undefined,
    maxSteps: number,
    preferShorterOnRevisit: boolean,
  ): GuidedRunResult {
    const hasWaypoints = waypoints.length > 0;
    let segIndex = 0;
    const warnings: GuidedRunWarning[] = [];
    const noRouteResult = (): GuidedRunResult =>
      hasWaypoints
        ? {
            reached: false,
            reason: 'waypoint_unreachable',
            targetIndex,
            waypointIndex: Math.min(segIndex, waypoints.length - 1),
            warnings,
          }
        : {
            reached: false,
            reason: 'no_route',
            targetIndex,
            warnings,
          };

    let currentGuide = getGuide(segmentTargets[0] ?? targetIndex);
    this.executePreamble();

    // 4. Xác định vị trí bắt đầu (chỉ xét lệnh SCENE, không ném nếu startScene thiếu)
    const firstSceneIndex = this.program.findIndex(instr => instr.type === 'SCENE');
    if (firstSceneIndex === -1) {
      return noRouteResult();
    }

    let startIndex = -1;
    if (startScene !== undefined) {
      startIndex = this.program.findIndex(
        instr => instr.type === 'SCENE' && instr.name === startScene,
      );
    }
    if (startIndex === -1) {
      startIndex = firstSceneIndex;
    }
    this.jumpTo(startIndex);

    // 5. Đích nằm trong preamble (khi không có điểm dừng) -> coi như tới tại vị trí bắt đầu
    if (!hasWaypoints && targetIndex < firstSceneIndex) {
      this.ringBuffer.clear();
      this.pendingInteractiveCapture = null;
      this.state.activeExecutingPc = startIndex;
      return {
        reached: true,
        targetIndex: startIndex,
        warnings: [],
      };
    }

    // 6. Kiểm tra có đường từ vị trí bắt đầu tới đích đoạn đầu tiên
    if (currentGuide.distance(this.toRoutePosition()) === null) {
      return noRouteResult();
    }

    // 7. Chạy thật qua từng đoạn cho tới khi qua hết điểm dừng và con trỏ chạm targetIndex
    const seenWarnings = new Map<string, GuidedRunWarning>();
    const visitedBranches = new Set<number>();
    const markBranchVisit = (ip: number): boolean => {
      if (!preferShorterOnRevisit) return false;
      const seen = visitedBranches.has(ip);
      visitedBranches.add(ip);
      return seen;
    };

    const addWarning = (
      kind: GuidedRunWarning['kind'],
      instructionIndex: number,
      loc: SourceLocation | undefined,
      assignments?: ConditionAssignment[],
    ): void => {
      const key = `${kind}:${instructionIndex}`;
      const existing = seenWarnings.get(key);
      if (existing) {
        if (kind === 'adjusted_condition') {
          existing.assignments = assignments;
        }
        return;
      }
      const warning: GuidedRunWarning = { kind, instructionIndex };
      if (loc) {
        warning.loc = loc;
      }
      if (assignments !== undefined) {
        warning.assignments = assignments;
      }
      seenWarnings.set(key, warning);
      warnings.push(warning);
    };

    const advanceSegment = (): GuidedRunResult | null => {
      segIndex++;
      visitedBranches.clear();
      const nextTarget = segmentTargets[segIndex];
      if (nextTarget === undefined) {
        return noRouteResult();
      }
      currentGuide = getGuide(nextTarget);
      if (currentGuide.distance(this.toRoutePosition()) === null) {
        return noRouteResult();
      }
      return null;
    };

    let steps = 0;
    while (segIndex < waypoints.length || this.state.instructionPointer !== targetIndex) {
      const ip = this.state.instructionPointer;
      const instr = ip >= 0 && ip < this.program.length ? this.program[ip] : undefined;

      // Điểm dừng SCENE tại đúng con trỏ hiện tại: chuyển đoạn ngay, không chạy thêm
      if (
        segIndex < waypoints.length &&
        ip === segmentTargets[segIndex] &&
        instr?.type === 'SCENE'
      ) {
        const failed = advanceSegment();
        if (failed) return failed;
        continue;
      }

      steps++;
      if (steps > maxSteps) {
        return {
          reached: false,
          reason: 'step_limit',
          targetIndex,
          warnings,
        };
      }

      if (!instr) {
        return {
          reached: false,
          reason: 'halted',
          targetIndex,
          warnings,
        };
      }

      // Các điểm dừng còn lại tại đúng con trỏ hiện tại (CHOICE / GOTO / CALL / SCENE_END)
      if (segIndex < waypoints.length && ip === segmentTargets[segIndex]) {
        const wp = waypoints[segIndex];
        if (!wp) {
          return noRouteResult();
        }

        if (instr.type === 'CHOICE') {
          const optIdx = wp.optionIndex;
          const choice = optIdx !== undefined ? instr.choices[optIdx] : undefined;
          if (!choice) {
            return noRouteResult();
          }
          const evalContext = this.getEvalContext();
          const enabled = choice.condition
            ? Boolean(this.evaluator.evaluate(choice.condition, evalContext))
            : true;
          this.applyGuidedChoice(ip, instr.loc, choice, enabled, evalContext, addWarning);
        } else {
          // GOTO, CALL, SCENE_END: chạy lệnh đó đúng một lần như bình thường
          const r = this.step();
          if (r.type === 'HALTED') {
            return {
              reached: false,
              reason: 'halted',
              targetIndex,
              warnings,
            };
          }
        }

        const failed = advanceSegment();
        if (failed) return failed;
        continue;
      }

      switch (instr.type) {
        case 'CONDITIONAL_GOTO': {
          const revisit = markBranchVisit(ip);
          const cond = Boolean(this.evaluator.evaluate(instr.condition, this.getEvalContext()));
          if (
            !this.stepGuidedBranch(
              ip,
              instr.loc,
              instr.condition,
              !cond,
              cond,
              instr.targetScene,
              currentGuide,
              addWarning,
              revisit,
            )
          ) {
            return noRouteResult();
          }
          break;
        }

        case 'LOOP_START': {
          const revisit = markBranchVisit(ip);
          const cond = Boolean(this.evaluator.evaluate(instr.condition, this.getEvalContext()));
          if (
            !this.stepGuidedBranch(
              ip,
              instr.loc,
              instr.condition,
              !cond,
              !cond,
              instr.loopEndTargetScene,
              currentGuide,
              addWarning,
              revisit,
            )
          ) {
            return noRouteResult();
          }
          break;
        }

        case 'CHOICE': {
          const revisit = markBranchVisit(ip);
          type Candidate = {
            choice: ChoiceInstruction['choices'][number];
            dist: number;
          };
          let bestEnabled: Candidate | null = null;
          let bestDisabled: Candidate | null = null;
          const evalContext = this.getEvalContext();

          for (let i = 0; i < instr.choices.length; i++) {
            const choice = instr.choices[i];
            if (!choice) continue;

            const enabled = choice.condition
              ? Boolean(this.evaluator.evaluate(choice.condition, evalContext))
              : true;

            const candIdx = this.tryResolveSceneIndex(choice.targetScene);
            if (candIdx === null) continue;

            const extraFrame: RouteCallFrame | undefined =
              choice.action === 'call'
                ? { returnIndex: ip + 1, targetScene: choice.targetScene }
                : undefined;
            const dist = currentGuide.distance(this.toRoutePosition(candIdx, extraFrame));
            if (dist === null) continue;

            if (enabled) {
              if (!bestEnabled || dist < bestEnabled.dist) {
                bestEnabled = { choice, dist };
              }
            } else {
              if (!bestDisabled || dist < bestDisabled.dist) {
                bestDisabled = { choice, dist };
              }
            }
          }

          if (bestDisabled && (!bestEnabled || (revisit && bestDisabled.dist < bestEnabled.dist))) {
            this.applyGuidedChoice(
              ip,
              instr.loc,
              bestDisabled.choice,
              false,
              evalContext,
              addWarning,
            );
          } else if (bestEnabled) {
            this.applyGuidedChoice(
              ip,
              instr.loc,
              bestEnabled.choice,
              true,
              evalContext,
              addWarning,
            );
          } else {
            return noRouteResult();
          }
          break;
        }

        case 'INPUT': {
          this.state.activeExecutingPc = ip;
          this.assertValidVariableName(instr.variable);
          this.writeVariable(
            instr.variable,
            instr.defaultValue ?? '',
            instr.scope === 'local' ? 'local' : 'global',
          );
          this.pendingInteractiveCapture = null;
          this.state.instructionPointer++;
          addWarning('input_default', ip, instr.loc);
          break;
        }

        default: {
          const r = this.step();
          if (r.type === 'HALTED') {
            return {
              reached: false,
              reason: 'halted',
              targetIndex,
              warnings,
            };
          }
          break;
        }
      }
    }

    // 8. Dọn dẹp rollback buffer khi tới đích, giữ nguyên state đã thực thi
    this.ringBuffer.clear();
    this.pendingInteractiveCapture = null;
    this.state.activeExecutingPc = targetIndex;

    return {
      reached: true,
      targetIndex,
      warnings,
    };
  }

  /**
   * Người chơi đưa ra quyết định chọn phương án trong hộp thoại CHOICE
   */
  public choose(choiceIndex: number): void {
    if (this.state.instructionPointer >= this.program.length) {
      throw new InvalidChoiceError(
        'Cannot make a choice because the script program has already ended.',
      );
    }

    const currentInstr = this.program[this.state.instructionPointer]!;
    if (currentInstr.type !== 'CHOICE') {
      throw new InvalidChoiceError(
        `Current instruction is not CHOICE (received: ${currentInstr.type}).`,
      );
    }

    const choice = currentInstr.choices[choiceIndex];
    if (!choice) {
      throw new InvalidChoiceError(
        `Choice index #${choiceIndex} does not exist (total: ${currentInstr.choices.length}).`,
      );
    }

    // Kiểm tra điều kiện (nếu có)
    if (choice.condition) {
      const allowed = this.evaluator.evaluate(choice.condition, this.getEvalContext());
      if (!allowed) {
        throw new InvalidChoiceError(`Choice "${choice.text}" has an unsatisfied condition.`);
      }
    }

    this.applyChoice(choice);
  }

  /**
   * Áp dụng lựa chọn đã chọn (dọn roll-forward, đẩy call frame nếu là `call` và nhảy sang `targetScene`).
   */
  private applyChoice(choice: ChoiceInstruction['choices'][number]): void {
    // Xóa ngăn xếp roll-forward vì người chơi đã rẽ một nhánh mới
    this.ringBuffer.clearForward();
    this.pendingInteractiveCapture = null;

    if (choice.action === 'call') {
      this.state.callStack.push({
        scene: this.state.currentScene,
        targetScene: choice.targetScene,
        ip: this.state.instructionPointer + 1,
        savedLocalVariables: { ...this.state.localVariables },
      });
    }

    // Chuyển hướng con trỏ sang targetScene của lựa chọn
    const targetIndex = this.resolveSceneIndex(choice.targetScene);
    this.jumpTo(targetIndex);
  }

  /**
   * Lấy danh sách lựa chọn hợp lệ của hộp thoại CHOICE hiện tại
   */
  public getAvailableChoices(): Array<{
    text: string;
    targetScene: string;
    action?: 'goto' | 'call';
    enabled: boolean;
  }> {
    if (this.state.instructionPointer >= this.program.length) return [];
    const currentInstr = this.program[this.state.instructionPointer]!;
    if (currentInstr.type !== 'CHOICE') return [];

    const evalContext = this.getEvalContext();
    return currentInstr.choices.map(c => {
      let enabled = true;
      if (c.condition) {
        enabled = !!this.evaluator.evaluate(c.condition, evalContext);
      }
      return {
        text: interpolate(c.text, evalContext, this.evaluator),
        action: c.action ?? 'goto',
        targetScene: c.targetScene,
        enabled,
      };
    });
  }

  /**
   * Nhận giá trị chuỗi từ người chơi cho lệnh INPUT hiện tại và tiến con trỏ lệnh
   */
  public submitInput(value: string): void {
    if (this.state.instructionPointer >= this.program.length) {
      throw new InvalidInputError(
        'Cannot submit input because the script program has already ended.',
      );
    }

    const currentInstr = this.program[this.state.instructionPointer];
    if (!currentInstr || currentInstr.type !== 'INPUT') {
      throw new InvalidInputError(
        `Current instruction is not INPUT (received: ${currentInstr?.type ?? 'NONE'}).`,
      );
    }

    this.assertValidVariableName(currentInstr.variable);

    this.ringBuffer.clearForward();
    this.pendingInteractiveCapture = null;

    this.writeVariable(
      currentInstr.variable,
      value,
      currentInstr.scope === 'local' ? 'local' : 'global',
    );

    this.state.instructionPointer++;
  }

  /**
   * Lấy thông tin INPUT đang chờ khi VM thực sự dừng tại instructionPointer hiện tại
   * (activeExecutingPc === instructionPointer; chỉ đọc, không đổi state)
   */
  public getActiveInput(): { prompt: string; defaultValue: string } | null {
    if (
      this.state.instructionPointer < 0 ||
      this.state.instructionPointer >= this.program.length ||
      this.state.activeExecutingPc !== this.state.instructionPointer
    ) {
      return null;
    }
    const currentInstr = this.program[this.state.instructionPointer];
    if (!currentInstr || currentInstr.type !== 'INPUT') {
      return null;
    }
    const evalContext = this.getEvalContext();
    return {
      prompt: interpolate(currentInstr.prompt, evalContext, this.evaluator),
      defaultValue: currentInstr.defaultValue ?? '',
    };
  }

  /**
   * Tua lại câu thoại trước đó (Rollback)
   */
  public rollback(): RollbackResult {
    const result = this.ringBuffer.rollback();
    if (!result) {
      return { success: false };
    }

    this.state = JSON.parse(JSON.stringify(result.restored.state));
    this.syncPendingInteractiveCapture(result.restored.interactionType);
    return {
      success: true,
      poppedInteractionType: result.popped.interactionType,
      restoredInteractionType: result.restored.interactionType,
    };
  }

  /**
   * Tua tiến lại câu thoại kế tiếp (Roll-forward)
   */
  public rollforward(): boolean {
    const snapshot = this.ringBuffer.rollforward();
    if (!snapshot) {
      return false;
    }

    this.state = JSON.parse(JSON.stringify(snapshot.state));
    this.syncPendingInteractiveCapture(snapshot.interactionType);
    return true;
  }

  /**
   * Kiểm tra khả năng Rollback
   */
  public canRollback(): boolean {
    return this.ringBuffer.canRollback();
  }

  /**
   * Kiểm tra khả năng Roll-forward
   */
  public canRollforward(): boolean {
    return this.ringBuffer.canRollforward();
  }

  /**
   * Lấy toàn bộ trạng thái hình ảnh, âm thanh và thoại hiện tại (State Catch-up cho Renderer)
   */
  public getStateCatchUp(): {
    background?: BackgroundInstruction;
    sprites: Map<string, ShowInstruction>;
    audio: Map<string, PlayInstruction>;
    currentDialogue?: DialogueInstruction;
    activeInspect?: { assetId: string; title?: string } | null;
  } {
    const background = this.state.activeBackground;
    const sprites = new Map<string, ShowInstruction>();
    if (this.state.activeSprites) {
      for (const [key, instr] of Object.entries(this.state.activeSprites)) {
        sprites.set(instr.targetId || key, instr);
      }
    }
    const audio = new Map<string, PlayInstruction>(Object.entries(this.state.activeAudio || {}));
    let currentDialogue = this.state.currentDialogue;
    let activeInspect = this.state.activeInspect ?? null;

    if (currentDialogue) {
      const evalContext = this.getEvalContext();
      currentDialogue = {
        ...currentDialogue,
        text: interpolate(currentDialogue.text, evalContext, this.evaluator),
        displayNameOverride: currentDialogue.displayNameOverride
          ? interpolate(currentDialogue.displayNameOverride, evalContext, this.evaluator)
          : undefined,
      };
    }

    if (activeInspect && activeInspect.title) {
      const evalContext = this.getEvalContext();
      activeInspect = {
        ...activeInspect,
        title: interpolate(activeInspect.title, evalContext, this.evaluator),
      };
    }

    return { background, sprites, audio, currentDialogue, activeInspect };
  }

  /**
   * Lấy mã băm bytecode của kịch bản hiện tại (TAD 4.4 / Bug 3.3)
   */
  public getScriptHash(): string {
    if (!this.cachedScriptHash) {
      this.cachedScriptHash = computeScriptHash(this.program);
    }
    return this.cachedScriptHash;
  }

  /**
   * Lấy mã định danh độc nhất của câu thoại hiện tại phục vụ theo dõi câu đã đọc (Read Text Tracking)
   */
  public getCurrentDialogueKey(): string | null {
    if (this.state.instructionPointer <= 0 || this.state.instructionPointer > this.program.length) {
      return null;
    }
    const idx = this.state.instructionPointer - 1;
    const instr = this.program[idx];
    if (!instr || instr.type !== 'DIALOGUE') {
      return null;
    }
    return this.dialogueKeyMap.get(idx) ?? null;
  }

  /**
   * Lấy mã định danh độc nhất của một câu thoại theo chỉ số instruction trong chương trình
   */
  public getDialogueKey(instructionIndex: number): string | null {
    return this.dialogueKeyMap.get(instructionIndex) ?? null;
  }

  /**
   * Tìm phạm vi chỉ số [start, end] của một scene trong program:
   * start là chỉ số lệnh SCENE, end là chỉ số lệnh SCENE kế tiếp (hoặc program.length).
   */
  private getSceneBounds(sceneName: string): { start: number; end: number } | null {
    const start = this.program.findIndex(i => i.type === 'SCENE' && i.name === sceneName);
    if (start === -1) {
      return null;
    }
    const nextSceneIdx = this.program.findIndex(
      (instr, idx) => idx > start && instr.type === 'SCENE',
    );
    const end = nextSceneIdx !== -1 ? nextSceneIdx : this.program.length;
    return { start, end };
  }

  /**
   * Tạo anchor cho một CallFrame để phục vụ tái neo địa chỉ quay về khi restore lệch kịch bản.
   * Trả về null khi scene của frame không tồn tại hoặc ip nhỏ hơn vị trí SCENE.
   */
  private buildCallStackAnchor(frame: CallFrame): CallStackAnchor | null {
    const bounds = this.getSceneBounds(frame.scene);
    if (!bounds || frame.ip < bounds.start) {
      return null;
    }

    const offset = frame.ip - bounds.start;
    const callSiteIdx = frame.ip - 1;
    const callInstr =
      callSiteIdx >= bounds.start && callSiteIdx < bounds.end
        ? this.program[callSiteIdx]
        : undefined;

    if (callInstr && (callInstr.type === 'CALL' || callInstr.type === 'CHOICE')) {
      let callSiteIndex = 0;
      for (let i = bounds.start; i < callSiteIdx; i++) {
        if (this.program[i]?.type === callInstr.type) {
          callSiteIndex++;
        }
      }
      return {
        callSiteType: callInstr.type,
        callSiteIndex,
        offset,
      };
    }

    // Scene tồn tại và tính được offset nhưng không xác định được lệnh gọi tại frame.ip - 1:
    // dùng callSiteIndex = -1 để restore() fallback trực tiếp sang offset.
    return {
      callSiteType: 'CALL',
      callSiteIndex: -1,
      offset,
    };
  }

  /**
   * Tìm chỉ số lệnh thứ targetCallSiteIndex có loại callSiteType trong phạm vi [bounds.start, bounds.end).
   */
  private findCallSiteInScene(
    bounds: { start: number; end: number },
    callSiteType: 'CALL' | 'CHOICE',
    targetCallSiteIndex: number,
  ): number {
    let count = 0;
    for (let i = bounds.start; i < bounds.end; i++) {
      if (this.program[i]?.type === callSiteType) {
        if (count === targetCallSiteIndex) {
          return i;
        }
        count++;
      }
    }
    return -1;
  }

  /**
   * Tái neo ip của từng frame trong callStack dựa trên callStackAnchors khi restore lệch kịch bản.
   */
  private reanchorCallStack(anchors: Array<CallStackAnchor | null>): void {
    for (let i = 0; i < this.state.callStack.length; i++) {
      const frame = this.state.callStack[i];
      const anchor = anchors[i];
      if (!frame || !anchor || typeof anchor !== 'object') {
        continue;
      }
      if (
        (anchor.callSiteType !== 'CALL' && anchor.callSiteType !== 'CHOICE') ||
        !Number.isInteger(anchor.callSiteIndex) ||
        !Number.isInteger(anchor.offset)
      ) {
        continue;
      }

      const sceneBounds = this.getSceneBounds(frame.scene);
      if (!sceneBounds) {
        continue;
      }

      const matchedCallSiteIdx =
        anchor.callSiteIndex >= 0
          ? this.findCallSiteInScene(sceneBounds, anchor.callSiteType, anchor.callSiteIndex)
          : -1;

      if (matchedCallSiteIdx !== -1) {
        frame.ip = matchedCallSiteIdx + 1;
      } else if (anchor.offset >= 0) {
        const expectedIP = sceneBounds.start + anchor.offset;
        frame.ip = Math.min(Math.max(expectedIP, sceneBounds.start), sceneBounds.end);
      }
    }
  }

  /**
   * Serialize trạng thái máy ảo thành chuỗi JSON thuần túy theo cấu trúc SaveFileData (Save Game - TAD 4.4)
   */
  public serialize(
    options?: string | { dslVersion?: string; projectId?: string; scriptHash?: string },
  ): string {
    const meta = typeof options === 'string' ? { dslVersion: options } : (options ?? {});

    let sceneOffset = 0;
    const currentSceneBounds = this.getSceneBounds(this.state.currentScene);
    if (currentSceneBounds && this.state.instructionPointer >= currentSceneBounds.start) {
      sceneOffset = this.state.instructionPointer - currentSceneBounds.start;
    }

    const callStackAnchors = this.state.callStack.map(frame => this.buildCallStackAnchor(frame));
    const scriptHash = meta.scriptHash ?? this.getScriptHash();

    const saveData: SaveFileData = {
      version: CURRENT_SAVE_VERSION,
      projectId: meta.projectId,
      scriptHash,
      sceneOffset,
      callStackAnchors,
      dslVersion: meta.dslVersion ?? '1.0.0',
      timestamp: Date.now(),
      state: this.state,
      dialogueCounter: this.dialogueCounter,
    };
    return JSON.stringify(saveData);
  }

  /**
   * Khôi phục trạng thái máy ảo từ chuỗi JSON (Load Game - TAD 4.4)
   * Tự động kiểm tra schema VMState, migrate save file, cảnh báo desync và neo lại an toàn theo sceneOffset
   */
  public restore(json: string): RestoreResult {
    try {
      let data: unknown;
      try {
        data = JSON.parse(json);
      } catch (parseErr) {
        throw new InvalidSaveDataError(
          `Malformed JSON string: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
        );
      }

      if (!data || typeof data !== 'object') {
        throw new InvalidSaveDataError('missing state.');
      }

      const saveData = migrateSaveData(data, CURRENT_SAVE_VERSION);
      validateVMState(saveData.state);

      let desyncWarning = false;
      const currentHash = this.getScriptHash();
      if (saveData.scriptHash && saveData.scriptHash !== currentHash) {
        desyncWarning = true;
        console.warn(
          `[VN Engine Warning] Script hash mismatch during restore (saved: ${saveData.scriptHash}, current: ${currentHash}). Save state may desync.`,
        );
      }

      this.state = {
        ...saveData.state,
        callStack: saveData.state.callStack.map(frame =>
          frame.savedLocalVariables
            ? { ...frame, savedLocalVariables: omitForbiddenKeys(frame.savedLocalVariables) }
            : { ...frame },
        ),
        variables: {
          ...this.initialVariables,
          ...omitForbiddenKeys(saveData.state.variables),
        },
        localVariables: omitForbiddenKeys(saveData.state.localVariables),
        activeSprites: saveData.state.activeSprites ? { ...saveData.state.activeSprites } : {},
        activeAudio: saveData.state.activeAudio ? { ...saveData.state.activeAudio } : {},
      };

      // Tái neo con trỏ IP theo sceneOffset nếu kịch bản bị sửa đổi làm lệch IP tuyệt đối
      if (
        this.program.length > 0 &&
        saveData.sceneOffset !== undefined &&
        saveData.state.currentScene
      ) {
        const sceneBounds = this.getSceneBounds(saveData.state.currentScene);
        if (sceneBounds) {
          const expectedIP = sceneBounds.start + saveData.sceneOffset;
          const newIp = Math.min(Math.max(expectedIP, sceneBounds.start), sceneBounds.end);
          const delta = newIp - saveData.state.instructionPointer;
          this.state.instructionPointer = newIp;
          if (typeof saveData.state.activeExecutingPc === 'number') {
            this.state.activeExecutingPc = Math.min(
              Math.max(saveData.state.activeExecutingPc + delta, sceneBounds.start),
              sceneBounds.end,
            );
          }
        }
      }

      // Tái neo từng khung callStack theo callStackAnchors (khớp lệnh gọi trong scene hoặc fallback theo offset)
      if (this.program.length > 0 && Array.isArray(saveData.callStackAnchors)) {
        this.reanchorCallStack(saveData.callStackAnchors);
      }

      this.dialogueCounter = saveData.dialogueCounter ?? 0;
      this.ringBuffer.clear();
      this.pendingInteractiveCapture = null;
      this.preambleExecuted = true;

      return {
        desyncWarning,
        savedHash: saveData.scriptHash,
        currentHash,
      };
    } catch (err: unknown) {
      if (err instanceof VMRuntimeError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new VMRuntimeError(`Failed to load save game: ${msg}`);
    }
  }

  /**
   * Lấy bản sao trạng thái VMState hiện tại
   */
  public getState(): Readonly<VMState> {
    return JSON.parse(JSON.stringify(this.state));
  }

  /**
   * Lấy chỉ mục con trỏ lệnh đang trực tiếp hiển thị hoặc thực thi (Active Executing PC)
   */
  public getActiveExecutingPc(): number {
    if (typeof this.state.activeExecutingPc === 'number') {
      return this.state.activeExecutingPc;
    }
    if (this.state.currentDialogue && this.state.instructionPointer > 0) {
      return this.state.instructionPointer - 1;
    }
    return this.state.instructionPointer;
  }

  /**
   * Lấy lệnh đang trực tiếp thực thi (Active Executing Instruction)
   */
  public getActiveInstruction(): Instruction | undefined {
    if (this.state.activeExecutingPc !== undefined) {
      return this.program[this.state.activeExecutingPc];
    }
    return undefined;
  }

  /**
   * Cập nhật currentDialogue theo lệnh tại getActiveExecutingPc() trong chương trình hiện hành (phục vụ hot reload).
   */
  public refreshCurrentDialogueFromProgram(): void {
    const pc = this.getActiveExecutingPc();
    const instr = this.program[pc];
    if (instr?.type === 'DIALOGUE') {
      this.state.currentDialogue = instr;
    }
  }

  /**
   * Can thiệp / ghi đè giá trị biến runtime phục vụ Live Debugging (ADR-024)
   * @param name Tên biến cần thay đổi
   * @param value Giá trị mới (chuỗi, số hoặc boolean)
   * @param scope Phạm vi biến: 'global' | 'local'. Mặc định: tự suy luận ('local' nếu biến đang có trong localVariables, ngược lại là 'global')
   */
  public setVariable(
    name: string,
    value: string | number | boolean,
    scope?: 'global' | 'local',
  ): void {
    const targetScope: 'global' | 'local' =
      scope ??
      (Object.prototype.hasOwnProperty.call(this.state.localVariables, name) ? 'local' : 'global');
    this.writeVariable(name, value, targetScope);
  }

  /**
   * Lấy evaluator để phục vụ mở rộng hàm ngoài
   */
  public getEvaluator(): SandboxEvaluator {
    return this.evaluator;
  }
}
