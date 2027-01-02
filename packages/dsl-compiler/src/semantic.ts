// ==========================================
// STAGE 4: KIỂM TRA NGỮ NGHĨA (SEMANTIC VALIDATION)
// ==========================================

import {
  SUPPORTED_TRANSITIONS,
  SUPPORTED_EASINGS,
  SUPPORTED_NAMED_POSITIONS,
  type ProgramAST,
  type SceneASTNode,
  type StatementAST,
  type GotoStatement,
  type CallStatement,
  type ChoiceOption,
  type ChoiceStatement,
  type DialogueStatement,
  type IfStatement,
  type WhileStatement,
  type VarDefineStatement,
  type VarAssignStatement,
  type InspectStatement,
  type ShowStatement,
  type BackgroundStatement,
  type SourceLocation,
  type ExpressionAST,
  type AssetCategory,
  type AssetRef,
} from '@vn-engine/shared-types';
import {
  extractScriptReferences,
  type AssetReference,
  type AssetReferenceKind,
} from './references';
import { expectedCategoriesFor, parseAssetId, resolveDefaultSpriteId } from './asset_id';
import { VNS_ERROR_CODES } from './error_formatter';

export interface CompileDiagnostic {
  message: string;
  loc?: SourceLocation;
  code?: string;
  rawMessage?: string;
  severity?: 'error' | 'warning';
  targetId?: string;
  /** Chỉ có ở W_ASSET_MISSING / E_ASSET_WRONG_CATEGORY. */
  assetKind?: AssetReferenceKind;
}

export type CompileError = CompileDiagnostic;
export type CompileWarning = CompileDiagnostic;

export interface SemanticValidationResult {
  errors: CompileDiagnostic[];
  warnings: CompileDiagnostic[];
}

const VALID_TRANSITION_SET = new Set<string>(SUPPORTED_TRANSITIONS);
const VALID_EASING_SET = new Set<string>(SUPPORTED_EASINGS);
const VALID_POSITION_SET = new Set<string>(SUPPORTED_NAMED_POSITIONS);

const CONTROL_TAG_PATTERN = /^(pause|wait)\s*:|^(speed)\s*:|^(color)\s*:|^\s*\/color\s*$/i;
const KNOWN_FILTERS = new Set(['comma', 'upper', 'lower', 'capitalize', 'round']);
const RESERVED_VARIABLE_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Tạo lỗi ngữ nghĩa thống nhất khi kịch bản dùng tên biến bị cấm của JavaScript.
 */
function createReservedVarError(name: string, loc: SourceLocation | undefined): CompileError {
  return {
    code: VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME,
    message: `Variable name "${name}" is reserved because it is a special JavaScript property name. Please rename it.`,
    loc,
    targetId: name,
  };
}

function checkInterpolatedVariables(
  text: string,
  globals: Set<string>,
  sceneLocals: Set<string>,
  sceneName: string,
  loc: SourceLocation | undefined,
  errors: CompileError[],
) {
  if (!text || (!text.includes('{') && !text.includes('\\{'))) return;

  // Bảo vệ ký hiệu escape \{ và \}
  const workingText = text.replace(/\\\{/g, '').replace(/\\\}/g, '');

  const matches = workingText.matchAll(/\{([^{}]+)\}/g);
  for (const m of matches) {
    const inner = (m[1] ?? '').trim();

    // Bỏ qua các thẻ điều khiển nhịp Typewriter
    if (CONTROL_TAG_PATTERN.test(inner)) {
      continue;
    }

    // Tách fallback ?? nếu có
    let expr = inner;
    const fallbackIdx = expr.indexOf('??');
    if (fallbackIdx !== -1) {
      expr = expr.slice(0, fallbackIdx).trim();
    }

    // Tách filter : nếu có
    const colonIdx = expr.lastIndexOf(':');
    if (colonIdx !== -1) {
      const potFilter = expr
        .slice(colonIdx + 1)
        .trim()
        .toLowerCase();
      if (KNOWN_FILTERS.has(potFilter)) {
        expr = expr.slice(0, colonIdx).trim();
      }
    }

    // Trích xuất các identifier từ biểu thức expr
    const identifiers = expr.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g);
    if (identifiers) {
      for (const id of identifiers) {
        if (['true', 'false', 'null', 'undefined', 'has_item', 'get_script_result'].includes(id)) {
          continue;
        }
        if (RESERVED_VARIABLE_NAMES.has(id)) {
          errors.push(createReservedVarError(id, loc));
        } else if (!globals.has(id) && !sceneLocals.has(id)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR,
            message: `Variable '${id}' in string interpolation "${m[0]}" has not been defined in scene '${sceneName}'.`,
            loc,
            targetId: id,
          });
        }
      }
    }
  }
}

