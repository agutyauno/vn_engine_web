import { useEffect, useRef, useCallback } from 'react';
import type { Instruction, Project } from '@vn-engine/shared-types';
import { useProjectStore } from '../core/stores/projectStore';
import { useRouteMapStore } from '../core/stores/routeMapStore';
import { useSceneIndexStore } from '../core/stores/sceneIndexStore';
import { buildHotReloadPayload } from '../core/services/hotReloadPayload';
import { commitCompileOutput } from '../core/services/compileOutput';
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
  const prevTitleSettingsRef = useRef<Project['titleSettings']>(undefined);
  const prevEntrySceneRef = useRef<Project['entryScene']>(undefined);
  const prevRequireExplicitEndingsRef = useRef<boolean>(false);
  const compileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runCompile = useCallback(
    async (currentProject: Project) => {
      // 1. DSL Compilation
      const output = await compilerService.compile(currentProject.files, {
        assets: currentProject.assets,
        entryScene: currentProject.entryScene,
        requireExplicitSceneEndings: currentProject.editorSettings?.requireExplicitSceneEndings,
      });

      // Bỏ qua kết quả nếu đã đổi project hoặc có yêu cầu mới hơn
      if (
        useProjectStore.getState().project?.id !== currentProject.id ||
        output.requestId < compilerService.getLatestRequestId()
      ) {
        return;
      }

      // 2. Ghi diagnostics & chỉ mục asset dùng chung
      commitCompileOutput(currentProject, output);

      // 3. Hot reload if compilation succeeded
      if (output.success && output.bytecode) {
        lastBytecodeRef.current = output.bytecode;
        previewBridge.hotReload(buildHotReloadPayload(currentProject, output.bytecode));
      }
    },
    [compilerService, previewBridge],
  );

  useEffect(() => {
    if (!project) {
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
        compileTimerRef.current = null;
      }
      if (prevProjectRef.current) {
        prevProjectRef.current = null;
        prevFilesRef.current = null;
        prevAssetsRef.current = null;
        prevTitleSettingsRef.current = undefined;
        prevEntrySceneRef.current = undefined;
        prevRequireExplicitEndingsRef.current = false;
        useSceneIndexStore.getState().reset();
        useRouteMapStore.getState().reset();
      }
      return;
    }

    // Biên dịch ngay khi mới mount hoặc vừa chuyển sang project khác
    if (!prevProjectRef.current || prevProjectRef.current.id !== project.id) {
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
        compileTimerRef.current = null;
      }
      if (prevProjectRef.current && prevProjectRef.current.id !== project.id) {
        useSceneIndexStore.getState().reset();
        useRouteMapStore.getState().reset();
      }
      prevProjectRef.current = project;
      prevFilesRef.current = project.files;
      prevAssetsRef.current = project.assets;
      prevTitleSettingsRef.current = project.titleSettings;
      prevEntrySceneRef.current = project.entryScene;
      prevRequireExplicitEndingsRef.current =
        project.editorSettings?.requireExplicitSceneEndings === true;

      void runCompile(project);
      return;
    }

    const requireExplicitEndings = project.editorSettings?.requireExplicitSceneEndings === true;
    const filesChanged = project.files !== prevFilesRef.current;
    const assetsChanged = project.assets !== prevAssetsRef.current;
    const titleSettingsChanged = project.titleSettings !== prevTitleSettingsRef.current;
    const entrySceneChanged = project.entryScene !== prevEntrySceneRef.current;
    const requireExplicitEndingsChanged =
      requireExplicitEndings !== prevRequireExplicitEndingsRef.current;

    prevProjectRef.current = project;
    prevFilesRef.current = project.files;
    prevAssetsRef.current = project.assets;
    prevTitleSettingsRef.current = project.titleSettings;
    prevEntrySceneRef.current = project.entryScene;
    prevRequireExplicitEndingsRef.current = requireExplicitEndings;

    if (filesChanged) {
      useSceneIndexStore.getState().markStale();
      if (compileTimerRef.current) {
        clearTimeout(compileTimerRef.current);
      }
      compileTimerRef.current = setTimeout(() => {
        compileTimerRef.current = null;
        void runCompile(project);
      }, debounceMs);
    } else if (
      assetsChanged ||
      titleSettingsChanged ||
      entrySceneChanged ||
      requireExplicitEndingsChanged
    ) {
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
