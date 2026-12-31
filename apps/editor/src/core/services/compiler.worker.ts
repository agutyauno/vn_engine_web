import { Compiler, type AssetReference } from '@vn-engine/dsl-compiler';
import type {
  ScriptFile,
  Instruction,
  EngineDiagnostic,
  AssetRef,
  RouteMap,
} from '@vn-engine/shared-types';
import { toEngineDiagnostics } from './compilerDiagnostics';
import type { RouteLayout } from './routeLayout';
import { tryBuildRouteOutput, type RouteLayoutCache } from './routeOutput';
import { buildSceneIndex, type SceneIndex } from './sceneIndex';

export interface CompilerWorkerRequest {
  requestId: number;
  files: ScriptFile[];
  options?: {
    assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
    entryScene?: string;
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
  routeLayout?: RouteLayout;
}

const compiler = new Compiler();
let routeLayoutCache: RouteLayoutCache | null = null;

self.onmessage = (event: MessageEvent<CompilerWorkerRequest>) => {
  const { requestId, files, options } = event.data;

  try {
    const result = compiler.compile(files, {
      assets: options?.assets,
    });

    const compilerDiagnostics = toEngineDiagnostics(result, requestId);
    const sceneIndex = result.ast !== undefined ? buildSceneIndex(result.ast) : undefined;

    if (result.success && result.program) {
      const routeOutput = tryBuildRouteOutput(
        result.program,
        files,
        options?.entryScene,
        routeLayoutCache,
      );
      if (routeOutput !== null) {
        routeLayoutCache = routeOutput.cache;
      }
      const response: CompilerWorkerResponse = {
        requestId,
        success: true,
        bytecode: result.program,
        diagnostics: compilerDiagnostics,
        ...(result.assetReferences !== undefined
          ? { assetReferences: result.assetReferences }
          : {}),
        ...(sceneIndex !== undefined ? { sceneIndex } : {}),
        ...(routeOutput !== null
          ? { routeMap: routeOutput.routeMap, routeLayout: routeOutput.routeLayout }
          : {}),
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
