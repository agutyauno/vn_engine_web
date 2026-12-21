// ==========================================
// BỘ GIẢI ĐIỀU KIỆN ĐƠN GIẢN (CONDITION SOLVER)
// ==========================================

import type { ExpressionAST } from '@vn-engine/shared-types';
import { SandboxEvaluator, isForbiddenVariableName } from './evaluator';

export interface ConditionAssignment {
  name: string;
  value: string | number | boolean;
}

type EvalContext = Record<string, string | number | boolean>;

type ComparisonOp = '==' | '!=' | '>' | '>=' | '<' | '<=';

const FLIPPED_OPERATOR: Record<ComparisonOp, ComparisonOp> = {
  '==': '==',
  '!=': '!=',
  '>': '<',
  '>=': '<=',
  '<': '>',
  '<=': '>=',
};

const NEGATED_OPERATOR: Record<ComparisonOp, ComparisonOp> = {
  '==': '!=',
  '!=': '==',
  '>': '<=',
  '>=': '<',
  '<': '>=',
  '<=': '>',
};

function normalizeComparisonOp(operator: string): ComparisonOp | null {
  switch (operator) {
    case '==':
    case '===':
      return '==';
    case '!=':
    case '!==':
      return '!=';
    case '>':
    case '>=':
    case '<':
    case '<=':
      return operator;
    default:
      return null;
  }
}

/**
 * Trích xuất hằng hợp lệ từ AST: `Literal` (khác `null`) hoặc `UnaryExpression` `-`/`+` bọc `Literal` số.
 */
function extractConstant(node: ExpressionAST): string | number | boolean | null {
  if (node.type === 'Literal') {
    return node.value === null ? null : node.value;
  }
  if (
    node.type === 'UnaryExpression' &&
    (node.operator === '-' || node.operator === '+') &&
    node.argument.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    const num = node.operator === '-' ? -node.argument.value : +node.argument.value;
    return num === 0 ? 0 : num;
  }
  return null;
}

/**
 * Tạo bản sao context mới đã áp danh sách gán (không sửa context gốc).
 */
function applyAssignmentsToContext(
  context: Readonly<EvalContext>,
  assignments: readonly ConditionAssignment[],
): EvalContext {
  const next: EvalContext = { ...context };
  for (const { name, value } of assignments) {
    next[name] = value;
  }
  return next;
}

/**
 * Gộp hai danh sách gán theo thứ tự; gán sau thay thế gán trước cho cùng tên biến.
 */
function mergeAssignments(
  first: readonly ConditionAssignment[],
  second: readonly ConditionAssignment[],
): ConditionAssignment[] {
  const byName = new Map<string, string | number | boolean>();
  for (const item of first) {
    byName.set(item.name, item.value);
  }
  for (const item of second) {
    byName.set(item.name, item.value);
  }
  const merged: ConditionAssignment[] = [];
  for (const [name, value] of byName.entries()) {
    merged.push({ name, value });
  }
  return merged;
}

/**
 * Đánh giá biểu thức an toàn qua `SandboxEvaluator`; trả về `null` nếu ném lỗi runtime.
 */
function tryEvaluateBoolean(
  expr: ExpressionAST,
  context: Readonly<EvalContext>,
  evaluator: SandboxEvaluator,
): boolean | null {
  try {
    return Boolean(evaluator.evaluate(expr, { ...context }));
  } catch {
    return null;
  }
}

/**
 * Giải phép so sánh đơn giản giữa một biến (`Identifier`) và một hằng (`extractConstant`).
 */
function solveComparison(
  varName: string,
  op: ComparisonOp,
  constant: string | number | boolean,
  want: boolean,
): ConditionAssignment[] | null {
  if (isForbiddenVariableName(varName)) {
    return null;
  }

  const effectiveOp = want ? op : NEGATED_OPERATOR[op];

  switch (effectiveOp) {
    case '==':
      return [{ name: varName, value: constant }];

    case '!=': {
      if (typeof constant === 'number') {
        return [{ name: varName, value: constant + 1 }];
      }
      if (typeof constant === 'boolean') {
        return [{ name: varName, value: !constant }];
      }
      return [{ name: varName, value: `${constant}_` }];
    }

    case '>':
      return typeof constant === 'number' ? [{ name: varName, value: constant + 1 }] : null;

    case '>=':
      return typeof constant === 'number' ? [{ name: varName, value: constant }] : null;

    case '<':
      return typeof constant === 'number' ? [{ name: varName, value: constant - 1 }] : null;

    case '<=':
      return typeof constant === 'number' ? [{ name: varName, value: constant }] : null;
  }
}

