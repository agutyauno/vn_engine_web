import type { SourceLocation } from './common';

// ==========================================
// BỘ TÌM ĐƯỜNG TRÊN BYTECODE (ROUTE GUIDE)
// ==========================================

/** Một frame trên call stack, theo góc nhìn của bộ tìm đường. */
export interface RouteCallFrame {
  /** Chỉ số lệnh sẽ chạy tiếp khi quay về (CallFrame.ip của VM). */
  returnIndex: number;
  /** Scene được gọi bằng lệnh CALL hoặc lựa chọn dạng call. */
  targetScene?: string;
}

/** Vị trí đang xét: chỉ số lệnh sẽ chạy tiếp và call stack (đáy → đỉnh). */
export interface RoutePosition {
  instructionIndex: number;
  callStack: ReadonlyArray<RouteCallFrame>;
}

/** Bộ tìm đường cho một chương trình và một lệnh đích cố định. */
export interface RouteGuide {
  readonly targetIndex: number;
  /** Số điểm rẽ tối thiểu để từ `position` tới lệnh đích; null nếu không có đường. */
  distance(position: RoutePosition): number | null;
}

// ==========================================
// ĐỒ THỊ DẠNG SCENE (ROUTE MAP)
// ==========================================

/** Loại cạnh trên Route Map. */
export type RouteMapEdgeKind = 'goto' | 'if' | 'call' | 'return' | 'choice' | 'next';

/** Một nút (scene) trên Route Map. */
export interface RouteMapNode {
  /** Tên scene đầy đủ (ví dụ `main.sub`). */
  name: string;
  /** Tên hiển thị: `.sub` với sub-scene, ngược lại bằng `name`. */
  displayName: string;
  fileId: string;
  line: number;
  /** Chỉ số lệnh SCENE trong bytecode. */
  sceneIndex: number;
  isEntry: boolean;
  /** Có lệnh `end` (HALT) tới được trong scene. */
  hasEnd: boolean;
  /** Tới được từ entry qua các cạnh. */
  reachable: boolean;
}

/** Một cạnh trên Route Map. */
export interface RouteMapEdge {
  /** Khoá ổn định qua các lần biên dịch: `${from}|${kind}|${to}|${n}`. */
  id: string;
  from: string;
  to: string;
  kind: RouteMapEdgeKind;
  /** Có ở `choice` (nội dung lựa chọn), `if` (`if <điều kiện>` hoặc `else`) và `return` có `callees`. */
  label?: string;
  /**
   * Chỉ có với `return`: các scene được `to` gọi mà quay về qua `from` (tên đầy đủ, thứ tự lời gọi).
   * Không có nghĩa là chỉ gồm chính `from`.
   */
  callees?: string[];
  /** 1 với choice và cạnh nằm trong nhánh if/else hoặc thân while, ngược lại 0. */
  branchCost: 0 | 1;
  /** Chỉ số lệnh nguồn: GOTO, CALL, CHOICE, SCENE_END; với `return` là lời gọi đầu tiên trong `to` tới một scene trong danh sách. */
  sourceIndex: number;
  /** Chỉ có với `choice`. */
  optionIndex?: number;
  /** Chỉ có với `choice`: lựa chọn dạng `goto` hay `call`. */
  action?: 'goto' | 'call';
  /** false với `return`. */
  pinnable: boolean;
  loc?: SourceLocation;
}

/** Đồ thị dạng scene dựng từ bytecode. */
export interface RouteMap {
  /** Scene bắt đầu đã phân giải; null khi chương trình không có SCENE. */
  entryScene: string | null;
  nodes: RouteMapNode[];
  edges: RouteMapEdge[];
}

/** Điểm dừng của một lượt chạy có dẫn đường. */
export interface RouteWaypoint {
  /** Chỉ số lệnh SCENE, CHOICE, GOTO, CALL hoặc SCENE_END. */
  instructionIndex: number;
  /** Bắt buộc với CHOICE, cấm với lệnh khác. */
  optionIndex?: number;
}
