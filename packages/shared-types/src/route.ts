// ==========================================
// BỘ TÌM ĐƯỜNG TRÊN BYTECODE (ROUTE GUIDE)
// ==========================================

/** Một frame trên call stack, theo góc nhìn của bộ tìm đường. */
export interface RouteCallFrame {
  /** Chỉ số lệnh sẽ chạy tiếp khi quay về (CallFrame.ip của VM). */
  returnIndex: number;
  /** Scene được gọi bằng lệnh CALL; không có với lựa chọn dạng call (khớp VM). */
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