function solveNode(
  expr: ExpressionAST,
  want: boolean,
  context: Readonly<EvalContext>,
  evaluator: SandboxEvaluator,
): ConditionAssignment[] | null {
  // Nếu biểu thức con đã có đúng giá trị mong muốn trên ngữ cảnh hiện tại thì không sinh gán.
  const current = tryEvaluateBoolean(expr, context, evaluator);
  if (current === want) {
    return [];
  }

  let candidate: ConditionAssignment[] | null = null;

  switch (expr.type) {
    case 'Identifier': {
      if (!isForbiddenVariableName(expr.name)) {
        candidate = [{ name: expr.name, value: want }];
      }
      break;
    }

    case 'UnaryExpression': {
      if (expr.operator === '!') {
        candidate = solveNode(expr.argument, !want, context, evaluator);
      }
      break;
    }

    case 'BinaryExpression': {
      if (expr.operator === '&&') {
        if (want) {
          const leftRes = solveNode(expr.left, true, context, evaluator);
          if (leftRes !== null) {
            const midCtx = applyAssignmentsToContext(context, leftRes);
            const rightRes = solveNode(expr.right, true, midCtx, evaluator);
            if (rightRes !== null) {
              candidate = mergeAssignments(leftRes, rightRes);
            }
          }
        } else {
          const leftRes = solveNode(expr.left, false, context, evaluator);
          if (leftRes !== null) {
            candidate = leftRes;
          } else {
            candidate = solveNode(expr.right, false, context, evaluator);
          }
        }
        break;
      }

      if (expr.operator === '||') {
        if (want) {
          const leftRes = solveNode(expr.left, true, context, evaluator);
          if (leftRes !== null) {
            candidate = leftRes;
          } else {
            candidate = solveNode(expr.right, true, context, evaluator);
          }
        } else {
          const leftRes = solveNode(expr.left, false, context, evaluator);
          if (leftRes !== null) {
            const midCtx = applyAssignmentsToContext(context, leftRes);
            const rightRes = solveNode(expr.right, false, midCtx, evaluator);
            if (rightRes !== null) {
              candidate = mergeAssignments(leftRes, rightRes);
            }
          }
        }
        break;
      }

      const op = normalizeComparisonOp(expr.operator);
      if (!op) {
        break;
      }

      if (expr.left.type === 'Identifier') {
        const rightConst = extractConstant(expr.right);
        if (rightConst !== null) {
          candidate = solveComparison(expr.left.name, op, rightConst, want);
        }
      } else if (expr.right.type === 'Identifier') {
        const leftConst = extractConstant(expr.left);
        if (leftConst !== null) {
          candidate = solveComparison(expr.right.name, FLIPPED_OPERATOR[op], leftConst, want);
        }
      }
      break;
    }

    default:
      candidate = null;
  }

  if (candidate === null) {
    return null;
  }

  // Đánh giá lại cả biểu thức sau khi áp gán; khác `want` (ví dụ gán mâu thuẫn) thì trả null.
  const verifiedContext = applyAssignmentsToContext(context, candidate);
  const reEvaluated = tryEvaluateBoolean(expr, verifiedContext, evaluator);
  if (reEvaluated !== want) {
    return null;
  }

  return candidate;
}

/**
 * Trả danh sách gán làm `expr` có giá trị `want`, hoặc `null` nếu không giải được.
 * Không sửa `context` đầu vào.
 */
export function solveCondition(
  expr: ExpressionAST,
  want: boolean,
  context: Readonly<Record<string, string | number | boolean>>,
  evaluator: SandboxEvaluator,
): ConditionAssignment[] | null {
  return solveNode(expr, want, context, evaluator);
}