const ALLOWED_EXPR_FUNCTIONS = new Set(['has_item', 'get_script_result']);
const BUILTIN_EXPR_IDENTIFIERS = new Set(['true', 'false', 'null', 'undefined']);

function validateExpressionAST(
  expr: ExpressionAST | undefined,
  globals: Set<string>,
  sceneLocals: Set<string>,
  sceneName: string,
  loc: SourceLocation | undefined,
  errors: CompileError[],
) {
  if (!expr) return;

  switch (expr.type) {
    case 'Identifier': {
      if (!BUILTIN_EXPR_IDENTIFIERS.has(expr.name)) {
        if (RESERVED_VARIABLE_NAMES.has(expr.name)) {
          errors.push(createReservedVarError(expr.name, loc));
        } else if (!globals.has(expr.name) && !sceneLocals.has(expr.name)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR,
            message: `Variable '${expr.name}' in expression has not been defined in scene '${sceneName}'.`,
            loc,
            targetId: expr.name,
          });
        }
      }
      break;
    }
    case 'BinaryExpression': {
      validateExpressionAST(expr.left, globals, sceneLocals, sceneName, loc, errors);
      validateExpressionAST(expr.right, globals, sceneLocals, sceneName, loc, errors);
      break;
    }
    case 'UnaryExpression': {
      validateExpressionAST(expr.argument, globals, sceneLocals, sceneName, loc, errors);
      break;
    }
    case 'CallExpression': {
      if (!ALLOWED_EXPR_FUNCTIONS.has(expr.callee.name)) {
        errors.push({
          message: `Unknown function '${expr.callee.name}' called in expression. Allowed functions: ${Array.from(ALLOWED_EXPR_FUNCTIONS).join(', ')}.`,
          loc,
        });
      }
      for (const arg of expr.arguments) {
        validateExpressionAST(arg, globals, sceneLocals, sceneName, loc, errors);
      }
      break;
    }
    case 'Literal': {
      break;
    }
  }
}

export function buildGlobalVariableSet(ast: ProgramAST): Set<string> {
  const globals = new Set<string>();
  if (ast.topLevelStatements) {
    for (const stmt of ast.topLevelStatements) {
      if (stmt.type === 'VarDefineStatement') {
        const variable = (stmt as VarDefineStatement).variable;
        if (!RESERVED_VARIABLE_NAMES.has(variable)) {
          globals.add(variable);
        }
      }
    }
  }
  return globals;
}

/**
 * Thu thập tất cả các SceneASTNode lồng bên trong danh sách câu lệnh (kể cả trong if, while, inspect)
 */
