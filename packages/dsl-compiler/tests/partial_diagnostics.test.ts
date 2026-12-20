import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CstNode } from 'chevrotain';
import type { AssetRef, ProgramAST, ScriptFile, StatementAST } from '@vn-engine/shared-types';
import { Compiler, type CompileResult } from '../src/compiler';
import { VNSAstBuilder } from '../src/ast_builder';
import { VNSLexer } from '../src/lexer';
import { parserInstance } from '../src/parser';
import { VNS_ERROR_CODES } from '../src/error_formatter';
import type { CompileDiagnostic } from '../src/semantic';

// TASK-problems-tab-diagnostics, Pha 2: chẩn đoán an toàn khi có lỗi cú pháp
// (AC-01, AC-02, AC-02b, AC-03, AC-03a, AC-04, AC-05; TC-01..07, TC-04b, TC-04c, TC-12, TC-14).
//
// Kịch bản lỗi parser đã kiểm bằng chạy thử (lexer không lỗi, parser có lỗi):
// - UNCLOSED: thiếu `}` đóng scene ở cuối file -> MismatchedTokenException (cần RCurly, gặp EOF).
//   Builder không-tolerant vẫn dựng được AST, không có node recovery có id rỗng.
// - `show` trống -> NoViableAltException ở dòng sau; builder không-tolerant ném
//   ("Cannot read properties of undefined").
// - `play music` thiếu id -> MismatchedTokenException ở dòng sau; builder dựng PlayStatement
//   với `assetId: ''` (token ảo của recovery).

type TestAsset = Pick<AssetRef, 'id' | 'category'>;

const SAFE_CODES: ReadonlySet<string> = new Set<string>([
  VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME,
  VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY,
  VNS_ERROR_CODES.W_ASSET_MISSING,
]);

function file(id: string, content: string, order = 0): ScriptFile {
  return { id, name: id, content, order, version: 1 };
}

function isSyntaxCode(code: string | undefined): boolean {
  return code !== undefined && code.startsWith('ERR_SYNTAX_');
}

function syntaxErrors(result: CompileResult): CompileDiagnostic[] {
  return (result.errors ?? []).filter(d => isSyntaxCode(d.code));
}

function allDiagnostics(result: CompileResult): CompileDiagnostic[] {
  return [...(result.errors ?? []), ...(result.warnings ?? [])];
}

function withCode(list: CompileDiagnostic[] | undefined, code: string): CompileDiagnostic[] {
  return (list ?? []).filter(d => d.code === code);
}

function parseCst(source: string): { cst: CstNode; parserErrorCount: number } {
  const lex = VNSLexer.tokenize(source);
  expect(lex.errors).toHaveLength(0);
  parserInstance.input = lex.tokens;
  const cst = parserInstance.program() as CstNode;
  return { cst, parserErrorCount: parserInstance.errors.length };
}

/** Constructor có tham số thứ hai `{ tolerant }` (spec 4.1). Ép kiểu để test chạy cả khi type chưa có. */
const TolerantAstBuilder = VNSAstBuilder as unknown as new (
  fileId: string,
  options: { tolerant?: boolean },
) => VNSAstBuilder;

