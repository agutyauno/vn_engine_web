// ==========================================
// TRẠNG THÁI MÁY ẢO & ROLLBACK (VM STATE & RUNTIME CONTRACTS)
// ==========================================

import type {
  Instruction,
  WaitInstruction,
  PauseInstruction,
  InputInstruction,
  BackgroundInstruction,
  ShowInstruction,
  PlayInstruction,
  DialogueInstruction,
} from './instruction';

export interface CallFrame {
  scene: string;
  ip: number;
  targetScene?: string;
  savedLocalVariables?: Record<string, string | number | boolean>;
}

export interface VMState {
  currentScene: string;
  instructionPointer: number;
  callStack: CallFrame[];
  variables: Record<string, string | number | boolean>;
  localVariables: Record<string, string | number | boolean>;
  customScriptState: Record<string, string>; // screenId -> validated JSON
  activeInspect?: { assetId: string; title?: string } | null;
  activeBackground?: BackgroundInstruction;
  activeSprites: Record<string, ShowInstruction>;
  activeAudio?: Record<string, PlayInstruction>;
  currentDialogue?: DialogueInstruction;
  activeExecutingPc?: number;
}

export type StepResult =
  | { type: 'SUSPEND_DIALOGUE'; instruction: Instruction }
  | { type: 'SUSPEND_CHOICE'; instruction: Instruction }
  | { type: 'SUSPEND_WAIT'; instruction: WaitInstruction; duration: number }
  | { type: 'SUSPEND_PAUSE'; instruction: PauseInstruction }
  | { type: 'SUSPEND_INPUT'; instruction: InputInstruction }
  | { type: 'SIDE_EFFECT'; instruction: Instruction }
  | { type: 'HALTED' };

export type InteractionType = 'DIALOGUE' | 'CHOICE' | 'PAUSE' | 'INPUT';

export interface VMSnapshot {
  timestamp: number;
  dialogueIndex: number; // Chỉ mục câu thoại
  state: VMState; // Clone sâu (JSON pure)
  interactionType?: InteractionType;
}

export interface RollbackResult {
  success: boolean;
  poppedInteractionType?: InteractionType;
  restoredInteractionType?: InteractionType;
}

export const CURRENT_SAVE_VERSION = 2;

/** Neo vị trí lệnh gọi (CALL hoặc CHOICE action: 'call') trong scene để tái neo callStack khi restore lệch kịch bản */
export interface CallStackAnchor {
  callSiteType: 'CALL' | 'CHOICE';
  callSiteIndex: number;
  offset: number;
}

export interface SaveFileData {
  version: number;
  projectId?: string;
  scriptHash?: string;
  sceneOffset?: number;
  callStackAnchors?: Array<CallStackAnchor | null>;
  backlog?: Array<{ speaker?: string | null; text: string }>;
  dslVersion?: string;
  timestamp: number;
  state: VMState;
  dialogueCounter: number;
}

export type LogChannel = 'all' | 'compiler' | 'player' | 'assets' | 'export';
export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: number;
  channel: LogChannel;
  level: LogLevel;
  message: string;
  source?: string;
  details?: unknown;
}

export interface PlayerLogMessage {
  type: 'PLAYER_LOG';
  log: LogEntry;
}

export type DiagnosticCategory = 'compiler' | 'asset' | 'character' | 'runtime' | 'storage';
export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface EngineDiagnostic {
  id: string;
  timestamp: number;
  category: DiagnosticCategory;
  severity: DiagnosticSeverity;
  message: string;
  code?: string;
  assetKey?: string;
  fileId?: string;
  line?: number;
  col?: number;
  endLine?: number;
  endCol?: number;
  details?: unknown;
  quickFix?: {
    type: 'create_asset' | 'create_character' | 'define_variable' | 'create_expression';
    targetId: string;
    prefillData?: Record<string, unknown>;
  };
}

export interface EngineDiagnosticMessage {
  type: 'ENGINE_DIAGNOSTIC';
  diagnostic: EngineDiagnostic;
}

export interface DiagnosticsClearMessage {
  type: 'DIAGNOSTICS_CLEAR';
}
