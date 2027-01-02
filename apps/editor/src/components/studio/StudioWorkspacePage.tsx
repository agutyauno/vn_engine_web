import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { findSceneAtLine } from '@vn-engine/dsl-compiler';
import type {
  AssetRef,
  AssetCategory,
  EngineDiagnostic,
  Instruction,
  Project,
  RouteWaypoint,
  ScriptFile,
} from '@vn-engine/shared-types';
import type {
  DraftSnapshot,
  DraftSnapshotRepository,
  ProjectRepository,
} from '../../core/contracts/repository';
import { StudioSidetab } from './StudioSidetab';
import { FileExplorerPane } from './FileExplorerPane';
import { SceneOutline } from './SceneOutline';
import { StudioHeader } from './StudioHeader';
import { AssetLibraryPane } from './AssetLibraryPane';
import { calculateVariableInsertion } from '../../core/services/quickFixService';
import { EditorTabBar, EditorBreadcrumb } from './EditorTabBar';
import { MonacoEditorContainer, type MonacoEditorHandle } from './MonacoEditorContainer';
import { DockDrawer, type DrawerTab } from './DockDrawer';
import { DockProblemsTable, type DiagnosticItem } from './DockProblemsTable';
import { RuntimeCheatInjector } from './RuntimeCheatInjector';
import { ConsoleLogStream } from './ConsoleLogStream';
import { ProjectSettingsModal } from './ProjectSettingsModal';
import {
  ExportWizardModal,
  type ExportMissingAssetItem,
  type ExportTarget,
} from './ExportWizardModal';
import { ColumnSplitter } from './ColumnSplitter';
import { RouteMapPane } from './RouteMapPane';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import { SafeDeleteScriptModal } from './SafeDeleteScriptModal';
import { DraftRecoveryModal } from './DraftRecoveryModal';
import { ShortcutsHelpModal } from './ShortcutsHelpModal';
import { useProjectStore, type DeleteAssetsResult } from '../../core/stores/projectStore';
import { useEditorUIStore, type StageMode } from '../../core/stores/uiStore';
import { useDiagnosticsStore } from '../../core/stores/diagnosticsStore';
import { usePreviewStore } from '../../core/stores/livePreviewStore';
import { useSceneIndexStore } from '../../core/stores/sceneIndexStore';
import { useRouteMapStore } from '../../core/stores/routeMapStore';
import { useToastStore } from '../../core/stores/toastStore';
import { useCompilerPipeline } from '../../hooks/useCompilerPipeline';
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { useDraftSnapshot } from '../../hooks/useDraftSnapshot';
import { CompilerService, type CompileOutput } from '../../core/services/compilerService';
import { commitCompileOutput } from '../../core/services/compileOutput';
import {
  PreviewBridge,
  buildPreviewUrl,
  resolvePreviewUrl,
} from '../../core/services/previewBridge';
import {
  buildHotReloadPayload,
  type HotReloadPayloadExtra,
} from '../../core/services/hotReloadPayload';
import { toRouteWaypoints } from '../../core/services/routePins';
import { type EditorDiagnostic } from '../../core/services/reconciliation';
import { buildPublishedGameZip } from '../../core/services/publishedBundle';
import { loadRuntimeFiles } from '../../core/services/runtimePackage';
import { buildProjectBackup } from '../../core/services/projectBackup';
import { requestPersistentStorage } from '../../core/services/storagePersistence';
import { shouldOfferDraft } from '../../core/services/draftSnapshot';
import { backupFileName, fileSlug, triggerFileDownload } from '../../core/utils/download';
import { resolveEntryFileId } from '../../core/utils/entryFile';

const ASSET_CATEGORIES: ReadonlyArray<AssetCategory> = [
  'background',
  'sprite',
  'bgm',
  'sfx',
  'voice',
  'ui',
];

const STAGE_MODE_OPTIONS: ReadonlyArray<{ mode: StageMode; label: string }> = [
  { mode: 'code', label: 'Code' },
  { mode: 'split', label: 'Split' },
  { mode: 'route', label: 'Route Map' },
];

function reportLaunchError(message: string): void {
  usePreviewStore.getState().appendConsoleLog('error', message);
  useToastStore.getState().show({
    variant: 'error',
    message,
  });
}

function toAssetCategory(value: unknown): AssetCategory | undefined {
  return typeof value === 'string' ? ASSET_CATEGORIES.find(c => c === value) : undefined;
}

function collectMissingAssetWarnings(
  diagnostics: ReadonlyArray<EngineDiagnostic>,
  files: ReadonlyArray<ScriptFile>,
): ExportMissingAssetItem[] {
  const fileNamesById = new Map(files.map(f => [f.id, f.name]));
  const missing: ExportMissingAssetItem[] = [];
  for (const diag of diagnostics) {
    if (diag.code !== 'W_ASSET_MISSING') continue;
    const targetId = diag.quickFix?.targetId;
    if (!targetId) continue;
    const fileName = diag.fileId ? (fileNamesById.get(diag.fileId) ?? diag.fileId) : undefined;
    missing.push({
      id: targetId,
      ...(fileName !== undefined ? { fileName } : {}),
      ...(diag.line !== undefined ? { line: diag.line } : {}),
    });
  }
  return missing;
}

export interface StudioWorkspacePageProps {
  projectId: string;
  repository: ProjectRepository;
  draftSnapshotRepository?: DraftSnapshotRepository;
  initialProject?: Project;
  onBackToHub?: () => void;
  onQuickPlay?: () => void;
  onRunFromCursor?: () => void;
  onOpenSettings?: () => void;
  onExport?: () => void;
}

interface StudioWatchPanelProps {
  onInjectVariable: (name: string, value: unknown) => void;
}

const StudioWatchPanel: React.FC<StudioWatchPanelProps> = ({ onInjectVariable }) => {
  const watchedVariables = usePreviewStore(s => s.watchedVariables);
  const watchedLocalVariables = usePreviewStore(s => s.watchedLocalVariables);
  const connectionStatus = usePreviewStore(s => s.connectionStatus);
  return (
    <RuntimeCheatInjector
      variables={watchedVariables}
      localVariables={watchedLocalVariables}
      connectionStatus={connectionStatus}
      onInjectVariable={onInjectVariable}
    />
  );
};

const StudioConsolePanel: React.FC = () => {
  const consoleLogs = usePreviewStore(s => s.consoleLogs);
  const clearConsoleLogs = usePreviewStore(s => s.clearConsoleLogs);
  return <ConsoleLogStream logs={consoleLogs} onClearLogs={clearConsoleLogs} />;
};