function collectSubScenes(statements: StatementAST[]): SceneASTNode[] {
  const result: SceneASTNode[] = [];
  for (const stmt of statements) {
    if ((stmt as unknown as { type: string }).type === 'Scene') {
      result.push(stmt as unknown as SceneASTNode);
    } else if (stmt.type === 'IfStatement') {
      const ifStmt = stmt as IfStatement;
      result.push(...collectSubScenes(ifStmt.consequent));
      if (Array.isArray(ifStmt.alternate)) {
        result.push(...collectSubScenes(ifStmt.alternate));
      } else if (ifStmt.alternate) {
        result.push(...collectSubScenes([ifStmt.alternate]));
      }
    } else if (stmt.type === 'WhileStatement') {
      const wh = stmt as WhileStatement;
      result.push(...collectSubScenes(wh.body));
    } else if (stmt.type === 'InspectStatement') {
      const ins = stmt as InspectStatement;
      if (ins.body) {
        result.push(...collectSubScenes(ins.body));
      }
    }
  }
  return result;
}

/**
 * Đệ quy kiểm tra các sub-scene bị lồng sâu hơn 1 cấp bên trong một local scene (ADR-015)
 */
function checkNestedSubScenes(parentSub: SceneASTNode, errors: CompileError[]) {
  const nestedScenes = collectSubScenes(parentSub.body);
  for (const nested of nestedScenes) {
    errors.push({
      message: `Local scene "${nested.name}" cannot be nested inside another local scene "${parentSub.name}". Sub-scenes are strictly limited to 1 level`,
      loc: nested.loc,
    });
    checkNestedSubScenes(nested, errors);
  }
}

/**
 * Kiểm tra tính hợp lệ của cấu trúc phân cấp Scene & Sub-scene (ADR-015: giới hạn tối đa 1 cấp lồng)
 * Áp dụng trên AST thô (raw AST) trước khi Merge Pass phẳng hóa.
 */
export function validateSceneStructure(ast: ProgramAST): CompileError[] {
  const errors: CompileError[] = [];

  for (const scene of ast.scenes) {
    // Không cho phép khai báo local scene bắt đầu bằng dấu '.' ở top-level
    if (scene.name.startsWith('.')) {
      errors.push({
        message: `Local scene "${scene.name}" cannot be declared at top-level. Sub-scenes must be nested inside a global scene.`,
        loc: scene.loc,
      });
    } else if (scene.name.includes('.')) {
      errors.push({
        message: `Global scene "${scene.name}" cannot contain '.' in its name. Dots are reserved for sub-scenes.`,
        loc: scene.loc,
      });
    }

    // Quét các câu lệnh trong scene.body
    for (const stmt of scene.body) {
      if ((stmt as unknown as { type: string }).type === 'Scene') {
        const sub = stmt as unknown as SceneASTNode;
        checkNestedSubScenes(sub, errors);
      } else {
        const blockSubScenes = collectSubScenes([stmt]);
        for (const nestedInBlock of blockSubScenes) {
          errors.push({
            message: `Local scene "${nestedInBlock.name}" cannot be declared inside a block. Sub-scenes must be declared directly in the scene body.`,
            loc: nestedInBlock.loc,
          });
          checkNestedSubScenes(nestedInBlock, errors);
        }
      }
    }
  }

  return errors;
}

export interface SemanticOptions {
  assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
}

/** Trả về tên lệnh như tác giả viết để hiển thị trong cảnh báo thiếu asset. */
function formatMissingAssetCommand(ref: AssetReference): string {
  switch (ref.kind) {
    case 'background':
      return 'background';
    case 'sprite':
      return 'show';
    case 'sprite-name':
      return 'hide';
    case 'inspect':
      return 'inspect';
    case 'intro':
      return 'intro';
    case 'play-music':
      return `play ${ref.channel ?? 'music'}`;
    case 'play-sound':
      return `play ${ref.channel ?? 'sound'}`;
    case 'play-voice':
      return `play ${ref.channel ?? 'voice'}`;
    case 'play-other':
      return ref.channel ? `play ${ref.channel}` : 'play';
  }
}

function createMissingAssetDiagnostic(ref: AssetReference): CompileDiagnostic {
  return {
    code: VNS_ERROR_CODES.W_ASSET_MISSING,
    severity: 'warning',
    message: `Missing asset '${ref.assetId}' for '${formatMissingAssetCommand(ref)}'.`,
    loc: ref.loc,
    targetId: ref.assetId,
    assetKind: ref.kind,
  };
}

