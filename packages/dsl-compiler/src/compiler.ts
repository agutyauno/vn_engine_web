// ==========================================
// ĐIỂU PHỐI PIPELINE BIÊN DỊCH (COMPILER PIPELINE ENTRY)
// ==========================================

import type { ILexingError, IRecognitionException, IToken } from 'chevrotain';
import type {
  ScriptFile,
  Instruction,
  ProgramAST,
  SceneASTNode,
  StatementAST,
  AssetRef,
} from '@vn-engine/shared-types';
import { extractScriptReferences, type AssetReference } from './references';
import { VNSLexer } from './lexer';
import { parserInstance } from './parser';
import { VNSAstBuilder } from './ast_builder';
import { runMergePass } from './merge_pass';
import {
  validateSemantics,
  validateSceneStructure,
  type CompileDiagnostic,
  type CompileError,
  type CompileWarning,
} from './semantic';
import { generateBytecode } from './codegen';
import { checkSceneEndings } from './scene_flow';
import {
  formatLexerError,
  formatParserError,
  findUnclosedStringToken,
  formatUnclosedStringError,
  getFiniteTokenLine,
  isOutsideSceneError,
  cleanMessage,
  VNS_ERROR_CODES,
} from './error_formatter';

function appendFilteredSyntaxError(
  fileErrors: CompileError[],
  seenLines: Set<number>,
  formatted: CompileError,
): void {
  const line = formatted.loc?.line;
  if (fileErrors.length === 0 || line === undefined || !seenLines.has(line)) {
    fileErrors.push(formatted);
    if (line !== undefined) {
      seenLines.add(line);
    }
  }
}

function collectLexerErrors(
  lexErrors: ReadonlyArray<ILexingError>,
  fileContent: string,
  fileId: string,
  beforeLine?: number,
): CompileError[] {
  const fileErrors: CompileError[] = [];
  const seenLines = new Set<number>();
  for (const err of lexErrors) {
    if (beforeLine !== undefined) {
      const line = typeof err.line === 'number' && Number.isFinite(err.line) ? err.line : 1;
      if (line >= beforeLine) {
        continue;
      }
    }
    appendFilteredSyntaxError(fileErrors, seenLines, formatLexerError(err, fileContent, fileId));
  }
  return fileErrors;
}

function collectParserErrors(
  parserErrors: ReadonlyArray<IRecognitionException>,
  fileContent: string,
  fileId: string,
  tokens: ReadonlyArray<IToken>,
  beforeLine?: number,
): CompileError[] {
  const fileErrors: CompileError[] = [];
  const seenLines = new Set<number>();
  // Khi có chuỗi nghi thiếu nháy đóng ở dòng Q, bỏ qua nhánh đếm ngoặc vì ngoặc có thể bị nuốt
  const skipUnclosedBrace = beforeLine !== undefined;

  for (let i = 0; i < parserErrors.length; i++) {
    const err = parserErrors[i];
    if (!err) continue;
    if (beforeLine !== undefined && getFiniteTokenLine(err.token) === undefined) {
      continue;
    }
    // Lỗi nhóm a, b (ngoài cảnh) chỉ giữ khi là lỗi cú pháp đầu tiên của file
    if (i > 0 && isOutsideSceneError(err)) {
      continue;
    }
    const formatted = formatParserError(err, fileContent, fileId, tokens, { skipUnclosedBrace });
    // Định dạng trước rồi mới so loc.line: lỗi thiếu thoại đặt ở dòng ':' phía trên token lỗi
    if (beforeLine !== undefined) {
      const locLine = formatted.loc?.line;
      if (locLine === undefined || locLine >= beforeLine) {
        continue;
      }
    }
    appendFilteredSyntaxError(fileErrors, seenLines, formatted);
  }
  return fileErrors;
}

