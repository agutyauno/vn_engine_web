import { describe, it, expect } from 'vitest';
import type { AssetRef, EngineDiagnostic, ScriptFile } from '@vn-engine/shared-types';
import { CompilerService } from '../src/core/services/compilerService';
import type { EditorDiagnostic } from '../src/core/services/reconciliation';
import {
  resolveQuickFixActions,
  type QuickFixAction,
  type QuickFixContext,
} from '../src/core/services/quickFixService';

/**
 * TASK-asset-identity, Pha C4a: quick-fix "Import '<id>'…" cho W_ASSET_MISSING (AC-26, TC-30).
 * Diagnostic đi qua `CompilerService` thật (nhánh sync), rồi qua `resolveQuickFixActions`.
 */

type AssetList = ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;

function mainFile(lines: string[]): ScriptFile[] {
  return [{ id: 'main.vns', name: 'main.vns', content: lines.join('\n'), order: 0, version: 1 }];
}

async function compileSync(lines: string[], assets: AssetList = []): Promise<EngineDiagnostic[]> {
  const output = await new CompilerService().compile(mainFile(lines), { assets, forceSync: true });
  return output.diagnostics;
}

function missingAt(diags: EngineDiagnostic[], line: number): EngineDiagnostic {
  const diag = diags.find(d => d.code === 'W_ASSET_MISSING' && d.line === line);
  if (!diag) throw new Error(`No W_ASSET_MISSING diagnostic on line ${line}`);
  return diag;
}

function importAction(actions: QuickFixAction[]): QuickFixAction {
  const action = actions.find(a => a.command?.id === 'vn.editor.createAsset');
  if (!action) throw new Error('No vn.editor.createAsset action');
  return action;
}