function createWrongCategoryDiagnostic(
  ref: AssetReference,
  actualCategory: AssetCategory,
  expectedCategories: readonly AssetCategory[],
): CompileDiagnostic {
  return {
    code: VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY,
    severity: 'error',
    message: `'${actualCategory}' asset '${ref.assetId}' cannot be used here; expected: ${expectedCategories.join(', ')}.`,
    loc: ref.loc,
    targetId: ref.assetId,
    assetKind: ref.kind,
  };
}

function validateAssetReferences(
  ast: ProgramAST,
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  errors: CompileDiagnostic[],
  warnings: CompileDiagnostic[],
): void {
  const assetCategories = new Map<string, AssetCategory>();
  const spriteNames = new Set<string>();
  for (const asset of assets) {
    assetCategories.set(asset.id, asset.category);
    if (asset.category === 'sprite') {
      spriteNames.add(parseAssetId(asset.id).sprite);
    }
  }

  for (const ref of extractScriptReferences(ast).assets) {
    if (ref.kind === 'sprite') {
      const { sprite, variant } = parseAssetId(ref.assetId);
      if (variant === undefined || variant === 'default') {
        if (resolveDefaultSpriteId(sprite, assets) !== null) {
          continue;
        }
        const actualCategory = assetCategories.get(ref.assetId);
        if (actualCategory !== undefined && actualCategory !== 'sprite') {
          errors.push(createWrongCategoryDiagnostic(ref, actualCategory, ['sprite']));
        } else {
          warnings.push(createMissingAssetDiagnostic(ref));
        }
        continue;
      }

      const actualCategory = assetCategories.get(ref.assetId);
      if (actualCategory === undefined) {
        warnings.push(createMissingAssetDiagnostic(ref));
      } else if (actualCategory !== 'sprite') {
        errors.push(createWrongCategoryDiagnostic(ref, actualCategory, ['sprite']));
      }
      continue;
    }

    if (ref.kind === 'sprite-name') {
      if (!spriteNames.has(ref.assetId)) {
        warnings.push(createMissingAssetDiagnostic(ref));
      }
      continue;
    }

    const actualCategory = assetCategories.get(ref.assetId);
    if (actualCategory === undefined) {
      warnings.push(createMissingAssetDiagnostic(ref));
      continue;
    }
    const expected = expectedCategoriesFor(ref.kind);
    if (expected !== null && !expected.includes(actualCategory)) {
      errors.push(createWrongCategoryDiagnostic(ref, actualCategory, expected));
    }
  }
}

const OPPOSITE_BINARY_OPERATORS = new Map<string, string>([
  ['==', '!='],
  ['!=', '=='],
  ['>', '<='],
  ['<=', '>'],
  ['<', '>='],
  ['>=', '<'],
]);

/** So sánh hai ExpressionAST theo cấu trúc, bỏ qua trường `raw` của Literal. */
function expressionsEqual(a: ExpressionAST, b: ExpressionAST): boolean {
  if (a.type !== b.type) {
    return false;
  }
  switch (a.type) {
    case 'Literal':
      return b.type === 'Literal' && a.value === b.value;
    case 'Identifier':
      return b.type === 'Identifier' && a.name === b.name;
    case 'BinaryExpression':
      return (
        b.type === 'BinaryExpression' &&
        a.operator === b.operator &&
        expressionsEqual(a.left, b.left) &&
        expressionsEqual(a.right, b.right)
      );
    case 'UnaryExpression':
      return (
        b.type === 'UnaryExpression' &&
        a.operator === b.operator &&
        a.prefix === b.prefix &&
        expressionsEqual(a.argument, b.argument)
      );
    case 'CallExpression': {
      if (b.type !== 'CallExpression') {
        return false;
      }
      if (!expressionsEqual(a.callee, b.callee) || a.arguments.length !== b.arguments.length) {
        return false;
      }
      return a.arguments.every((arg, index) => {
        const other = b.arguments[index];
        return other !== undefined && expressionsEqual(arg, other);
      });
    }
  }
}

