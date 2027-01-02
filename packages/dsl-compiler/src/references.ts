import type { ProgramAST, SceneASTNode, StatementAST } from '@vn-engine/shared-types';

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
  | 'sprite-name' /* hide */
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
  /** Tên kênh như tác giả viết, chỉ có ở play-*. */
  channel?: string;
  /** Bao trọn khoá trong script. */
  loc?: ScriptReferenceLocation;
}

export interface ScriptReferences {
  assets: AssetReference[];
}

function playChannelKind(channel: string): AssetReferenceKind {
  switch (channel) {
    case 'music':
      return 'play-music';
    case 'sound':
      return 'play-sound';
    case 'voice':
      return 'play-voice';
    default:
      return 'play-other';
  }
}

function visitStatement(stmt: StatementAST | SceneASTNode, assets: AssetReference[]): void {
  switch (stmt.type) {
    case 'BackgroundStatement':
      assets.push({
        assetId: stmt.assetId,
        kind: 'background',
        loc: stmt.assetLoc ?? stmt.loc,
      });
      break;
    case 'ShowStatement': {
      const assetId =
        stmt.variant && stmt.variant.length > 0
          ? `${stmt.targetId}.${stmt.variant}`
          : stmt.targetId;
      assets.push({
        assetId,
        kind: 'sprite',
        loc: stmt.assetLoc ?? stmt.loc,
      });
      break;
    }
    case 'HideStatement':
      if (stmt.targetId.toLowerCase() !== 'dialogue') {
        assets.push({
          assetId: stmt.targetId,
          kind: 'sprite-name',
          loc: stmt.assetLoc ?? stmt.loc,
        });
      }
      break;
    case 'InspectStatement':
      assets.push({
        assetId: stmt.assetId,
        kind: 'inspect',
        loc: stmt.assetLoc ?? stmt.loc,
      });
      if (stmt.body) {
        visitStatements(stmt.body, assets);
      }
      break;
    case 'PlayStatement':
      assets.push({
        assetId: stmt.assetId,
        kind: playChannelKind(stmt.channel),
        channel: stmt.channel,
        loc: stmt.assetLoc,
      });
      if (stmt.intro !== undefined && stmt.intro.length > 0) {
        assets.push({
          assetId: stmt.intro,
          kind: 'intro',
          loc: stmt.introLoc,
        });
      }
      break;
    case 'IfStatement':
      visitStatements(stmt.consequent, assets);
      if (Array.isArray(stmt.alternate)) {
        visitStatements(stmt.alternate, assets);
      } else if (stmt.alternate) {
        visitStatement(stmt.alternate, assets);
      }
      break;
    case 'WhileStatement':
      visitStatements(stmt.body, assets);
      break;
    case 'Scene':
      visitStatements(stmt.body, assets);
      break;
    default:
      break;
  }
}

function visitStatements(
  statements: ReadonlyArray<StatementAST | SceneASTNode>,
  assets: AssetReference[],
): void {
  for (const stmt of statements) {
    visitStatement(stmt, assets);
  }
}

/**
 * Pure AST visitor extracting media and sprite asset references across
 * topLevelStatements, scenes, sub-scenes, and nested control flow statements.
 */
export function extractScriptReferences(ast: ProgramAST): ScriptReferences {
  const assets: AssetReference[] = [];
  if (ast.topLevelStatements) {
    visitStatements(ast.topLevelStatements, assets);
  }
  for (const scene of ast.scenes) {
    visitStatements(scene.body, assets);
  }
  return { assets };
}