export const StudioWorkspacePage: React.FC<StudioWorkspacePageProps> = ({
  projectId,
  repository,
  draftSnapshotRepository,
  initialProject,
  onBackToHub,
  onQuickPlay,
  onRunFromCursor,
  onOpenSettings,
  onExport,
}) => {
  // --- Project Store Hook Injection ---
  const project = useProjectStore(s => s.project);
  const lastSavedProject = useProjectStore(s => s.lastSavedProject);
  const assetUsage = useProjectStore(s => s.assetUsage);
  const assetUsageStale = useProjectStore(s => s.assetUsageStale);
  const isDirty = useProjectStore(s => s.isDirty);
  const isSaving = useProjectStore(s => s.isSaving);
  const dirtyFileIds = useProjectStore(s => s.dirtyFileIds);
  const updateFileContent = useProjectStore(s => s.updateFileContent);
  const saveProject = useProjectStore(s => s.saveProject);
  const updateProjectMetadata = useProjectStore(s => s.updateProjectMetadata);
  const createFile = useProjectStore(s => s.createFile);
  const renameFile = useProjectStore(s => s.renameFile);
  const deleteFile = useProjectStore(s => s.deleteFile);
  const revertFile = useProjectStore(s => s.revertFile);
  const saveAsset = useProjectStore(s => s.saveAsset);
  const deleteAsset = useProjectStore(s => s.deleteAsset);
  const renameAsset = useProjectStore(s => s.renameAsset);
  const renameSprite = useProjectStore(s => s.renameSprite);
  const deleteSprite = useProjectStore(s => s.deleteSprite);
  const deleteAssets = useProjectStore(s => s.deleteAssets);
  const setAssetsCategory = useProjectStore(s => s.setAssetsCategory);

  // --- UI Store Hook Injection ---
  const navWidth = useEditorUIStore(s => s.navWidth);
  const drawerHeight = useEditorUIStore(s => s.drawerHeight);
  const stageMode = useEditorUIStore(s => s.stageMode);
  const routePaneWidth = useEditorUIStore(s => s.routePaneWidth);
  const setNavWidth = useEditorUIStore(s => s.setNavWidth);
  const setDrawerHeight = useEditorUIStore(s => s.setDrawerHeight);
  const setStageMode = useEditorUIStore(s => s.setStageMode);
  const setRoutePaneWidth = useEditorUIStore(s => s.setRoutePaneWidth);

  const activeTab = useEditorUIStore(s => s.activeTab);
  const setActiveTab = useEditorUIStore(s => s.setActiveTab);
  const toggleSidebar = useEditorUIStore(s => s.toggleSidebar);
  const activeFileId = useEditorUIStore(s => s.activeFileId);
  const openFileIds = useEditorUIStore(s => s.openFileIds);
  const selectTab = useEditorUIStore(s => s.selectTab);
  const isDrawerOpen = useEditorUIStore(s => s.isDrawerOpen);
  const toggleDrawer = useEditorUIStore(s => s.toggleDrawer);
  const cursorJumpTarget = useEditorUIStore(s => s.cursorJumpTarget);
  const setCursorJumpTarget = useEditorUIStore(s => s.setCursorJumpTarget);

  const isSettingsOpen = useEditorUIStore(s => s.isSettingsOpen);
  const setSettingsOpen = useEditorUIStore(s => s.setSettingsOpen);
  const isShortcutsOpen = useEditorUIStore(s => s.isShortcutsOpen);
  const setShortcutsOpen = useEditorUIStore(s => s.setShortcutsOpen);
  const isUnsavedModalOpen = useEditorUIStore(s => s.isUnsavedModalOpen);
  const pendingNavigationTarget = useEditorUIStore(s => s.pendingNavigationTarget);
  const triggerUnsavedGuard = useEditorUIStore(s => s.triggerUnsavedGuard);
  const resolveUnsavedGuard = useEditorUIStore(s => s.resolveUnsavedGuard);
  const previewStartMode = useEditorUIStore(s => s.previewStartMode);
  const setPreviewStartMode = useEditorUIStore(s => s.setPreviewStartMode);

  // --- Diagnostics Store Hook Injection ---
  const compilerDiagnostics = useDiagnosticsStore(s => s.compilerDiagnostics);
  const runtimeDiagnostics = useDiagnosticsStore(s => s.runtimeDiagnostics);
  const reconciliationDiagnostics = useDiagnosticsStore(s => s.reconciliationDiagnostics);
  const errorCount = useDiagnosticsStore(s => s.errorCount);
  const warningCount = useDiagnosticsStore(s => s.warningCount);

  // --- Live Preview Store Hook Injection ---
  const setIsPlaying = usePreviewStore(s => s.setIsPlaying);
  const connectionStatus = usePreviewStore(s => s.connectionStatus);
  const watchCount = usePreviewStore(
    s => Object.keys(s.watchedVariables).length + Object.keys(s.watchedLocalVariables).length,
  );
  const logCount = usePreviewStore(s => s.consoleLogs.length);
  const sceneIndex = useSceneIndexStore(s => s.index);
  const sceneIndexStatus = useSceneIndexStore(s => s.status);

  const currentProject = project ?? initialProject ?? null;

  // Local component states
  const [loading, setLoading] = useState<boolean>(!initialProject && !project);
  const [error, setError] = useState<string | null>(null);
  const [currentCursorLine, setCurrentCursorLine] = useState<number>(1);
  const [createScriptRequest, setCreateScriptRequest] = useState<number>(0);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportErrorMessage, setExportErrorMessage] = useState<string | undefined>(undefined);
  const [exportNoticeMessage, setExportNoticeMessage] = useState<string | undefined>(undefined);
  const [pendingMissingWebExport, setPendingMissingWebExport] = useState<{
    project: Project;
    program: Instruction[];
    missingAssets: ExportMissingAssetItem[];
  } | null>(null);
  const [pendingQuickFixAsset, setPendingQuickFixAsset] = useState<{
    id: string;
    category?: AssetCategory;
    requestId: number;
    pickerOpened?: boolean;
  } | null>(null);
  const quickFixRequestIdRef = useRef(0);
  const [pendingDraft, setPendingDraft] = useState<DraftSnapshot | null>(null);
  const [pendingDeleteFileId, setPendingDeleteFileId] = useState<string | null>(null);
  const [isSavingUnsavedGuard, setIsSavingUnsavedGuard] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('problems');

  // Pop-out Window Reference
  const popoutWindowRef = useRef<Window | null>(null);
  // Lưu extra của lần bấm chạy gần nhất để trang mới của cửa sổ tái sử dụng
  // vẫn nhận đủ khi trang cũ trả PLAYER_READY trước và lấy hết pendingProgram.
  const lastLaunchRef = useRef<{ program: Instruction[]; extra: HotReloadPayloadExtra } | null>(
    null,
  );

  // Pending navigation target callback for unsaved guard
  const pendingNavRef = useRef<(() => void) | null>(null);

  // Monaco Editor Container Handle
  const editorContainerRef = useRef<MonacoEditorHandle>(null);
  const pendingInsertSnippetRef = useRef<string | null>(null);
  const [isMonacoMounted, setIsMonacoMounted] = useState<boolean>(false);
  const stageBodyRef = useRef<HTMLDivElement>(null);
  const routePaneRef = useRef<HTMLDivElement>(null);

  const handleStageModeChange = useCallback(
    (nextMode: StageMode) => {
      if (nextMode === 'route') {
        pendingInsertSnippetRef.current = null;
        if (useEditorUIStore.getState().cursorJumpTarget !== null) {
          setCursorJumpTarget(null);
        }
      } else if (stageMode === 'route') {
        // Khi rời chế độ Route Map, khôi phục con trỏ Monaco về dòng đang nhớ
        setCursorJumpTarget({ line: currentCursorLine, col: 1 });
      }
      setStageMode(nextMode);
    },
    [stageMode, currentCursorLine, setCursorJumpTarget, setStageMode],
  );

  useEffect(() => {
    // Khi đang ở chế độ Route Map mà có đích nhảy con trỏ mới thì tự chuyển sang Split (AC-10b)
    if (stageMode === 'route' && cursorJumpTarget !== null) {
      setStageMode('split');
    }
  }, [stageMode, cursorJumpTarget, setStageMode]);

  const handleInsertSnippet = useCallback(
    (snippet: string) => {
      if (stageMode === 'route') {
        // Editor chưa mount ở chế độ Route Map: chuyển sang Split và chèn khi Monaco sẵn sàng
        pendingInsertSnippetRef.current = snippet;
        setCursorJumpTarget({ line: currentCursorLine, col: 1 });
        setStageMode('split');
        return;
      }
      editorContainerRef.current?.insertSnippet(snippet);
    },
    [stageMode, currentCursorLine, setCursorJumpTarget, setStageMode],
  );

  useEffect(() => {
    if (
      stageMode !== 'route' &&
      isMonacoMounted &&
      pendingInsertSnippetRef.current !== null &&
      editorContainerRef.current
    ) {
      const snippet = pendingInsertSnippetRef.current;
      pendingInsertSnippetRef.current = null;
      editorContainerRef.current.insertSnippet(snippet);
    }
  }, [stageMode, isMonacoMounted]);

  // --- Compiler Service & Preview Bridge Instances ---
  const compilerService = useMemo(() => new CompilerService(), []);
  const previewTarget = useMemo(() => resolvePreviewUrl(import.meta.env.VITE_PREVIEW_URL), []);
  const previewBridge = useMemo(
    () =>
      new PreviewBridge({
        targetWindow: () => {
          if (popoutWindowRef.current && !popoutWindowRef.current.closed) {
            return popoutWindowRef.current;
          }
          if (typeof document !== 'undefined') {
            const iframe = document.querySelector<HTMLIFrameElement>(
              'iframe[data-testid="preview-player-iframe"]',
            );
            if (iframe?.contentWindow) return iframe.contentWindow;
          }
          return null;
        },
        previewOrigin: previewTarget.origin,
        repository,
        getProjectId: () => useProjectStore.getState().project?.id,
        getProgramPayload: () => {
          const activeProgram = compilerService.getLatestProgram?.();
          const proj = useProjectStore.getState().project;
          if (activeProgram && activeProgram.length > 0 && proj) {
            const lastLaunch = lastLaunchRef.current;
            const matchesLastLaunch =
              lastLaunch !== null &&
              (lastLaunch.program === activeProgram ||
                JSON.stringify(lastLaunch.program) === JSON.stringify(activeProgram));
            return matchesLastLaunch
              ? buildHotReloadPayload(proj, activeProgram, lastLaunch.extra)
              : buildHotReloadPayload(proj, activeProgram);
          }
          return null;
        },
      }),
    [repository, previewTarget],
  );

  useEffect(() => {
    return () => {
      compilerService.terminate();
      previewBridge.dispose();
    };
  }, [compilerService, previewBridge]);

  useEffect(() => {
    usePreviewStore.getState().resetPreviewSession();
  }, [projectId]);

  const handleInjectVariable = useCallback(
    (name: string, value: unknown) => previewBridge.sendVariable(name, value),
    [previewBridge],
  );

  // Mount compiler pipeline
  useCompilerPipeline({
    compilerService,
    previewBridge,
    debounceMs: 200,
  });

  // Manual save
  const handleManualSave = useCallback(async () => {
    try {
      await saveProject(repository);
    } catch (err) {
      console.error('Failed to save project:', err);
    }
  }, [saveProject, repository]);

  // Close tab immediately with active tab fallback
  const closeTabImmediate = useCallback((fileId: string) => {
    const open = useEditorUIStore.getState().openFileIds;
    const index = open.indexOf(fileId);
    const nextOpen = open.filter(id => id !== fileId);
    let nextActive = useEditorUIStore.getState().activeFileId;
    if (nextActive === fileId) {
      nextActive = nextOpen[index] || nextOpen[index - 1] || nextOpen[0] || null;
    }
    useEditorUIStore.setState({
      openFileIds: nextOpen,
      activeFileId: nextActive,
    });
  }, []);

  // Close tab handler with unsaved changes guard
  const handleCloseTab = useCallback(
    (fileId: string) => {
      const currentDirtyIds = useProjectStore.getState().dirtyFileIds;
      if (currentDirtyIds.includes(fileId)) {
        triggerUnsavedGuard({ type: 'close-tab', fileId });
        return;
      }
      closeTabImmediate(fileId);
    },
    [triggerUnsavedGuard, closeTabImmediate],
  );

  const notifyPlayBlocked = useCallback(() => {
    usePreviewStore.getState().appendConsoleLog('error', 'Fix compile errors before playing');
    setDrawerTab('problems');
    useToastStore.getState().show({
      variant: 'error',
      message: 'Fix compile errors before playing',
      action: {
        label: 'Open Problems',
        run: () => {
          useEditorUIStore.getState().setDrawerOpen(true);
          setDrawerTab('problems');
        },
      },
    });
  }, []);

  // Pop-out Preview Launcher & Hot Reload Handlers
  const openOrFocusPopout = useCallback(
    async (targetOptions?: { scene?: string; line?: number }) => {
      if (!currentProject) return;

      let compileResult: CompileOutput;
      try {
        compileResult = await compilerService.compile(currentProject.files, {
          assets: currentProject.assets,
          forceSync: true,
          entryScene: currentProject.entryScene,
          requireExplicitSceneEndings: currentProject.editorSettings?.requireExplicitSceneEndings,
        });
      } catch (err) {
        console.error('[openOrFocusPopout] On-demand compilation error:', err);
        notifyPlayBlocked();
        return;
      }

      commitCompileOutput(currentProject, compileResult);

      if (!compileResult.success || !compileResult.bytecode) {
        notifyPlayBlocked();
        return;
      }

      const activeProgram = compileResult.bytecode;
      if (!activeProgram.some(instruction => instruction.type === 'SCENE')) {
        reportLaunchError('Nothing to play yet. Add a scene to your script first.');
        return;
      }

      const isRunFromCursor =
        targetOptions?.line !== undefined || targetOptions?.scene !== undefined;
      const startMode = isRunFromCursor ? 'scene' : previewStartMode;
      const targetFileId =
        targetOptions?.line !== undefined
          ? activeFileId ||
            useEditorUIStore.getState().activeFileId ||
            currentProject.files[0]?.id ||
            undefined
          : undefined;

      let routeWaypoints: RouteWaypoint[] | undefined;
      if (isRunFromCursor && compileResult.routeMap) {
        const { selectedScene, pins } = useRouteMapStore.getState();
        if (selectedScene !== null && pins.length > 0) {
          const targetScene =
            targetOptions?.scene !== undefined
              ? targetOptions.scene
              : targetOptions?.line !== undefined
                ? findSceneAtLine(activeProgram, targetOptions.line, targetFileId)
                : null;
          if (targetScene === selectedScene) {
            const computed = toRouteWaypoints(compileResult.routeMap, pins);
            if (computed.length > 0) {
              routeWaypoints = computed;
            }
          }
        }
      }

      const launchExtra: HotReloadPayloadExtra = {
        scene: targetOptions?.scene,
        line: targetOptions?.line,
        fileId: targetFileId,
        startMode,
        restart: isRunFromCursor ? undefined : true,
        routeWaypoints,
      };
      const payload = buildHotReloadPayload(currentProject, activeProgram, launchExtra);

      useDiagnosticsStore.getState().clearPlayerDiagnostics();

      const previewStore = usePreviewStore.getState();
      const isNewWindow = !popoutWindowRef.current || popoutWindowRef.current.closed;
      if (typeof window !== 'undefined') {
        if (isNewWindow) {
          const url = buildPreviewUrl(previewTarget.url, currentProject.id, {
            isPopout: true,
          });
          previewStore.setConnectionStatus('standby');
          let openedWindow: Window | null = null;
          try {
            openedWindow = window.open(
              url,
              'VN_Preview_Popout',
              'width=1280,height=720,menubar=no,toolbar=no,location=no,status=no',
            );
          } catch {
            openedWindow = null;
          }
          if (!openedWindow || openedWindow.closed) {
            popoutWindowRef.current = null;
            previewStore.setConnectionStatus('disconnected');
            setIsPlaying(false);
            previewStore.clearPendingProgram();
            reportLaunchError(
              'The browser blocked the player window. Allow pop-ups for this site, then press Play again.',
            );
            return;
          }
          popoutWindowRef.current = openedWindow;
        } else {
          popoutWindowRef.current?.focus?.();
        }
      }

      setIsPlaying(true);
      lastLaunchRef.current = { program: activeProgram, extra: launchExtra };
      // Đặt hotReload trước probeReady để pendingProgram giữ payload mới
      // đề phòng player trả PLAYER_READY ngay khi nhận QUERY_READY.
      previewBridge.hotReload(payload);
      // Chỉ probe khi mở cửa sổ mới hoặc chưa kết nối; gửi QUERY_READY khi đã kết nối
      // sẽ kích hoạt hot-reload dự phòng đè mất payload Play.
      if (isNewWindow || usePreviewStore.getState().connectionStatus !== 'connected') {
        previewBridge.probeReady();
      }
    },
    [
      currentProject,
      compilerService,
      previewBridge,
      previewTarget,
      setIsPlaying,
      previewStartMode,
      activeFileId,
      notifyPlayBlocked,
    ],
  );

  const handleQuickPlayAction = useCallback(() => {
    openOrFocusPopout();
    onQuickPlay?.();
  }, [openOrFocusPopout, onQuickPlay]);

  const handleTogglePreviewStartMode = useCallback(() => {
    setPreviewStartMode(previewStartMode === 'title' ? 'scene' : 'title');
  }, [previewStartMode, setPreviewStartMode]);

  const handleRunFromCursorAction = useCallback(() => {
    openOrFocusPopout({ line: currentCursorLine });
    onRunFromCursor?.();
  }, [openOrFocusPopout, currentCursorLine, onRunFromCursor]);

  // Global Keyboard Shortcuts
  useKeyboardShortcuts({
    onSave: handleManualSave,
    onTogglePlay: handleQuickPlayAction,
    onRunFromCursor: handleRunFromCursorAction,
    onToggleDrawer: toggleDrawer,
    onToggleSidebar: toggleSidebar,
    onOpenSettings: () => setSettingsOpen(true),
    onCloseTab: () => {
      if (activeFileId) {
        handleCloseTab(activeFileId);
      }
    },
    onOpenShortcuts: () => setShortcutsOpen(true),
  });

  // Native "Leave site?" prompt on close/reload while changes are unsaved
  useUnsavedChangesGuard();
  useDraftSnapshot(draftSnapshotRepository);

  const draftRepoRef = useRef(draftSnapshotRepository);
  draftRepoRef.current = draftSnapshotRepository;

  // Project id for which persistent storage was already requested in this mount, so a
  // StrictMode double-run of the load effect asks only once per project open.
  const persistRequestedForRef = useRef<string | null>(null);
  const requestPersistenceOnce = useCallback((id: string) => {
    if (persistRequestedForRef.current === id) return;
    persistRequestedForRef.current = id;
    void requestPersistentStorage();
  }, []);

  // Mount & Load Project
  useEffect(() => {
    setPendingDraft(null);
    setPendingDeleteFileId(null);
    setIsSavingUnsavedGuard(false);

    if (initialProject) {
      useProjectStore.getState().initProject(initialProject, repository);
      if (initialProject.files && initialProject.files.length > 0) {
        useEditorUIStore.setState({
          openFileIds: initialProject.files.map(f => f.id),
          activeFileId: initialProject.files[0]?.id ?? null,
          isDrawerOpen: true,
        });
      }
      setLoading(false);
      requestPersistenceOnce(projectId);
      return;
    }

    useProjectStore.getState().clearProject();

    let isMounted = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const loaded = await repository.getProject(projectId);
        if (!isMounted) return;
        if (loaded) {
          useProjectStore.getState().initProject(loaded, repository);
          if (loaded.files && loaded.files.length > 0) {
            useEditorUIStore.setState({
              openFileIds: loaded.files.map(f => f.id),
              activeFileId: loaded.files[0]?.id ?? null,
              isDrawerOpen: true,
            });
          }
          requestPersistenceOnce(projectId);

          const draftRepo = draftRepoRef.current;
          if (draftRepo) {
            void draftRepo
              .getSnapshot(projectId)
              .catch(() => null)
              .then(snapshot => {
                if (!isMounted || !snapshot) return;
                if (shouldOfferDraft(loaded, snapshot)) {
                  setPendingDraft(snapshot);
                } else {
                  void draftRepo.deleteSnapshot(projectId).catch(() => {});
                }
              });
          }
        } else {
          setError(`Project not found: ${projectId}`);
        }
      } catch (err: unknown) {
        if (!isMounted) return;
        setError(err instanceof Error ? err.message : 'Failed to load project');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    load();
    return () => {
      isMounted = false;
    };
  }, [projectId, repository, initialProject, requestPersistenceOnce]);

  const handleRestoreDraft = useCallback(() => {
    if (!pendingDraft) return;
    const files = pendingDraft.files;
    useProjectStore.getState().restoreDraftFiles(files);
    useEditorUIStore.setState({
      openFileIds: files.map(f => f.id),
      activeFileId: files[0]?.id ?? null,
    });
    setPendingDraft(null);
  }, [pendingDraft]);

  const handleDiscardDraft = useCallback(() => {
    const draftRepo = draftRepoRef.current;
    if (draftRepo) {
      void draftRepo.deleteSnapshot(projectId).catch(() => {});
    }
    setPendingDraft(null);
  }, [projectId]);

  // Safe Navigation Guard
  const handleBackToHub = useCallback(() => {
    if (useProjectStore.getState().isDirty) {
      pendingNavRef.current = () => onBackToHub?.();
      triggerUnsavedGuard({ type: 'project-hub' });
    } else {
      onBackToHub?.();
    }
  }, [onBackToHub, triggerUnsavedGuard]);

  const handleSaveAndContinue = useCallback(async () => {
    if (isSavingUnsavedGuard) return;
    const target = useEditorUIStore.getState().pendingNavigationTarget;
    setIsSavingUnsavedGuard(true);
    try {
      const saved = await saveProject(repository);
      if (!saved) {
        return;
      }
      if (useEditorUIStore.getState().pendingNavigationTarget !== target) {
        return;
      }
      const nav = pendingNavRef.current;
      pendingNavRef.current = null;
      resolveUnsavedGuard(true);
      if (target?.type === 'close-tab') {
        closeTabImmediate(target.fileId);
      } else {
        nav?.();
      }
    } finally {
      setIsSavingUnsavedGuard(false);
    }
  }, [isSavingUnsavedGuard, saveProject, repository, resolveUnsavedGuard, closeTabImmediate]);

  const handleDiscardAndContinue = useCallback(() => {
    if (isSavingUnsavedGuard) return;
    const target = useEditorUIStore.getState().pendingNavigationTarget;
    if (target?.type === 'close-tab') {
      revertFile(target.fileId);
      pendingNavRef.current = null;
      resolveUnsavedGuard(true);
      closeTabImmediate(target.fileId);
      return;
    }
    useProjectStore.setState({ isDirty: false, dirtyFileIds: [] });
    const nav = pendingNavRef.current;
    pendingNavRef.current = null;
    resolveUnsavedGuard(true);
    nav?.();
  }, [isSavingUnsavedGuard, revertFile, resolveUnsavedGuard, closeTabImmediate]);

  const handleCancelUnsaved = useCallback(() => {
    if (isSavingUnsavedGuard) return;
    pendingNavRef.current = null;
    resolveUnsavedGuard(false);
  }, [isSavingUnsavedGuard, resolveUnsavedGuard]);

  // Header Title Change
  const handleTitleChange = useCallback(
    async (newTitle: string) => {
      if (!project) return;
      updateProjectMetadata({ title: newTitle });
      try {
        await saveProject(repository);
      } catch (err) {
        console.error('Failed to update project title:', err);
      }
    },
    [project, updateProjectMetadata, saveProject, repository],
  );

  // Tab Selection
  const handleSelectTab = useCallback(
    (fileId: string) => {
      if (fileId !== useEditorUIStore.getState().activeFileId) {
        setCurrentCursorLine(1);
      }
      selectTab(fileId);
    },
    [selectTab],
  );

  const handleOutlineJumpToScene = useCallback(
    (fileId: string, line: number) => {
      selectTab(fileId);
      setCurrentCursorLine(line);
      setCursorJumpTarget({ line, col: 1 });
    },
    [selectTab, setCursorJumpTarget],
  );

  const handleOutlineRunScene = useCallback(
    (sceneName: string) => {
      void openOrFocusPopout({ scene: sceneName });
    },
    [openOrFocusPopout],
  );

  const handleNewScriptRequest = useCallback(() => {
    setActiveTab('scripts');
    setCreateScriptRequest(prev => prev + 1);
  }, [setActiveTab]);

  const handleCreateRequestHandled = useCallback(() => {
    setCreateScriptRequest(0);
  }, []);

  const handleJumpToReference = useCallback(
    (ref: { fileId: string; line: number; column: number }) => {
      if (ref.fileId) {
        handleSelectTab(ref.fileId);
      }
      setCursorJumpTarget({ line: ref.line, col: ref.column });
    },
    [handleSelectTab, setCursorJumpTarget],
  );

  // File Creation
  const handleCreateFile = useCallback(
    async (normalizedName: string) => {
      createFile(normalizedName);
      const updatedProject = useProjectStore.getState().project;
      if (updatedProject && updatedProject.files.length > 0) {
        const createdFile = updatedProject.files[updatedProject.files.length - 1];
        if (createdFile) {
          selectTab(createdFile.id);
        }
      }
      const saved = await saveProject(repository);
      if (saved) {
        useToastStore.getState().show({
          variant: 'success',
          message: `Created script '${normalizedName}'`,
        });
      }
    },
    [createFile, selectTab, saveProject, repository],
  );

  // File Renaming
  const handleRenameFile = useCallback(
    async (fileId: string, newName: string) => {
      renameFile(fileId, newName);
      const saved = await saveProject(repository);
      if (saved) {
        const finalName =
          useProjectStore.getState().project?.files.find(f => f.id === fileId)?.name ?? newName;
        useToastStore.getState().show({
          variant: 'success',
          message: `Renamed script to '${finalName}'`,
        });
      }
    },
    [renameFile, saveProject, repository],
  );

  // File Deletion (opens SafeDeleteScriptModal)
  const pendingDeleteFile = useMemo(
    () => currentProject?.files.find(f => f.id === pendingDeleteFileId) ?? null,
    [currentProject, pendingDeleteFileId],
  );

  const handleDeleteFile = useCallback((fileId: string) => {
    setPendingDeleteFileId(fileId);
  }, []);

  const handleCancelDeleteFile = useCallback(() => {
    setPendingDeleteFileId(null);
  }, []);

  const handleConfirmDeleteFile = useCallback(async () => {
    const file = pendingDeleteFile;
    if (!file) return;
    setPendingDeleteFileId(null);
    deleteFile(file.id);
    const stillExists = useProjectStore.getState().project?.files.some(f => f.id === file.id);
    if (stillExists) return;
    closeTabImmediate(file.id);
    const saved = await saveProject(repository);
    if (saved) {
      useToastStore.getState().show({
        variant: 'success',
        message: `Deleted script '${file.name}'`,
      });
    }
  }, [pendingDeleteFile, deleteFile, closeTabImmediate, saveProject, repository]);

  // Set Entry Scene
  const handleSetEntryScene = useCallback(
    async (fileName: string) => {
      updateProjectMetadata({ entryScene: fileName });
      try {
        await saveProject(repository);
      } catch (err) {
        console.error('Failed to update entry scene:', err);
      }
    },
    [updateProjectMetadata, saveProject, repository],
  );

  // Asset Management Handlers
  const handleAddAsset = useCallback(
    async (newAsset: AssetRef, fileBlob?: Blob) => {
      try {
        await saveAsset(newAsset, fileBlob);
        await saveProject(repository);
        setPendingQuickFixAsset(null);
      } catch (err) {
        console.error('Failed to persist asset:', err);
      }
    },
    [saveAsset, saveProject, repository],
  );

  const finalizeAssetDelete = useCallback(
    async (run: () => Promise<DeleteAssetsResult>) => {
      try {
        const result = await run();
        if (result.ok) {
          // Luôn lưu kể cả khi isDirty là false để sửa dữ liệu nếu Ctrl+S xen lúc chờ xoá
          await saveProject(repository);
          return;
        }
        if (result.reason === 'storage_error') {
          useToastStore.getState().show({
            variant: 'error',
            message: 'Failed to delete. No assets were removed.',
          });
        }
      } catch (err) {
        console.error('Failed to delete assets:', err);
      }
    },
    [saveProject, repository],
  );

  const handleDeleteAsset = useCallback(
    (assetId: string) => finalizeAssetDelete(() => deleteAsset(assetId)),
    [finalizeAssetDelete, deleteAsset],
  );

  const handleDeleteSprite = useCallback(
    (spriteName: string) => finalizeAssetDelete(() => deleteSprite(spriteName)),
    [finalizeAssetDelete, deleteSprite],
  );

  const handleDeleteAssets = useCallback(
    (ids: string[]) => finalizeAssetDelete(() => deleteAssets(ids)),
    [finalizeAssetDelete, deleteAssets],
  );

  const handleChangeAssetsCategory = useCallback(
    async (ids: string[], category: AssetCategory) => {
      try {
        setAssetsCategory(ids, category);
        await saveProject(repository);
      } catch (err) {
        console.error('Failed to change assets category:', err);
      }
    },
    [setAssetsCategory, saveProject, repository],
  );

  // Diagnostic Click & QuickFix
  const allDiagnostics = useMemo<DiagnosticItem[]>(() => {
    return [...compilerDiagnostics, ...reconciliationDiagnostics, ...runtimeDiagnostics];
  }, [compilerDiagnostics, reconciliationDiagnostics, runtimeDiagnostics]);

  const handleDiagnosticClick = useCallback(
    (diag: DiagnosticItem) => {
      let targetFileId = (diag as EditorDiagnostic).fileId;
      const fileName = (diag as EditorDiagnostic).fileName;
      if (!targetFileId && fileName && project) {
        const match = project.files.find(f => f.name === fileName);
        if (match) targetFileId = match.id;
      }
      if (targetFileId) {
        handleSelectTab(targetFileId);
      }
      if (diag.line) {
        setCursorJumpTarget({ line: diag.line, col: diag.col || 1 });
      }
    },
    [project, handleSelectTab, setCursorJumpTarget],
  );

  const handleQuickFix = useCallback(
    (diag: DiagnosticItem) => {
      const editorDiag = diag as EditorDiagnostic;
      if (editorDiag.quickFix?.type === 'create_asset') {
        const category = toAssetCategory(editorDiag.quickFix.prefillData?.category);
        quickFixRequestIdRef.current += 1;
        setPendingQuickFixAsset({
          id: editorDiag.quickFix.targetId,
          ...(category !== undefined ? { category } : {}),
          requestId: quickFixRequestIdRef.current,
        });
        setActiveTab('assets');
      } else if (editorDiag.quickFix?.type === 'define_variable') {
        const varName = editorDiag.quickFix.targetId;
        const currentProj = useProjectStore.getState().project;
        let targetFile = currentProj?.files.find(f => f.id === editorDiag.fileId);
        if (!targetFile && editorDiag.fileName && currentProj) {
          targetFile = currentProj.files.find(f => f.name === editorDiag.fileName);
        }
        if (!targetFile && currentProj && currentProj.files.length > 0) {
          const activeId = useEditorUIStore.getState().activeFileId;
          targetFile = currentProj.files.find(f => f.id === activeId) || currentProj.files[0];
        }
        if (targetFile) {
          const insResult = calculateVariableInsertion(
            targetFile.content,
            varName,
            'scene',
            editorDiag.line || 1,
          );
          const lines = targetFile.content.split('\n');
          lines.splice(insResult.insertLine - 1, 0, insResult.text.replace(/\n$/, ''));
          const newContent = lines.join('\n');
          updateFileContent(targetFile.id, newContent);
          handleSelectTab(targetFile.id);
          setCursorJumpTarget({ line: insResult.newCursorLine, col: 1 });
          saveProject(repository).catch(err =>
            console.error('Failed to save after quickfix:', err),
          );
        }
      }
    },
    [
      updateFileContent,
      handleSelectTab,
      setCursorJumpTarget,
      saveProject,
      repository,
      setActiveTab,
    ],
  );

  const handleRequestCreateAsset = useCallback(
    (targetId: string, category?: AssetCategory) => {
      const validCategory = toAssetCategory(category);
      quickFixRequestIdRef.current += 1;
      setPendingQuickFixAsset({
        id: targetId,
        ...(validCategory !== undefined ? { category: validCategory } : {}),
        requestId: quickFixRequestIdRef.current,
      });
      setActiveTab('assets');
    },
    [setActiveTab],
  );

  // Settings & Export Handlers
  const handleOpenSettingsModal = useCallback(() => {
    setSettingsOpen(true);
    onOpenSettings?.();
  }, [setSettingsOpen, onOpenSettings]);

  const handleSaveSettings = useCallback(
    async (updated: Project) => {
      setSettingsOpen(false);
      useProjectStore.setState({ project: updated, isDirty: true });
      const saved = await saveProject(repository);
      if (saved) {
        useToastStore.getState().show({
          variant: 'success',
          message: 'Project settings saved',
        });
      }
    },
    [setSettingsOpen, saveProject, repository],
  );

  const handleOpenExportModal = useCallback(() => {
    setExportErrorMessage(undefined);
    setExportNoticeMessage(undefined);
    setPendingMissingWebExport(null);
    setIsExporting(false);
    setIsExportOpen(true);
    onExport?.();
  }, [onExport]);

  const handleCloseExportModal = useCallback(() => {
    setExportErrorMessage(undefined);
    setExportNoticeMessage(undefined);
    setPendingMissingWebExport(null);
    setIsExporting(false);
    setIsExportOpen(false);
  }, []);

  const finalizeWebExport = useCallback(
    async (activeProject: Project, program: Instruction[]) => {
      const slug = fileSlug(activeProject.title);
      const runtime = await loadRuntimeFiles({
        fetchFn: url => fetch(url, { cache: 'no-cache' }),
        baseUrl: new URL(`${import.meta.env.BASE_URL}runtime/`, window.location.href).href,
      });
      if (runtime.kind === 'error') {
        setExportErrorMessage(runtime.message);
        return;
      }

      const { zip, warnings, includesRuntime, limitWarnings } = await buildPublishedGameZip({
        project: activeProject,
        program,
        getAssetBlob: id => repository.getAssetBlob(activeProject.id, id),
        runtimeFiles: runtime.kind === 'ok' ? runtime.files : undefined,
      });

      const zipBlob = new Blob([new Uint8Array(zip)], { type: 'application/zip' });
      triggerFileDownload(zipBlob, `${slug}_web.zip`);
      setExportErrorMessage(undefined);

      // Asset bị bỏ khỏi gói phải được báo cho tác giả, không chỉ ghi console
      const notices: string[] = [...warnings];
      if (!includesRuntime) {
        notices.push(
          'Runtime not bundled. Run `pnpm build` to include the player. This ZIP only contains project.json and game-assets/.',
        );
      }
      for (const limitWarning of limitWarnings) {
        notices.push(limitWarning.message);
      }
      if (notices.length > 0) {
        // Giữ wizard mở để người dùng đọc thông báo; file ZIP vẫn đã được tải về
        setExportNoticeMessage(notices.join('\n'));
      } else {
        setIsExportOpen(false);
      }
    },
    [repository],
  );

  const handlePerformExport = useCallback(
    async (target: ExportTarget) => {
      const activeProject = project ?? currentProject;
      if (!activeProject) return;

      if (target === 'web') {
        setIsExporting(true);
        setExportErrorMessage(undefined);
        setExportNoticeMessage(undefined);
        setPendingMissingWebExport(null);
        try {
          const compileResult = await compilerService.compile(activeProject.files, {
            assets: activeProject.assets,
            forceSync: true,
            entryScene: activeProject.entryScene,
            requireExplicitSceneEndings: activeProject.editorSettings?.requireExplicitSceneEndings,
          });
          commitCompileOutput(activeProject, compileResult);

          if (!compileResult.success || !compileResult.bytecode) {
            const firstError = compileResult.diagnostics.find(d => d.severity === 'error');
            setExportErrorMessage(
              firstError?.message ||
                'Compilation failed. Please fix syntax errors before exporting.',
            );
            return;
          }

          const missingAssets = collectMissingAssetWarnings(
            compileResult.diagnostics,
            activeProject.files,
          );
          if (missingAssets.length > 0) {
            setPendingMissingWebExport({
              project: activeProject,
              program: compileResult.bytecode,
              missingAssets,
            });
            return;
          }

          await finalizeWebExport(activeProject, compileResult.bytecode);
        } catch (err) {
          console.error('Failed to export web package:', err);
          setExportErrorMessage(
            err instanceof Error ? err.message : 'Failed to generate web release package.',
          );
        } finally {
          setIsExporting(false);
        }
        return;
      }

      if (target === 'backup') {
        setIsExporting(true);
        setExportErrorMessage(undefined);
        setExportNoticeMessage(undefined);
        try {
          const { zip, warnings } = await buildProjectBackup({
            project: activeProject,
            getAssetBlob: id => repository.getAssetBlob(activeProject.id, id),
          });
          triggerFileDownload(
            new Blob([new Uint8Array(zip)], { type: 'application/zip' }),
            backupFileName(activeProject.title),
          );
          if (warnings.length > 0) {
            // Giữ wizard mở để người dùng đọc cảnh báo; file ZIP vẫn đã được tải về
            setExportNoticeMessage(warnings.join('\n'));
          } else {
            setIsExportOpen(false);
          }
        } catch (err) {
          console.error('Failed to export backup:', err);
          setExportErrorMessage(err instanceof Error ? err.message : 'Failed to export backup.');
        } finally {
          setIsExporting(false);
        }
        return;
      }
    },
    [project, currentProject, compilerService, repository, finalizeWebExport],
  );

  const handleConfirmMissingAssets = useCallback(async () => {
    if (!pendingMissingWebExport) return;
    const { project: pendingProject, program } = pendingMissingWebExport;
    setPendingMissingWebExport(null);
    setIsExporting(true);
    setExportErrorMessage(undefined);
    setExportNoticeMessage(undefined);
    try {
      await finalizeWebExport(pendingProject, program);
    } catch (err) {
      console.error('Failed to export web package:', err);
      setExportErrorMessage(
        err instanceof Error ? err.message : 'Failed to generate web release package.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [pendingMissingWebExport, finalizeWebExport]);

  const handleCancelMissingAssets = useCallback(() => {
    setPendingMissingWebExport(null);
  }, []);

  const entryFileId = useMemo(
    () => (currentProject ? resolveEntryFileId(currentProject, sceneIndex) : null),
    [currentProject, sceneIndex],
  );

  const memoizedDirtyFileIds = useMemo(() => new Set(dirtyFileIds), [dirtyFileIds]);

  if (loading) {
    return (
      <div
        data-testid="studio-loading-state"
        className="flex h-screen w-screen items-center justify-center bg-tf-tray text-tf-sm text-tf-muted font-tf-mono"
      >
        Loading project workspace...
      </div>
    );
  }

  if (error || (!project && !loading)) {
    return (
      <div
        data-testid="studio-error-state"
        className="flex h-screen w-screen flex-col items-center justify-center bg-tf-tray text-tf-sm text-tf-danger font-tf-mono gap-4"
      >
        <span>{error ?? 'Project not found.'}</span>
        {onBackToHub && (
          <button
            type="button"
            data-testid="btn-error-back-hub"
            onClick={onBackToHub}
            className="rounded-[7px] border border-tf-border-strong bg-tf-card px-4 py-2 text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover transition"
          >
            Back to Hub
          </button>
        )}
      </div>
    );
  }

  const currentActiveFileId = activeFileId;
  const activeFile = (currentProject?.files || []).find(f => f.id === currentActiveFileId) ?? null;
  const canvasWidth = currentProject?.displaySettings?.width ?? 1920;
  const canvasHeight = currentProject?.displaySettings?.height ?? 1080;

  return (
    <div
      data-testid="studio-workspace-page"
      className="flex h-screen w-screen flex-col bg-tf-tray text-tf-ink font-sans overflow-hidden select-none"
    >
      {/* Top Header */}
      {currentProject && (
        <StudioHeader
          projectTitle={currentProject.title}
          title={currentProject.title}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          width={canvasWidth}
          height={canvasHeight}
          isDirty={isDirty}
          isSaving={isSaving}
          connectionStatus={connectionStatus}
          previewStartMode={previewStartMode}
          onTogglePreviewStartMode={handleTogglePreviewStartMode}
          onTitleChange={handleTitleChange}
          onSave={handleManualSave}
          onBack={handleBackToHub}
          onBackToHub={handleBackToHub}
          onOpenSettings={handleOpenSettingsModal}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onExport={handleOpenExportModal}
          onQuickPlay={handleQuickPlayAction}
          onRunFromCursor={handleRunFromCursorAction}
        />
      )}

      {/* 3-Column Director Workspace */}
      {currentProject && (
        <main className="flex flex-1 min-h-0 overflow-hidden bg-tf-tray-dark p-2.5">
          {/* Column 1: Collapsible Resource Sidetab (or Icon Rail when collapsed) */}
          {activeTab !== null ? (
            <>
              <div
                data-testid="col-navigation"
                className="flex shrink-0 h-full rounded-[10px] border border-tf-chrome-border-strong bg-tf-chrome-bg overflow-hidden"
                style={{ width: `${navWidth}px` }}
              >
                <StudioSidetab
                  activeTab={activeTab}
                  scriptCount={currentProject.files.length}
                  assetCount={currentProject.assets.length}
                  onSelectTab={setActiveTab}
                  onToggleCollapsed={toggleSidebar}
                >
                  {activeTab === 'scripts' && (
                    <>
                      <FileExplorerPane
                        files={currentProject.files}
                        activeFileId={currentActiveFileId}
                        entryFileId={entryFileId}
                        dirtyFileIds={memoizedDirtyFileIds}
                        sceneIndex={sceneIndex}
                        createRequest={createScriptRequest}
                        onCreateRequestHandled={handleCreateRequestHandled}
                        onSelectFile={handleSelectTab}
                        onCreateFile={handleCreateFile}
                        onRenameFile={handleRenameFile}
                        onDeleteFile={handleDeleteFile}
                        onSetEntryScene={handleSetEntryScene}
                      />
                      <SceneOutline
                        file={activeFile}
                        sceneIndex={sceneIndex}
                        onJumpToScene={handleOutlineJumpToScene}
                        onRunScene={handleOutlineRunScene}
                      />
                    </>
                  )}

                  {activeTab === 'assets' && (
                    <div
                      data-testid="pane-assets-placeholder"
                      className="flex-1 min-w-0 w-auto h-full"
                    >
                      <AssetLibraryPane
                        project={currentProject}
                        assetUsage={assetUsage}
                        assetUsageStale={assetUsageStale}
                        quickFixAsset={pendingQuickFixAsset}
                        onQuickFixPickerOpened={requestId =>
                          setPendingQuickFixAsset(curr =>
                            curr && curr.requestId === requestId
                              ? { ...curr, pickerOpened: true }
                              : curr,
                          )
                        }
                        onClearQuickFix={() => setPendingQuickFixAsset(null)}
                        onAddAsset={handleAddAsset}
                        onDeleteAsset={handleDeleteAsset}
                        onDeleteSprite={handleDeleteSprite}
                        onDeleteAssets={handleDeleteAssets}
                        onChangeAssetsCategory={handleChangeAssetsCategory}
                        onRenameAsset={renameAsset}
                        onRenameSprite={renameSprite}
                        onJumpToReference={handleJumpToReference}
                        onInsertSnippet={handleInsertSnippet}
                      />
                    </div>
                  )}
                </StudioSidetab>
              </div>

              {/* Resizable Nav Splitter */}
              <ColumnSplitter
                type="nav"
                onResize={delta => setNavWidth(navWidth + delta)}
                onReset={() => setNavWidth(260)}
              />
            </>
          ) : (
            <div className="mr-2.5 flex h-full shrink-0">
              <StudioSidetab
                activeTab={null}
                scriptCount={currentProject.files.length}
                assetCount={currentProject.assets.length}
                onSelectTab={setActiveTab}
                onToggleCollapsed={toggleSidebar}
              />
            </div>
          )}

          {/* Column 2: Center Workspace (Editor Tab Bar + Monaco Script Workspace + Bottom Drawer) */}
          <div data-testid="col-workspace" className="flex flex-1 flex-col min-w-0 h-full">
            {/* Main Stage Card */}
            <div className="flex flex-1 flex-col min-h-0 rounded-[10px] border border-tf-border-strong bg-tf-canvas overflow-hidden">
              {/* Thanh tab kịch bản và nhóm nút chọn chế độ hiển thị */}
              <div className="flex h-10 w-full shrink-0 items-stretch bg-tf-dock-header">
                <div className="min-w-0 flex-1">
                  <EditorTabBar
                    files={currentProject.files || []}
                    openFileIds={openFileIds}
                    activeFileId={currentActiveFileId}
                    dirtyFileIds={memoizedDirtyFileIds}
                    onSelectTab={handleSelectTab}
                    onCloseTab={handleCloseTab}
                    onNewFile={handleNewScriptRequest}
                  />
                </div>
                <div className="flex h-10 shrink-0 items-center border-b border-tf-border-strong bg-tf-dock-header pr-2.5">
                  <div
                    role="group"
                    aria-label="Workspace layout mode"
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-[8px] border border-tf-border-strong bg-tf-tray p-[2px]"
                  >
                    {STAGE_MODE_OPTIONS.map(option => {
                      const isActive = stageMode === option.mode;
                      return (
                        <button
                          key={option.mode}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => handleStageModeChange(option.mode)}
                          className={`inline-flex h-[25px] items-center gap-1 rounded-[6px] border px-[9px] text-tf-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                            isActive
                              ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                              : 'border-transparent bg-transparent text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Phần thân chính: Code | Split | Route Map */}
              <div ref={stageBodyRef} className="flex flex-1 min-h-0 overflow-hidden">
                {stageMode !== 'route' && (
                  <div
                    className={`flex flex-1 flex-col min-h-0 overflow-hidden ${
                      stageMode === 'split' ? 'min-w-[320px]' : 'min-w-0'
                    }`}
                  >
                    {/* Script & Scene Breadcrumb */}
                    <EditorBreadcrumb
                      file={activeFile}
                      sceneIndex={sceneIndex}
                      cursorLine={currentCursorLine}
                      onJumpToScene={handleOutlineJumpToScene}
                    />

                    {/* Center Monaco Script Editor */}
                    <MonacoEditorContainer
                      ref={editorContainerRef}
                      file={activeFile}
                      project={currentProject}
                      cursorJumpTarget={cursorJumpTarget}
                      onCursorChange={line => setCurrentCursorLine(line)}
                      onMonacoMountedChange={setIsMonacoMounted}
                      onRequestCreateAsset={handleRequestCreateAsset}
                    />
                  </div>
                )}

                {stageMode === 'split' && (
                  <ColumnSplitter
                    type="route"
                    onResize={delta => {
                      const currentWidth =
                        routePaneRef.current && routePaneRef.current.clientWidth > 0
                          ? routePaneRef.current.clientWidth
                          : routePaneWidth;
                      const stageWidth = stageBodyRef.current?.clientWidth ?? 0;
                      const maxWidth =
                        stageWidth >= 648 ? stageWidth - 328 : Number.POSITIVE_INFINITY;
                      const nextWidth = Math.min(Math.max(320, currentWidth + delta), maxWidth);
                      setRoutePaneWidth(nextWidth);
                    }}
                    onReset={() => setRoutePaneWidth(480)}
                  />
                )}

                {(stageMode === 'split' || stageMode === 'route') && (
                  <div
                    ref={routePaneRef}
                    className={
                      stageMode === 'split'
                        ? 'flex shrink-0 flex-col min-h-0 overflow-hidden bg-tf-sidetab'
                        : 'flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-tf-sidetab'
                    }
                    style={
                      stageMode === 'split'
                        ? {
                            width: `${Math.max(320, routePaneWidth)}px`,
                            minWidth: '320px',
                            maxWidth: 'calc(100% - 328px)',
                          }
                        : undefined
                    }
                  >
                    <RouteMapPane
                      onRunToScene={handleOutlineRunScene}
                      onJumpToScene={handleOutlineJumpToScene}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Resizable Drawer Splitter */}
            <ColumnSplitter
              type="drawer"
              onResize={delta => setDrawerHeight(drawerHeight + delta)}
              onReset={() => setDrawerHeight(200)}
            />

            {/* Bottom Diagnostics & Devtools Drawer */}
            <DockDrawer
              isOpen={isDrawerOpen}
              activeTab={drawerTab}
              errorCount={errorCount}
              warningCount={warningCount}
              watchCount={watchCount}
              logCount={logCount}
              height={drawerHeight}
              onToggleDrawer={toggleDrawer}
              onSelectTab={setDrawerTab}
            >
              {drawerTab === 'problems' && (
                <DockProblemsTable
                  diagnostics={allDiagnostics}
                  resolveFileName={fileId => project?.files.find(f => f.id === fileId)?.name}
                  onDiagnosticClick={handleDiagnosticClick}
                  onQuickFix={handleQuickFix}
                />
              )}
              {drawerTab === 'cheats' && (
                <StudioWatchPanel onInjectVariable={handleInjectVariable} />
              )}
              {drawerTab === 'console' && <StudioConsolePanel />}
            </DockDrawer>
          </div>
        </main>
      )}

      {/* Project Settings Modal Dialog */}
      {currentProject && (
        <ProjectSettingsModal
          isOpen={isSettingsOpen}
          project={currentProject}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}

      {/* Export Release Wizard Modal Dialog */}
      {currentProject && (
        <ExportWizardModal
          isOpen={isExportOpen}
          project={currentProject}
          errorMessage={exportErrorMessage}
          noticeMessage={exportNoticeMessage}
          isExporting={isExporting}
          missingAssets={pendingMissingWebExport?.missingAssets}
          onConfirmMissingAssets={handleConfirmMissingAssets}
          onCancelMissingAssets={handleCancelMissingAssets}
          onClose={handleCloseExportModal}
          onExport={handlePerformExport}
        />
      )}

      {/* Unsaved Changes Navigation Guard Modal */}
      <UnsavedChangesModal
        isOpen={isUnsavedModalOpen}
        showCloseTabHint={pendingNavigationTarget?.type === 'close-tab'}
        isSaving={isSavingUnsavedGuard}
        onSaveAndContinue={handleSaveAndContinue}
        onDiscardAndContinue={handleDiscardAndContinue}
        onCancel={handleCancelUnsaved}
      />

      {/* Safe Delete Script Confirmation Modal */}
      <SafeDeleteScriptModal
        isOpen={pendingDeleteFile !== null}
        file={pendingDeleteFile}
        files={currentProject?.files ?? []}
        sceneIndex={sceneIndex}
        status={sceneIndexStatus}
        onCancel={handleCancelDeleteFile}
        onConfirm={() => {
          void handleConfirmDeleteFile();
        }}
      />

      {/* Emergency Draft Recovery Modal */}
      <DraftRecoveryModal
        isOpen={pendingDraft !== null}
        capturedAt={pendingDraft?.capturedAt ?? 0}
        draftFiles={pendingDraft?.files}
        savedFiles={lastSavedProject?.files ?? currentProject?.files}
        onRestore={handleRestoreDraft}
        onDiscard={handleDiscardDraft}
      />

      {/* Shortcuts Help Modal Dialog */}
      <ShortcutsHelpModal isOpen={isShortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
};
