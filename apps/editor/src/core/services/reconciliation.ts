import type { EngineDiagnostic } from '@vn-engine/shared-types';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';
export type DiagnosticCategory = 'compiler' | 'asset' | 'character' | 'runtime' | 'storage';

export interface EditorDiagnostic extends Omit<EngineDiagnostic, 'timestamp'> {
  timestamp?: number;
  fileName?: string;
  quickFix?: {
    type: 'create_asset' | 'create_character' | 'define_variable' | 'create_expression';
    targetId: string;
    prefillData?: Record<string, unknown>;
  };
}
