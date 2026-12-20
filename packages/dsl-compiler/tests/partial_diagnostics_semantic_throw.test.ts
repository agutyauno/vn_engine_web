import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScriptFile } from '@vn-engine/shared-types';
import { Compiler, type CompileResult } from '../src/compiler';
import { VNS_ERROR_CODES } from '../src/error_formatter';
import { validateSemantics } from '../src/semantic';

// TASK-problems-tab-diagnostics, Pha 2: TC-13 (AC-03). File riêng vì `vi.mock` áp cho cả module.
// `validateSemantics` vẫn chạy bản thật trừ khi test bật cờ `throwOnPartialAst`.

const flags = vi.hoisted(() => ({ throwOnPartialAst: false }));

vi.mock('../src/semantic', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/semantic')>();
  return {
    ...actual,
    validateSemantics: vi.fn((...args: Parameters<typeof actual.validateSemantics>) => {
      if (flags.throwOnPartialAst) {
        throw new Error('simulated semantic failure on partial AST');
      }
      return actual.validateSemantics(...args);
    }),
  };
});

function file(id: string, content: string, order = 0): ScriptFile {
  return { id, name: id, content, order, version: 1 };
}

afterEach(() => {
  flags.throwOnPartialAst = false;
  vi.mocked(validateSemantics).mockClear();
});

describe('TASK-problems-tab-diagnostics Pha 2: bước ngữ nghĩa trên AST một phần ném lỗi', () => {
  it('TC-13: validateSemantics ném khi có lỗi cú pháp -> compile không ném, chỉ trả lỗi cú pháp, warnings undefined', () => {
    // Thiếu `}` ở cuối: lỗi parser, AST một phần dựng được (có define reserved + asset thiếu).
    const source = 'define constructor = 1\nscene s {\n  play music bgm_missing\n';
    flags.throwOnPartialAst = true;

    let result: CompileResult | undefined;
    expect(() => {
      result = new Compiler().compile([file('main.vns', source)], { assets: [] });
    }).not.toThrow();

    // Bước ngữ nghĩa trên AST một phần thật sự được gọi (nhánh ném được đi qua).
    expect(vi.mocked(validateSemantics)).toHaveBeenCalled();
    expect(result?.success).toBe(false);
    const errors = result?.errors ?? [];
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every(d => d.code !== undefined && d.code.startsWith('ERR_SYNTAX_'))).toBe(true);
    expect(errors.some(d => d.code === VNS_ERROR_CODES.ERR_SEMANTIC_RESERVED_VAR_NAME)).toBe(false);
    expect(result?.warnings).toBeUndefined();
  });

  it('TC-13 (đối chứng): không bật cờ thì mock gọi bản thật, script sạch biên dịch bình thường', () => {
    const result = new Compiler().compile([file('main.vns', 'scene s {\n  "hello"\n}')], {
      assets: [],
    });
    expect(result.success).toBe(true);
    expect(vi.mocked(validateSemantics)).toHaveBeenCalledTimes(1);
  });
});