// Thiếu `}` ở cuối: lỗi parser, AST dựng được.
const TC01_SOURCE = 'define constructor = 1\nscene s {\n  play music bgm_missing\n';
// `show` trống ở dòng 3: lỗi parser, builder không-tolerant ném.
const SHOW_EMPTY_SOURCE = 'define constructor = 1\nscene s {\n  show\n  play music bgm_missing\n}';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TASK-problems-tab-diagnostics Pha 2: chẩn đoán an toàn khi có lỗi cú pháp', () => {
  it('TC-01: 1 file lỗi parser vẫn báo ERR_SEMANTIC_RESERVED_VAR_NAME và W_ASSET_MISSING đúng dòng', () => {
    const { parserErrorCount } = parseCst(TC01_SOURCE);
    expect(parserErrorCount).toBeGreaterThan(0);

    const result = new Compiler().compile([file('main.vns', TC01_SOURCE)], { assets: [] });

    expect(result.success).toBe(false);
    // Lỗi cú pháp vẫn đủ như trước và đứng trước lỗi ngữ nghĩa.
    expect(syntaxErrors(result)).toHaveLength(parserErrorCount);
    expect(isSyntaxCode(result.errors?.[0]?.code)).toBe(true);

    const reserved = withCode(result.errors, VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME);
    expect(reserved).toHaveLength(1);
    expect(reserved[0]?.targetId).toBe('constructor');
    expect(reserved[0]?.loc?.line).toBe(1);

    const missing = withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bgm_missing');
    expect(missing[0]?.loc?.fileId).toBe('main.vns');
    expect(missing[0]?.loc?.line).toBe(3);
  });

  it('TC-02: file A lỗi parser, file B sạch -> W_ASSET_MISSING và E_ASSET_WRONG_CATEGORY của B đúng fileId', () => {
    const assets: TestAsset[] = [{ id: 'bg_x', category: 'background' }];
    const fileA = file('a.vns', 'scene a {\n  "hello"\n', 0);
    const fileB = file('b.vns', 'scene b {\n  background bg_missing\n  play music bg_x\n}', 1);

    const result = new Compiler().compile([fileA, fileB], { assets });

    expect(result.success).toBe(false);
    const syntax = syntaxErrors(result);
    expect(syntax.length).toBeGreaterThan(0);
    expect(syntax.every(d => d.loc?.fileId === 'a.vns')).toBe(true);

    const missing = withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bg_missing');
    expect(missing[0]?.loc?.fileId).toBe('b.vns');
    expect(missing[0]?.loc?.line).toBe(2);

    const wrong = withCode(result.errors, VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY);
    expect(wrong).toHaveLength(1);
    expect(wrong[0]?.targetId).toBe('bg_x');
    expect(wrong[0]?.loc?.fileId).toBe('b.vns');
    expect(wrong[0]?.loc?.line).toBe(3);
  });

  it('TC-03: còn lỗi cú pháp thì không báo DANGLING_SCENE / UNDEFINED_VAR, nhưng vẫn báo RESERVED_VAR_NAME', () => {
    const source =
      'define constructor = 1\nscene s {\n  goto nowhere\n  ~ undef = 1\n  "{undefA}"\n';
    const result = new Compiler().compile([file('main.vns', source)], { assets: [] });

    expect(result.success).toBe(false);
    expect(syntaxErrors(result).length).toBeGreaterThan(0);
    // Đối chứng dương: bước ngữ nghĩa đã chạy trên AST một phần.
    expect(withCode(result.errors, VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME)).toHaveLength(1);

    const all = allDiagnostics(result);
    expect(withCode(all, VNS_ERROR_CODES.ERR_SEMANTIC_DANGLING_SCENE)).toHaveLength(0);
    expect(withCode(all, VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR)).toHaveLength(0);
    // Chỉ lỗi cú pháp hoặc mã trong danh sách an toàn.
    for (const d of all) {
      expect(isSyntaxCode(d.code) || (d.code !== undefined && SAFE_CODES.has(d.code))).toBe(true);
    }
  });

  it('TC-04: builder ném ở gốc CST của file lỗi parser -> bỏ file đó, vẫn có lỗi cú pháp và W_ASSET_MISSING của file sạch', () => {
    const originalVisit = VNSAstBuilder.prototype.visit;
    let thrownForA = 0;
    vi.spyOn(VNSAstBuilder.prototype, 'visit').mockImplementation(function (
      this: VNSAstBuilder,
      node: CstNode | CstNode[],
      param?: unknown,
    ) {
      const fileId = (this as unknown as { currentFileId: string }).currentFileId;
      if (!Array.isArray(node) && node.name === 'program' && fileId === 'a.vns') {
        thrownForA++;
        throw new Error('simulated builder failure for a.vns');
      }
      return originalVisit.call(this, node, param);
    });

    const fileA = file('a.vns', 'scene a {\n  "hello"\n', 0);
    const fileB = file('b.vns', 'scene b {\n  play music bgm_missing\n}', 1);

    let result: CompileResult | undefined;
    expect(() => {
      result = new Compiler().compile([fileA, fileB], { assets: [] });
    }).not.toThrow();

    // Nhánh ném thật sự được đi qua (builder có được gọi cho file lỗi parser).
    expect(thrownForA).toBeGreaterThan(0);
    expect(result?.success).toBe(false);
    const syntax = syntaxErrors(result!);
    expect(syntax.length).toBeGreaterThan(0);
    expect(syntax.every(d => d.loc?.fileId === 'a.vns')).toBe(true);

    const missing = withCode(result?.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bgm_missing');
    expect(missing[0]?.loc?.fileId).toBe('b.vns');
  });

  it('TC-04b: `show` trống chỉ làm mất statement đó; vẫn báo W_ASSET_MISSING và RESERVED_VAR_NAME', () => {
    const { parserErrorCount } = parseCst(SHOW_EMPTY_SOURCE);
    expect(parserErrorCount).toBeGreaterThan(0);

    const result = new Compiler().compile([file('main.vns', SHOW_EMPTY_SOURCE)], { assets: [] });

    expect(result.success).toBe(false);
    expect(syntaxErrors(result)).toHaveLength(parserErrorCount);

    const missing = withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bgm_missing');
    expect(missing[0]?.loc?.line).toBe(4);

    const reserved = withCode(result.errors, VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME);
    expect(reserved).toHaveLength(1);
    expect(reserved[0]?.targetId).toBe('constructor');
  });

  it('TC-04b: builder tolerant bỏ statement `show` lỗi, giữ statement còn lại của scene', () => {
    const { cst } = parseCst(SHOW_EMPTY_SOURCE);
    const builder = new TolerantAstBuilder('main.vns', { tolerant: true });

    let ast: ProgramAST | undefined;
    expect(() => {
      ast = builder.visit(cst) as ProgramAST;
    }).not.toThrow();

    expect(ast?.topLevelStatements?.map(s => s.type)).toEqual(['VarDefineStatement']);
    const scene = ast?.scenes.find(s => s.name === 's');
    expect(scene).toBeDefined();
    const body: StatementAST[] = scene?.body ?? [];
    expect(body.map(s => s.type)).toEqual(['PlayStatement']);
    const play = body[0];
    expect(play?.type === 'PlayStatement' ? play.assetId : undefined).toBe('bgm_missing');
  });

  it('TC-04c: builder không tolerant trên CST có `show` trống vẫn ném như cũ', () => {
    const { cst } = parseCst(SHOW_EMPTY_SOURCE);
    expect(() => new VNSAstBuilder('main.vns').visit(cst)).toThrow();
  });

  it('TC-05: AST của file lỗi parser không vào cache; sửa file rồi biên dịch lại bằng như compiler mới', () => {
    const compiler = new Compiler();
    const broken = file(
      'a.vns',
      'define constructor = 1\nscene a {\n  play music bgm_missing\n',
      0,
    );
    const clean = file('b.vns', 'scene b {\n  "hello"\n}', 1);

    const first = compiler.compile([broken, clean], { assets: [] });
    expect(first.success).toBe(false);
    expect(compiler.getCacheSize()).toBe(1);

    const fixed = { ...broken, content: `${broken.content}}`, version: 2 };
    const again = compiler.compile([fixed, clean], { assets: [] });
    const fresh = new Compiler().compile([fixed, clean], { assets: [] });

    expect(again).toEqual(fresh);
    expect(compiler.getCacheSize()).toBe(2);
  });

  it('TC-06: có lỗi cú pháp thì ast, assetReferences, program đều undefined', () => {
    const result = new Compiler().compile([file('main.vns', TC01_SOURCE)], { assets: [] });

    expect(result.success).toBe(false);
    expect(syntaxErrors(result).length).toBeGreaterThan(0);
    expect(result.ast).toBeUndefined();
    expect(result.assetReferences).toBeUndefined();
    expect(result.program).toBeUndefined();
  });

  it('TC-07: file lỗi lexer không góp chẩn đoán ngoài lỗi lexer; file sạch vẫn có W_ASSET_MISSING', () => {
    const lexerBroken = file(
      'a.vns',
      'define constructor = 1\nscene a {\n  play music bgm_in_lexer_file\n  $$$\n}',
      0,
    );
    expect(VNSLexer.tokenize(lexerBroken.content).errors.length).toBeGreaterThan(0);
    const clean = file('b.vns', 'scene b {\n  play music bgm_missing\n}', 1);

    const result = new Compiler().compile([lexerBroken, clean], { assets: [] });

    expect(result.success).toBe(false);
    const fromA = allDiagnostics(result).filter(d => d.loc?.fileId === 'a.vns');
    expect(fromA.length).toBeGreaterThan(0);
    expect(fromA.every(d => isSyntaxCode(d.code))).toBe(true);

    const missing = withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bgm_missing');
    expect(missing[0]?.loc?.fileId).toBe('b.vns');
  });

  it('TC-12: `play music` thiếu id không sinh W_ASSET_MISSING targetId rỗng', () => {
    const source = 'scene s {\n  play music\n  play music bgm_missing\n}';
    const { parserErrorCount } = parseCst(source);
    expect(parserErrorCount).toBeGreaterThan(0);

    const result = new Compiler().compile([file('main.vns', source)], { assets: [] });

    expect(result.success).toBe(false);
    const missing = withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.targetId).toBe('bgm_missing');
    expect(allDiagnostics(result).filter(d => d.targetId === '')).toHaveLength(0);
  });

  it('TC-14: lỗi parser + `scene .bad` ở top-level -> bỏ bước ngữ nghĩa, không đưa lỗi cấu trúc vào errors', () => {
    const source = 'scene .bad {\n}\nscene s {\n  play music bgm_missing\n';
    const { parserErrorCount } = parseCst(source);
    expect(parserErrorCount).toBeGreaterThan(0);

    const result = new Compiler().compile([file('main.vns', source)], { assets: [] });

    expect(result.success).toBe(false);
    expect(withCode(result.warnings, VNS_ERROR_CODES.W_ASSET_MISSING)).toHaveLength(0);
    const errors = result.errors ?? [];
    expect(errors.length).toBe(parserErrorCount);
    expect(errors.every(d => isSyntaxCode(d.code))).toBe(true);
    expect(errors.some(d => /top-level/i.test(d.message))).toBe(false);
  });
});