function buildUnclosedStringFileErrors(
  file: ScriptFile,
  unclosedString: IToken,
  tokens: ReadonlyArray<IToken>,
  lexErrors: ReadonlyArray<ILexingError>,
): CompileError[] {
  const qLine =
    typeof unclosedString.startLine === 'number' && Number.isFinite(unclosedString.startLine)
      ? unclosedString.startLine
      : 1;

  let beforeErrors: CompileError[];
  let rawMessage: string;

  if (lexErrors.length > 0) {
    beforeErrors = collectLexerErrors(lexErrors, file.content, file.id, qLine);
    const rawErr =
      lexErrors.find(
        err => typeof err.line === 'number' && Number.isFinite(err.line) && err.line >= qLine,
      ) ?? lexErrors[0];
    rawMessage = rawErr?.message ?? '';

    if (beforeErrors.length === 0) {
      // Không có lỗi lexer trước dòng Q: chạy parser để giữ lỗi cú pháp ở các dòng phía trên
      parserInstance.input = [...tokens];
      parserInstance.program();
      if (parserInstance.errors.length > 0) {
        beforeErrors = collectParserErrors(
          parserInstance.errors,
          file.content,
          file.id,
          tokens,
          qLine,
        );
      }
    }
  } else {
    beforeErrors = collectParserErrors(parserInstance.errors, file.content, file.id, tokens, qLine);
    const rawErr =
      parserInstance.errors.find(err => {
        const line = getFiniteTokenLine(err.token);
        return line === undefined || line >= qLine;
      }) ?? parserInstance.errors[0];
    rawMessage = rawErr?.message ?? '';
  }

  beforeErrors.sort((a, b) => (a.loc?.line ?? 0) - (b.loc?.line ?? 0));
  return [...beforeErrors, formatUnclosedStringError(unclosedString, rawMessage, file.id)];
}

interface CompiledFileResult {
  ast?: ProgramAST;
  partialAst?: ProgramAST;
  errors?: CompileError[];
}

function compileUncachedFile(file: ScriptFile): CompiledFileResult {
  try {
    // Stage 1: Phân tích từ vựng (Lexer)
    const lexResult = VNSLexer.tokenize(file.content);
    if (lexResult.errors.length > 0) {
      const unclosedString = findUnclosedStringToken(file.content, lexResult.tokens);
      if (unclosedString) {
        return {
          errors: buildUnclosedStringFileErrors(
            file,
            unclosedString,
            lexResult.tokens,
            lexResult.errors,
          ),
        };
      }
      return { errors: collectLexerErrors(lexResult.errors, file.content, file.id) };
    }

    // Stage 2: Phân tích cú pháp (Parser)
    parserInstance.input = lexResult.tokens;
    const cst = parserInstance.program();

    if (parserInstance.errors.length > 0) {
      const unclosedString = findUnclosedStringToken(file.content, lexResult.tokens);
      if (unclosedString) {
        return {
          errors: buildUnclosedStringFileErrors(file, unclosedString, lexResult.tokens, []),
        };
      }
      const fileErrors = collectParserErrors(
        parserInstance.errors,
        file.content,
        file.id,
        lexResult.tokens,
      );
      // Thử dựng AST một phần với chế độ tolerant (không ghi vào cache)
      let partialAst: ProgramAST | undefined;
      try {
        partialAst = new VNSAstBuilder(file.id, { tolerant: true }).visit(cst) as ProgramAST;
      } catch {
        // Bỏ qua file nếu dựng AST thất bại ở mức ngoài statement
      }
      return { errors: fileErrors, partialAst };
    }

    // Xây dựng AST cho từng file
    const builder = new VNSAstBuilder(file.id);
    const fileAst = builder.visit(cst) as ProgramAST;
    return { ast: fileAst };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const lineMatch = msg.match(/at line (\d+)/i);
    const line = lineMatch ? parseInt(lineMatch[1]!, 10) : 1;
    return {
      errors: [
        {
          code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
          message: cleanMessage(msg),
          rawMessage: msg,
          loc: {
            fileId: file.id,
            line: Number.isFinite(line) ? line : 1,
            col: 1,
          },
        },
      ],
    };
  }
}

