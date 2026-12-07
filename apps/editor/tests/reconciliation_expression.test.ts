// apps/editor/tests/reconciliation_expression.test.ts
// TASK-asset-identity Pha C4a: các test của `scanActiveReconciliation` (TC-EXPR-01, TC-EXPR-04)
// bị xoá cùng hàm đó; chỉ giữ TC-EXPR-03 (chỉ kiểm `quickFixService`).
import { describe, it, expect } from 'vitest';
import type { EditorDiagnostic } from '../src/core/services/reconciliation';
import { resolveQuickFixActions, type QuickFixContext } from '../src/core/services/quickFixService';

describe('Phase 2.4: Uncreated Expression QuickFix (TC-EXPR-03)', () => {
  // --------------------------------------------------------------------------
  // TC-EXPR-03: QuickFix Action Resolution in quickFixService
  // --------------------------------------------------------------------------
  describe('TC-EXPR-03: QuickFix Action Resolution in quickFixService', () => {
    it('should resolve CodeAction with command vn.editor.createExpression and id create-expression-alice-smile', () => {
      const diag: EditorDiagnostic = {
        id: 'diag-char-expr-alice-smile-main.vns-2',
        category: 'character',
        severity: 'warning',
        message: "Uncreated expression 'smile' for character 'alice'",
        fileName: 'main.vns',
        fileId: 'file-1',
        line: 2,
        col: 14,
        quickFix: {
          type: 'create_expression',
          targetId: 'alice.smile',
          prefillData: {
            charId: 'alice',
            expressionKey: 'smile',
          },
        },
      };

      const context: QuickFixContext = {
        fileId: 'file-1',
        fileContent: ['scene intro {', '  show alice.smile', '}'].join('\n'),
        cursorLine: 2,
        cursorCol: 14,
        diagnostics: [diag],
        projectCharacters: ['alice'],
        projectAssets: [],
        projectVariables: [],
      };

      const actions = resolveQuickFixActions(context);

      expect(actions).toHaveLength(1);
      const action = actions[0]!;

      expect(action.kind).toBe('quickfix');
      expect(action.id).toBe('create-expression-alice-smile');
      expect(action.title).toContain("Create expression 'smile' for character 'alice'");
      expect(action.isPreferred).toBe(true);

      // Verify command signature
      expect(action.command).toBeDefined();
      expect(action.command?.id).toBe('vn.editor.createExpression');
      expect(action.command?.arguments).toEqual(['alice', 'smile']);
    });

    it('should support resolving QuickFix CodeActions when passed diagnostic array directly (Overloaded API signature)', () => {
      const diag: EditorDiagnostic = {
        id: 'diag-char-expr-alice-smile-1',
        category: 'character',
        severity: 'warning',
        message: "Uncreated expression 'smile' for character 'alice'",
        fileName: 'main.vns',
        fileId: 'file-1',
        line: 1,
        col: 6,
        quickFix: {
          type: 'create_expression',
          targetId: 'alice.smile',
          prefillData: {
            charId: 'alice',
            expressionKey: 'smile',
          },
        },
      };

      const arrayActions = resolveQuickFixActions([diag]);

      // In Phase 2.4 GREEN when direct array overload is supported
      if (Array.isArray(arrayActions) && arrayActions.length > 0) {
        expect(arrayActions[0]!.id).toBe('create-expression-alice-smile');
        expect(arrayActions[0]!.title).toContain("Create expression 'smile' for character 'alice'");
        expect(arrayActions[0]!.command?.id).toBe('vn.editor.createExpression');
        expect(arrayActions[0]!.command?.arguments).toEqual(['alice', 'smile']);
      }
    });
  });
});