/** Kiểm tra hai điều kiện có trái ngược rõ ràng (x / !x hoặc cặp toán tử so sánh ngược). */
function areOppositeConditions(a: ExpressionAST, b: ExpressionAST): boolean {
  if (a.type === 'UnaryExpression' && a.operator === '!' && expressionsEqual(a.argument, b)) {
    return true;
  }
  if (b.type === 'UnaryExpression' && b.operator === '!' && expressionsEqual(b.argument, a)) {
    return true;
  }
  if (a.type === 'BinaryExpression' && b.type === 'BinaryExpression') {
    return (
      OPPOSITE_BINARY_OPERATORS.get(a.operator) === b.operator &&
      expressionsEqual(a.left, b.left) &&
      expressionsEqual(a.right, b.right)
    );
  }
  return false;
}

/** Kiểm tra mọi lựa chọn của choice đều có điều kiện và không bảo đảm có lựa chọn mở. */
function isChoiceAllConditional(choices: ReadonlyArray<ChoiceOption>): boolean {
  if (choices.length === 0) {
    return false;
  }
  const conditions: ExpressionAST[] = [];
  for (const opt of choices) {
    if (!opt.condition) {
      return false;
    }
    if (opt.condition.type === 'Literal' && opt.condition.value === true) {
      return false;
    }
    conditions.push(opt.condition);
  }
  for (let i = 0; i < conditions.length; i++) {
    const left = conditions[i];
    if (!left) continue;
    for (let j = i + 1; j < conditions.length; j++) {
      const right = conditions[j];
      if (right && areOppositeConditions(left, right)) {
        return false;
      }
    }
  }
  return true;
}