const SAFE_PARTIAL_CODES: ReadonlySet<string> = new Set<string>([
  VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME,
  VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY,
  VNS_ERROR_CODES.W_ASSET_MISSING,
]);

function appendProgramAstParts(
  ast: ProgramAST | undefined,
  allTopLevelStatements: StatementAST[],
  allScenes: SceneASTNode[],
): void {
  if (!ast) return;
  if (ast.topLevelStatements) {
    allTopLevelStatements.push(...ast.topLevelStatements);
  }
  if (ast.scenes) {
    allScenes.push(...ast.scenes);
  }
}

function filterSafePartialDiagnostics(
  diagnostics: ReadonlyArray<CompileDiagnostic>,
): CompileDiagnostic[] {
  return diagnostics.filter(
    d =>
      d.code !== undefined &&
      SAFE_PARTIAL_CODES.has(d.code) &&
      typeof d.targetId === 'string' &&
      d.targetId.length > 0,
  );
}

export interface CompilerOptions {
  assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
  /** Phân giải tên scene entry từ bytecode (vì entry của project có thể là tên file). */
  resolveEntryScene?: (program: Instruction[]) => string | undefined;
  /** Bật thì scene có thể chạy hết mà không có goto/end/return là lỗi biên dịch. */
  requireExplicitSceneEndings?: boolean;
}

export interface CompileResult {
  success: boolean;
  program?: Instruction[];
  ast?: ProgramAST;
  errors?: CompileError[];
  warnings?: CompileWarning[];
  bytecodeChecksum?: string;
  /** Có giá trị mỗi khi có `ast`. */
  assetReferences?: AssetReference[];
}

/**
 * Hàm băm 64-bit tiền tố độ dài nhanh không phụ thuộc crypto / Node.js
 * Sử dụng Murmur3-like 64-bit mix với 2 bộ tích lũy 32-bit độc lập.
 */
