import { useEffect, useRef, useCallback } from 'react';
import type { Instruction, Project } from '@vn-engine/shared-types';
import { useProjectStore } from '../core/stores/projectStore';
import { useDiagnosticsStore } from '../core/stores/diagnosticsStore';
import { buildHotReloadPayload } from '../core/services/hotReloadPayload';
import { buildAssetUsageIndex } from '../core/services/assetUsage';
import type { PreviewBridge } from '../core/services/previewBridge';
import type { CompilerService } from '../core/services/compilerService';

export interface UseCompilerPipelineOptions {
  compilerService: CompilerService;
  previewBridge: PreviewBridge;
  debounceMs?: number;
}

export function useCompilerPipeline(options: UseCompilerPipelineOptions): void {
  const { compilerService, previewBridge, debounceMs = 200 } = options;

  const project = useProjectStore(s => s.project);

  const lastBytecodeRef = useRef<Instruction[] | null>(null);
  const prevProjectRef = useRef<Project | null>(null);
  const prevFilesRef = useRef<Project['files'] | null>(null);
  const prevAssetsRef = useRef<Project['assets'] | null>(null);
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runCompile = useCallback(
    async (currentProject: Project) => {
      // 1. DSL Compilation
      const output = await compilerService.compile(currentProject.files, {
        assets: currentProject.assets,
      });

      // Bỏ qua kết quả nếu đã đổi project hoặc có yêu cầu mới hơn
      if (
        useProjectStore.getState().project?.id !== currentProject.id ||
        output.requestId < compilerService.getLatestRequestId()
      ) {
        return;
      }

      // 2. Atomic Batch Update for Diagnostics (loại bỏ re-render kép)
      useDiagnosticsStore.getState().setAllDiagnostics(output.diagnostics, []);

      // 3. Update Asset Usage Index (single calculation per compile)
      const usageIndex =
        output.assetReferences !== undefined
          ? buildAssetUsageIndex(
              output.assetReferences,
              currentProject.assets,
              currentProject.titleSettings,
            )
          : null;
      useProjectStore.getState().applyAssetUsage(usageIndex, currentProject.files);

      // 4. Hot reload if compilation succeeded
      if (output.success && output.bytecode) {
        lastBytecodeRef.current = output.bytecode;
        previewBridge.hotReload(buildHotReloadPayload(currentProject, output.bytecode));
      }
    },
    [compilerService, previewBridge],
  );

  useEffect(() => {
    if (!project) {
      return;
    }

    // Initial Mount Compilation
    if (!prevProjectRef.current) {
      prevProjectRef.current = project;
      prevFilesRef.current = project.files;
      prevAssetsRef.current = project.assets;

      void runCompile(project);
      return;
    }

    const filesChanged = project.files !== prevFilesRef.current;
    const assetsChanged = project.assets !== prevAssetsRef.current;

    prevProjectRef.current = project;
    prevFilesRef.current = project.files;
    prevAssetsRef.current = project.assets;

    if (filesChanged) {
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
      }
      compileTimerRef.current = setTimeout(() => {
        compileTimerRef.current = null;
        void runCompile(project);
      }, debounceMs);
    } else if (assetsChanged) {
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
        compileTimerRef.current = null;
      }
      void runCompile(project);
    }
  }, [project, debounceMs, runCompile]);

  useEffect(() => {
    return () => {
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
      }
    };
  }, []);
}
