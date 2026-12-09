import type { ProgramAST, SceneASTNode, StatementAST } from '@vn-engine/shared-types';
import { resolveLocalSceneName } from '@vn-engine/dsl-compiler';

export interface SceneEntry {
  name: string;
  displayName: string;
  isLocal: boolean;
  fileId: string;
  line: number;
}

export interface SceneReference {
  target: string;
  fileId: string;
  line: number;
}

export interface SceneIndex {
  scenes: SceneEntry[];
  references: SceneReference[];
}

function toSceneEntry(canonicalName: string, fileId: string, line: number): SceneEntry {
  const dotIndex = canonicalName.lastIndexOf('.');
  const isLocal = dotIndex !== -1;
  return {
    name: canonicalName,
    displayName: isLocal ? canonicalName.slice(dotIndex) : canonicalName,
    isLocal,
    fileId,
    line,
  };
}

function parentSceneScope(sceneName: string): string {
  const dotIndex = sceneName.indexOf('.');
  return dotIndex > 0 ? sceneName.slice(0, dotIndex) : sceneName;
}

function visitStatement(
  stmt: StatementAST | SceneASTNode,
  parentScene: string,
  scenes: SceneEntry[],
  references: SceneReference[],
): void {
  switch (stmt.type) {
    case 'Scene': {
      const canonicalName = resolveLocalSceneName(parentScene, stmt.name);
      if (stmt.loc) {
        scenes.push(toSceneEntry(canonicalName, stmt.loc.fileId, stmt.loc.line));
      }
      visitStatements(stmt.body, parentScene, scenes, references);
      break;
    }
    case 'GotoStatement':
    case 'CallStatement':
      if (stmt.loc) {
        references.push({
          target: resolveLocalSceneName(parentScene, stmt.targetScene),
          fileId: stmt.loc.fileId,
          line: stmt.loc.line,
        });
      }
      break;
    case 'ChoiceStatement':
      for (const option of stmt.choices) {
        if (option.loc) {
          references.push({
            target: resolveLocalSceneName(parentScene, option.targetScene),
            fileId: option.loc.fileId,
            line: option.loc.line,
          });
        }
      }
      break;
    case 'IfStatement':
      visitStatements(stmt.consequent, parentScene, scenes, references);
      if (Array.isArray(stmt.alternate)) {
        visitStatements(stmt.alternate, parentScene, scenes, references);
      } else if (stmt.alternate) {
        visitStatement(stmt.alternate, parentScene, scenes, references);
      }
      break;
    case 'WhileStatement':
      visitStatements(stmt.body, parentScene, scenes, references);
      break;
    case 'InspectStatement':
      if (stmt.body) {
        visitStatements(stmt.body, parentScene, scenes, references);
      }
      break;
    default:
      break;
  }
}

function visitStatements(
  statements: ReadonlyArray<StatementAST | SceneASTNode>,
  parentScene: string,
  scenes: SceneEntry[],
  references: SceneReference[],
): void {
  for (const stmt of statements) {
    visitStatement(stmt, parentScene, scenes, references);
  }
}

/**
 * Xây dựng chỉ mục khai báo scene và tham chiếu nhảy/gọi từ AST (nhận cả AST đã gộp và AST thô).
 */
export function buildSceneIndex(ast: ProgramAST): SceneIndex {
  const scenes: SceneEntry[] = [];
  const references: SceneReference[] = [];

  for (const scene of ast.scenes) {
    if (scene.loc) {
      scenes.push(toSceneEntry(scene.name, scene.loc.fileId, scene.loc.line));
    }
    visitStatements(scene.body, parentSceneScope(scene.name), scenes, references);
  }

  return { scenes, references };
}