export function computeFastHash64(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c64e6d;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${str.length}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export class Compiler {
  private fileCache = new Map<string, { hash: string; ast: ProgramAST }>();

  public getCacheSize(): number {
    return this.fileCache.size;
  }

  public clearCache(): void {
    this.fileCache.clear();
  }

  public compile(files: ScriptFile[], options?: CompilerOptions): CompileResult {
    const errors: CompileError[] = [];
    const allTopLevelStatements: StatementAST[] = [];
    const allScenes: SceneASTNode[] = [];

    // Dọn dẹp tệp đã bị xóa khỏi cache (Garbage collection)
    const currentFileIds = new Set(files.map(f => f.id));
    for (const cachedId of this.fileCache.keys()) {
      if (!currentFileIds.has(cachedId)) {
        this.fileCache.delete(cachedId);
      }
    }

    // Sắp xếp các file theo thứ tự order
    const sortedFiles = [...files].sort((a, b) => a.order - b.order);

    for (const file of sortedFiles) {
      const fileHash = computeFastHash64(file.content);
      const cached = this.fileCache.get(file.id);

      if (cached && cached.hash === fileHash) {
        appendProgramAstParts(cached.ast, allTopLevelStatements, allScenes);
        continue;
      }

      // Xóa cache cũ nếu nội dung thay đổi hoặc parse lại
      this.fileCache.delete(file.id);

      const fileResult = compileUncachedFile(file);
      if (fileResult.errors && fileResult.errors.length > 0) {
        errors.push(...fileResult.errors);
        appendProgramAstParts(fileResult.partialAst, allTopLevelStatements, allScenes);
        continue;
      }
      if (fileResult.ast) {
        this.fileCache.set(file.id, { hash: fileHash, ast: fileResult.ast });
        appendProgramAstParts(fileResult.ast, allTopLevelStatements, allScenes);
      }
    }

    if (errors.length > 0) {
      try {
        const partialAst: ProgramAST = {
          type: 'Program',
          topLevelStatements: allTopLevelStatements.length > 0 ? allTopLevelStatements : undefined,
          scenes: allScenes,
        };

        // Cấu trúc AST recovery không đáng tin: có lỗi cấu trúc thì bỏ qua bước ngữ nghĩa
        if (validateSceneStructure(partialAst).length > 0) {
          return { success: false, errors };
        }

        const mergedPartialAst = runMergePass(partialAst);
        const { errors: semanticErrors, warnings: semanticWarnings } = validateSemantics(
          mergedPartialAst,
          options,
        );
        const safeErrors = filterSafePartialDiagnostics(semanticErrors);
        const safeWarnings = filterSafePartialDiagnostics(semanticWarnings);

        return {
          success: false,
          errors: safeErrors.length > 0 ? [...errors, ...safeErrors] : errors,
          ...(safeWarnings.length > 0 ? { warnings: safeWarnings } : {}),
        };
      } catch {
        return { success: false, errors };
      }
    }

    try {
      const rawAst: ProgramAST = {
        type: 'Program',
        topLevelStatements: allTopLevelStatements.length > 0 ? allTopLevelStatements : undefined,
        scenes: allScenes,
      };

      // Stage 3.5: Kiểm tra cấu trúc phân cấp Scene & Sub-scene (ADR-015: giới hạn 1 cấp)
      const structureErrors = validateSceneStructure(rawAst);
      if (structureErrors.length > 0) {
        return {
          success: false,
          ast: rawAst,
          errors: structureErrors,
          assetReferences: extractScriptReferences(rawAst).assets,
        };
      }

      // Stage 0 Merge Pass: Phẳng hóa local sub-scenes và kế thừa UI
      const mergedAst = runMergePass(rawAst);

      // Stage 4: Kiểm tra ngữ nghĩa (Semantic Validation)
      const { errors: semanticErrors, warnings: semanticWarnings } = validateSemantics(
        mergedAst,
        options,
      );
      const assetReferences = extractScriptReferences(mergedAst).assets;
      if (semanticErrors.length > 0) {
        return {
          success: false,
          ast: mergedAst,
          errors: semanticErrors,
          warnings: semanticWarnings,
          assetReferences,
        };
      }

      // Stage 5: Sinh Bytecode (Instruction Set)
      const program = generateBytecode(mergedAst);
      const entryScene = options?.resolveEntryScene?.(program);
      const { errors: endingErrors, warnings: endingWarnings } = checkSceneEndings(program, {
        requireExplicit: options?.requireExplicitSceneEndings === true,
        entryScene,
      });
      if (endingErrors.length > 0) {
        return {
          success: false,
          ast: mergedAst,
          errors: endingErrors,
          warnings: semanticWarnings,
          assetReferences,
        };
      }
      const warnings =
        endingWarnings.length > 0 ? [...semanticWarnings, ...endingWarnings] : semanticWarnings;
      const bytecodeChecksum = computeFastHash64(JSON.stringify(program));

      return {
        success: true,
        program,
        ast: mergedAst,
        warnings,
        bytecodeChecksum,
        assetReferences,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        errors: [
          {
            code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
            message: cleanMessage(msg),
            rawMessage: msg,
          },
        ],
      };
    }
  }

  /**
   * Tiện ích biên dịch nhanh từ một chuỗi mã nguồn DSL đơn lẻ
   */
  public compileString(
    content: string,
    fileName: string = 'main.vns',
    options?: CompilerOptions,
  ): CompileResult {
    return this.compile(
      [
        {
          id: fileName,
          name: fileName,
          content,
          order: 0,
          version: 1,
        },
      ],
      options,
    );
  }
}

export const defaultCompiler = new Compiler();
export function compile(files: ScriptFile[], options?: CompilerOptions): CompileResult {
  return defaultCompiler.compile(files, options);
}
export function compileString(
  content: string,
  fileName?: string,
  options?: CompilerOptions,
): CompileResult {
  return defaultCompiler.compileString(content, fileName, options);
}
