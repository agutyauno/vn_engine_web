import { describe, expect, it } from 'vitest';
import type { ScriptFile } from '@vn-engine/shared-types';
import { CompilerService } from '../../src/core/services/compilerService';

// TASK-problems-tab-diagnostics, Pha 2: TC-08 (AC-06).

describe('TASK-problems-tab-diagnostics Pha 2: CompilerService với lỗi cú pháp', () => {
  it('TC-08: nhánh sync trả cả lỗi cú pháp (error) và W_ASSET_MISSING (warning)', async () => {
    // Thiếu `}` ở cuối: lỗi parser; `bgm_missing` không có trong danh sách asset.
    const files: ScriptFile[] = [
      {
        id: 'file-1',
        name: 'main.vns',
        content: 'scene s {\n  play music bgm_missing\n',
        order: 0,
        version: 1,
      },
    ];

    const output = await new CompilerService().compile(files, { assets: [], forceSync: true });

    expect(output.success).toBe(false);
    const errors = output.diagnostics.filter(d => d.severity === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every(d => d.code?.startsWith('ERR_SYNTAX_') === true)).toBe(true);

    const missing = output.diagnostics.filter(d => d.code === 'W_ASSET_MISSING');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.severity).toBe('warning');
    expect(missing[0]?.fileId).toBe('file-1');
    expect(missing[0]?.line).toBe(2);
  });
});