export function validateSemantics(
  ast: ProgramAST,
  options?: SemanticOptions,
): SemanticValidationResult {
  const errors: CompileDiagnostic[] = [];
  const warnings: CompileDiagnostic[] = [];
  const definedSceneNames = new Set<string>();

  // 1. Kiểm tra biến Global ở top-level
  const globals = new Set<string>();
  if (ast.topLevelStatements) {
    for (const stmt of ast.topLevelStatements) {
      if (stmt.type === 'VarDefineStatement') {
        const def = stmt as VarDefineStatement;
        const isReserved = RESERVED_VARIABLE_NAMES.has(def.variable);
        if (isReserved) {
          errors.push(createReservedVarError(def.variable, def.loc));
        } else if (globals.has(def.variable)) {
          errors.push({
            message: `Global variable "${def.variable}" is defined multiple times at top-level.`,
            loc: def.loc,
          });
        }
        validateExpressionAST(def.value, globals, new Set<string>(), 'top-level', def.loc, errors);
        if (!isReserved) {
          globals.add(def.variable);
        }
      }
    }
  }

  // 2. Kiểm tra trùng lặp tên Scene
  for (const scene of ast.scenes) {
    if (definedSceneNames.has(scene.name)) {
      errors.push({
        message: `Scene name "${scene.name}" is defined multiple times.`,
        loc: scene.loc,
      });
    }
    definedSceneNames.add(scene.name);
  }

  // 3. Hàm đệ quy kiểm tra tham chiếu targetScene và phạm vi biến
  function checkStatements(
    sceneName: string,
    statements: StatementAST[],
    sceneLocals: Set<string>,
  ) {
    for (const stmt of statements) {
      if (stmt.type === 'DialogueStatement') {
        const diag = stmt as DialogueStatement;
        checkInterpolatedVariables(diag.text, globals, sceneLocals, sceneName, diag.loc, errors);
        if (diag.speaker) {
          checkInterpolatedVariables(
            diag.speaker,
            globals,
            sceneLocals,
            sceneName,
            diag.loc,
            errors,
          );
        }
      } else if (stmt.type === 'GotoStatement') {
        const gt = stmt as GotoStatement;
        if (!definedSceneNames.has(gt.targetScene)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_DANGLING_SCENE,
            message: `Target of goto "${gt.targetScene}" does not exist in script.`,
            loc: gt.loc,
          });
        }
      } else if (stmt.type === 'CallStatement') {
        const cl = stmt as CallStatement;
        if (!definedSceneNames.has(cl.targetScene)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_DANGLING_SCENE,
            message: `Target of call "${cl.targetScene}" does not exist in script.`,
            loc: cl.loc,
          });
        }
      } else if (stmt.type === 'ChoiceStatement') {
        const ch = stmt as ChoiceStatement;
        if (isChoiceAllConditional(ch.choices)) {
          warnings.push({
            code: VNS_ERROR_CODES.W_CHOICE_ALL_CONDITIONAL,
            severity: 'warning',
            message:
              "Every option in this choice has a condition. If none is met, the reader cannot continue. Add an option outside 'if'.",
            loc: ch.loc,
          });
        }
        for (const opt of ch.choices) {
          checkInterpolatedVariables(opt.text, globals, sceneLocals, sceneName, opt.loc, errors);
          if (opt.condition) {
            validateExpressionAST(opt.condition, globals, sceneLocals, sceneName, opt.loc, errors);
          }
          if (!definedSceneNames.has(opt.targetScene)) {
            errors.push({
              code: VNS_ERROR_CODES.ERR_SEMANTIC_DANGLING_SCENE,
              message: `Choice "${opt.text}" points to non-existent scene: "${opt.targetScene}".`,
              loc: opt.loc,
            });
          }
        }
      } else if (stmt.type === 'VarDefineStatement') {
        const def = stmt as VarDefineStatement;
        validateExpressionAST(def.value, globals, sceneLocals, sceneName, def.loc, errors);
        if (RESERVED_VARIABLE_NAMES.has(def.variable)) {
          errors.push(createReservedVarError(def.variable, def.loc));
        } else if (globals.has(def.variable)) {
          errors.push({
            message: `Variable '${def.variable}' is already declared as global (at top-level). Cannot reuse '${def.variable}' as a local variable in scene '${sceneName}'.`,
            loc: def.loc,
          });
        } else if (sceneLocals.has(def.variable)) {
          errors.push({
            message: `Local variable '${def.variable}' is defined multiple times in scene '${sceneName}'.`,
            loc: def.loc,
          });
        } else {
          sceneLocals.add(def.variable);
        }
      } else if (stmt.type === 'VarAssignStatement') {
        const va = stmt as VarAssignStatement;
        validateExpressionAST(va.value, globals, sceneLocals, sceneName, va.loc, errors);
        if (RESERVED_VARIABLE_NAMES.has(va.variable)) {
          errors.push(createReservedVarError(va.variable, va.loc));
        } else if (!globals.has(va.variable) && !sceneLocals.has(va.variable)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR,
            message: `Variable '${va.variable}' must be declared before assignment in scene '${sceneName}'. Please use 'define ${va.variable} = ...' first.`,
            loc: va.loc,
            targetId: va.variable,
          });
        }
      } else if (stmt.type === 'InputStatement') {
        if (RESERVED_VARIABLE_NAMES.has(stmt.variable)) {
          errors.push(createReservedVarError(stmt.variable, stmt.loc));
        } else if (!globals.has(stmt.variable) && !sceneLocals.has(stmt.variable)) {
          errors.push({
            code: VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR,
            message: `Variable '${stmt.variable}' must be declared before input in scene '${sceneName}'. Please use 'define ${stmt.variable} = ...' first.`,
            loc: stmt.loc,
            targetId: stmt.variable,
          });
        }
        checkInterpolatedVariables(stmt.prompt, globals, sceneLocals, sceneName, stmt.loc, errors);
      } else if (stmt.type === 'IfStatement') {
        const ifStmt = stmt as IfStatement;
        validateExpressionAST(
          ifStmt.condition,
          globals,
          sceneLocals,
          sceneName,
          ifStmt.loc,
          errors,
        );
        checkStatements(sceneName, ifStmt.consequent, sceneLocals);
        if (Array.isArray(ifStmt.alternate)) {
          checkStatements(sceneName, ifStmt.alternate, sceneLocals);
        } else if (ifStmt.alternate) {
          checkStatements(sceneName, [ifStmt.alternate], sceneLocals);
        }
      } else if (stmt.type === 'WhileStatement') {
        const wh = stmt as WhileStatement;
        validateExpressionAST(wh.condition, globals, sceneLocals, sceneName, wh.loc, errors);
        checkStatements(sceneName, wh.body, sceneLocals);
      } else if (stmt.type === 'InspectStatement') {
        const ins = stmt as InspectStatement;
        if (ins.title) {
          checkInterpolatedVariables(ins.title, globals, sceneLocals, sceneName, ins.loc, errors);
        }
        if (ins.body) {
          checkStatements(sceneName, ins.body, sceneLocals);
        }
      } else if (stmt.type === 'ShowStatement') {
        const showStmt = stmt as ShowStatement;
        const targetId = showStmt.targetId || 'sprite';
        if (showStmt.position && (showStmt.x !== undefined || showStmt.y !== undefined)) {
          errors.push({
            message: `In show statement '${targetId}', cannot use both 'position' and 'x'/'y' coordinates simultaneously.`,
            loc: showStmt.loc,
          });
        }
        if (
          typeof showStmt.position === 'string' &&
          !VALID_POSITION_SET.has(showStmt.position.toLowerCase())
        ) {
          errors.push({
            message: `In show statement '${targetId}', unknown position "${showStmt.position}". Supported positions: ${SUPPORTED_NAMED_POSITIONS.join(', ')}.`,
            loc: showStmt.loc,
          });
        }
        if (showStmt.transition && !VALID_TRANSITION_SET.has(showStmt.transition.toLowerCase())) {
          errors.push({
            message: `In show statement '${targetId}', unknown transition "${showStmt.transition}". Supported transitions: ${SUPPORTED_TRANSITIONS.join(', ')}.`,
            loc: showStmt.loc,
          });
        }
        if (showStmt.easing && !VALID_EASING_SET.has(showStmt.easing.toLowerCase())) {
          errors.push({
            message: `In show statement '${targetId}', unknown easing "${showStmt.easing}". Supported easings: ${SUPPORTED_EASINGS.join(', ')}.`,
            loc: showStmt.loc,
          });
        }
      } else if (stmt.type === 'BackgroundStatement') {
        const bgStmt = stmt as BackgroundStatement;
        if (bgStmt.transition && !VALID_TRANSITION_SET.has(bgStmt.transition.toLowerCase())) {
          errors.push({
            message: `In background statement '${bgStmt.assetId}', unknown transition "${bgStmt.transition}". Supported transitions: ${SUPPORTED_TRANSITIONS.join(', ')}.`,
            loc: bgStmt.loc,
          });
        }
        if (bgStmt.easing && !VALID_EASING_SET.has(bgStmt.easing.toLowerCase())) {
          errors.push({
            message: `In background statement '${bgStmt.assetId}', unknown easing "${bgStmt.easing}". Supported easings: ${SUPPORTED_EASINGS.join(', ')}.`,
            loc: bgStmt.loc,
          });
        }
      }
    }
  }

  for (const scene of ast.scenes) {
    const sceneLocals = new Set<string>();
    checkStatements(scene.name, scene.body, sceneLocals);
  }

  if (options?.assets !== undefined) {
    validateAssetReferences(ast, options.assets, errors, warnings);
  }

  return { errors, warnings };
}
