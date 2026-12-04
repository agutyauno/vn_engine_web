import type { ProgramAST } from '@vn-engine/shared-types';

export interface ScriptReferenceLocation {
  fileId: string;
  line: number;
  col?: number;
  endLine?: number;
  endCol?: number;
}

export type AssetReferenceKind =
  | 'background'
  | 'sprite'
  | 'sprite-character' /* hide */
  | 'inspect'
  | 'play-music'
  | 'play-sound'
  | 'play-voice'
  | 'play-other'
  | 'intro';

export interface AssetReference {
  /** Khoá đầy đủ như trong script, ví dụ 'alice.happy'. */
  assetId: string;
  kind: AssetReferenceKind;
  /** Bao trọn khoá trong script. */
  loc?: ScriptReferenceLocation;
}

export interface ScriptReferences {
  assets: AssetReference[];
}

/**
 * Pure AST visitor extracting media and sprite asset references across
 * topLevelStatements, scenes, sub-scenes, and nested control flow statements.
 */
export function extractScriptReferences(ast: ProgramAST): ScriptReferences {
  void ast;
  throw new Error('not implemented');
}