describe('TC-30: quick-fix "Import" for W_ASSET_MISSING (AC-26)', () => {
  it('TC-30: `show bob.sad` without the asset yields a create_asset sprite diagnostic with an "Import \'bob.sad\'…" action', async () => {
    const lines = ['scene intro {', '  show bob.sad', '  "Hello."', '}'];
    const diag = missingAt(await compileSync(lines), 2);

    expect(diag.quickFix?.type).toBe('create_asset');
    expect(diag.quickFix?.targetId).toBe('bob.sad');
    expect(diag.quickFix?.prefillData?.category).toBe('sprite');

    const diagnostics: EditorDiagnostic[] = [diag];
    const actions = resolveQuickFixActions(diagnostics);

    const action = importAction(actions);
    expect(action.title).toBe("Import 'bob.sad'…");
    expect(action.kind).toBe('quickfix');
    expect(action.command?.arguments).toEqual(['bob.sad', 'sprite']);

    expect(actions.some(a => a.title.includes('Declare'))).toBe(false);
  });

  it('TC-30: the context form (Monaco) gives the same Import action and no "Declare … variable"', async () => {
    const lines = ['scene intro {', '  show bob.sad', '  "Hello."', '}'];
    const diag = missingAt(await compileSync(lines), 2);

    const context: QuickFixContext = {
      fileId: 'main.vns',
      fileContent: lines.join('\n'),
      cursorLine: 2,
      cursorCol: 8,
      diagnostics: [diag],
      projectCharacters: [],
      projectAssets: [],
      projectVariables: ['bob'],
    };
    const actions = resolveQuickFixActions(context);

    const action = importAction(actions);
    expect(action.title).toBe("Import 'bob.sad'…");
    expect(action.command?.arguments).toEqual(['bob.sad', 'sprite']);
    expect(actions.some(a => a.title.includes('Declare'))).toBe(false);
  });

  it('TC-30: `play music rain` without the asset passes category bgm', async () => {
    const lines = ['scene intro {', '  play music rain', '  "Hello."', '}'];
    const diag = missingAt(await compileSync(lines), 2);
    expect(diag.quickFix?.prefillData?.category).toBe('bgm');

    const action = importAction(resolveQuickFixActions([diag]));
    expect(action.title).toBe("Import 'rain'…");
    expect(action.command?.arguments).toEqual(['rain', 'bgm']);
  });

  it('TC-30: a create_asset diagnostic without prefillData.category passes only [targetId] (no default background)', async () => {
    // `inspect` không suy ra category (Pha B1), nên diagnostic không có prefillData.
    const lines = ['scene intro {', '  inspect clue {', '    "A clue."', '  }', '}'];
    const diag = missingAt(await compileSync(lines), 2);
    expect(diag.quickFix?.type).toBe('create_asset');
    expect(diag.quickFix?.prefillData).toBeUndefined();

    const action = importAction(resolveQuickFixActions([diag]));
    expect(action.command?.arguments).toEqual(['clue']);
    expect(action.title).toBe("Import 'clue'…");
  });

  it('TC-30: a sprite create_asset diagnostic never passes tag/variant arguments', () => {
    const diag: EditorDiagnostic = {
      id: 'diag-sprite',
      category: 'compiler',
      severity: 'warning',
      code: 'W_ASSET_MISSING',
      message: "Asset 'alic.happy' does not exist.",
      fileId: 'main.vns',
      line: 3,
      col: 8,
      quickFix: {
        type: 'create_asset',
        targetId: 'alic.happy',
        prefillData: { category: 'sprite', tag: 'alic', variant: 'happy' },
      },
    };

    const action = importAction(resolveQuickFixActions([diag]));
    expect(action.command?.arguments).toEqual(['alic.happy', 'sprite']);
  });

  it('TC-30: the category from prefillData is passed as is (no old audio/backgrounds mapping)', () => {
    const diag: EditorDiagnostic = {
      id: 'diag-voice',
      category: 'compiler',
      severity: 'warning',
      code: 'W_ASSET_MISSING',
      message: "Asset 'voice_a01' does not exist.",
      fileId: 'main.vns',
      line: 2,
      col: 14,
      quickFix: { type: 'create_asset', targetId: 'voice_a01', prefillData: { category: 'voice' } },
    };

    const action = importAction(resolveQuickFixActions([diag]));
    expect(action.command?.arguments).toEqual(['voice_a01', 'voice']);
  });

  it('TC-30: the typo suggestion "Change to \'<id>\'" compares asset ids, not the name field', async () => {
    const lines = ['scene intro {', '  background bg_scool', '  "Hello."', '}'];
    const assets: AssetList = [{ id: 'bg_school', category: 'background' }];
    const diag = missingAt(await compileSync(lines, assets), 2);
    expect(diag.quickFix?.targetId).toBe('bg_scool');
    expect(diag.quickFix?.prefillData?.category).toBe('background');

    const context: QuickFixContext = {
      fileId: 'main.vns',
      fileContent: lines.join('\n'),
      cursorLine: 2,
      cursorCol: 14,
      diagnostics: [diag],
      projectCharacters: [],
      // `name` cũ gần với id gõ sai hơn id thật: gợi ý vẫn phải theo id.
      projectAssets: [{ id: 'bg_school', name: 'bg_scoolx.png', category: 'background' }],
      projectVariables: [],
    };
    const actions = resolveQuickFixActions(context);

    const typo = actions.find(a => a.title.startsWith('Change to'));
    expect(typo).toBeDefined();
    expect(typo?.title).toBe("Change to 'bg_school'");
    expect(typo?.edit?.newText).toBe('bg_school');
    expect(typo?.edit?.range).toEqual({ startLine: 2, startCol: 14, endLine: 2, endCol: 22 });
    expect(actions.some(a => a.title.includes('bg_scoolx'))).toBe(false);

    expect(importAction(actions).title).toBe("Import 'bg_scool'…");
  });

  it('TC-30: the typo suggestion does not strip file extensions from asset ids', () => {
    const diag: EditorDiagnostic = {
      id: 'diag-bg',
      category: 'compiler',
      severity: 'warning',
      code: 'W_ASSET_MISSING',
      message: "Asset 'bg_room' does not exist.",
      fileId: 'main.vns',
      line: 2,
      col: 14,
      quickFix: {
        type: 'create_asset',
        targetId: 'bg_room',
        prefillData: { category: 'background' },
      },
    };
    const context: QuickFixContext = {
      fileId: 'main.vns',
      fileContent: ['scene intro {', '  background bg_room', '}'].join('\n'),
      cursorLine: 2,
      cursorCol: 14,
      diagnostics: [diag],
      projectCharacters: [],
      // Chỉ khớp được nếu cắt ".png" khỏi `name` (hành vi cũ); id thật `room_alt` thì quá xa.
      projectAssets: [{ id: 'room_alt', name: 'bg_room.png', category: 'background' }],
      projectVariables: [],
    };

    const actions = resolveQuickFixActions(context);
    expect(actions.some(a => a.title.startsWith('Change to'))).toBe(false);
  });
});
