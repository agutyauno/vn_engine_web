import { Compiler, type AssetReference } from '@vn-engine/dsl-compiler';
import type { ScriptFile, Instruction, EngineDiagnostic, AssetRef } from '@vn-engine/shared-types';
import { toEngineDiagnostics } from './compilerDiagnostics';
import { buildSceneIndex, type SceneIndex } from './sceneIndex';

export interface CompilerWorkerRequest {
  requestId: number;
  files: ScriptFile[];
  options?: {
    assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
  };
}

export interface CompilerWorkerResponse {
  requestId: number;
  success: boolean;
  bytecode?: Instruction[];
  diagnostics: EngineDiagnostic[];
  assetReferences?: AssetReference[];
  sceneIndex?: SceneIndex;
}

const compiler = new Compiler();

self.onmessage = (event: MessageEvent<CompilerWorkerRequest>) => {
  const { requestId, files, options } = event.data;

  try {
    const result = compiler.compile(files, {
      assets: options?.assets,
    });

    const compilerDiagnostics = toEngineDiagnostics(result, requestId);
    const sceneIndex = result.ast !== undefined ? buildSceneIndex(result.ast) : undefined;

    if (result.success && result.program) {
      const response: CompilerWorkerResponse = {
        requestId,
        success: true,
        bytecode: result.program,
        diagnostics: compilerDiagnostics,
        ...(result.assetReferences !== undefined
          ? { assetReferences: result.assetReferences }
          : {}),
        ...(sceneIndex !== undefined ? { sceneIndex } : {}),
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
