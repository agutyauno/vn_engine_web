import { Compiler, type AssetReference } from '@vn-engine/dsl-compiler';
import type {
  ScriptFile,
  Instruction,
  EngineDiagnostic,
  AssetRef,
  RouteMap,
} from '@vn-engine/shared-types';
import { toEngineDiagnostics, toUnreachableSceneDiagnostics } from './compilerDiagnostics';
import { tryBuildRouteMap } from './routeOutput';
import { buildSceneIndex, type SceneIndex } from './sceneIndex';
import { resolveEntrySceneName } from '../utils/entryScene';

export interface CompilerWorkerRequest {
  requestId: number;
  files: ScriptFile[];
  options?: {
    assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
    entryScene?: string;
    requireExplicitSceneEndings?: boolean;
  };
}

export interface CompilerWorkerResponse {
  requestId: number;
  success: boolean;
  bytecode?: Instruction[];
  diagnostics: EngineDiagnostic[];
  assetReferences?: AssetReference[];
  sceneIndex?: SceneIndex;
  routeMap?: RouteMap;
}

const compiler = new Compiler();

self.onmessage = (event: MessageEvent<CompilerWorkerRequest>) => {
  const { requestId, files, options } = event.data;

  try {
    const result = compiler.compile(files, {
      assets: options?.assets,
      resolveEntryScene: program =>
        resolveEntrySceneName({ entryScene: options?.entryScene, files }, program),
      requireExplicitSceneEndings: options?.requireExplicitSceneEndings,
    });

    const compilerDiagnostics = toEngineDiagnostics(result, requestId);
    const sceneIndex = result.ast !== undefined ? buildSceneIndex(result.ast) : undefined;

    if (result.success && result.program) {
      const routeMap = tryBuildRouteMap(result.program, files, options?.entryScene);
      const diagnostics =
        routeMap !== null
          ? [
              ...compilerDiagnostics,
              ...toUnreachableSceneDiagnostics(routeMap, result.program, requestId),
            ]
          : compilerDiagnostics;
      const response: CompilerWorkerResponse = {
        requestId,
        success: true,
        bytecode: result.program,
        diagnostics,
        ...(result.assetReferences !== undefined
          ? { assetReferences: result.assetReferences }
          : {}),
        ...(sceneIndex !== undefined ? { sceneIndex } : {}),
        ...(routeMap !== null ? { routeMap } : {}),
      };
      self.postMessage(response);
    } else {
      const response: CompilerWorkerResponse = {
        requestId,
        success: false,
        bytecode: undefined,
        diagnostics: compilerDiagnostics,
        ...(result.assetReferences !== undefined
          ? { assetReferences: result.assetReferences }
          : {}),
        ...(sceneIndex !== undefined ? { sceneIndex } : {}),
      };
      self.postMessage(response);
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const response: CompilerWorkerResponse = {
      requestId,
      success: false,
      bytecode: undefined,
      diagnostics: [
        {
          id: `diag-worker-err-${requestId}`,
          timestamp: Date.now(),
          category: 'compiler',
          severity: 'error',
          message: errorMessage,
        },
      ],
    };
    self.postMessage(response);
  }
};
