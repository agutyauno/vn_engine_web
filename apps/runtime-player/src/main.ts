// ==========================================
// ĐIỂM KHỞI ĐẦU RUNTIME PLAYER (MAIN ENTRY)
// Tích hợp Kernel, Adapters và Preact UI Root
// ==========================================

import { render, h } from 'preact';
import { compileString } from '@vn-engine/dsl-compiler';
import { GameRenderer } from '@vn-engine/renderer';
import { AudioManager } from '@vn-engine/audio';
import type { Instruction, AssetRef, EngineDiagnostic } from '@vn-engine/shared-types';

import { VNRuntimeKernel } from './core/VNRuntimeKernel';
import type { PlayerMode, ProjectRuntimeSettings, TitleScreenConfig } from './core/contracts';
import { RendererAdapter } from './adapters/RendererAdapter';
import { AudioAdapter } from './adapters/AudioAdapter';
import { StorageAdapter } from './adapters/StorageAdapter';
import {
  AssetResolverAdapter,
  type ProjectData,
  type ProjectDataAsset,
} from './adapters/AssetResolverAdapter';
import {
  PreviewBridgeAdapter,
  resolveEditorOrigin,
  ForeignAssetBlobCache,
} from './adapters/PreviewBridgeAdapter';
import { resolveTitleConfig } from './adapters/titleConfigResolver';
import { loadGameBundle } from './adapters/gameBundleLoader';
import { detectLaunchContext, readLaunchContextInput } from './adapters/launchContext';
import { GameDataErrorScreen } from './ui/components/GameDataErrorScreen';
import { PlayerUIProvider } from './ui/context/PlayerUIContext';
import { PlayerApp } from './ui/components/PlayerApp';

import scenarioSource from './scenario.vns?raw';

const defaultStandaloneAssets: AssetRef[] = [
  {
    id: 'alice',
    category: 'sprite',
    ext: 'png',
    storageUrl: '',
    sizeBytes: 0,
  },
  {
    id: 'bob',
    category: 'sprite',
    ext: 'png',
    storageUrl: '',
    sizeBytes: 0,
  },
];

window.addEventListener('DOMContentLoaded', async () => {
  const urlParams = new URLSearchParams(window.location.search);
  const launch = detectLaunchContext(readLaunchContextInput(document, window));
  const { isModePreview, isEmbedded } = launch;

  let projectId = urlParams.get('projectId') || urlParams.get('project') || undefined;

  if (isEmbedded) {
    document.documentElement.classList.add('is-embedded');
    document.body.classList.add('is-embedded');
  }

  // 1. Quản lý Project Data và Asset Resolver
  const currentProjectData: ProjectData = {
    id: projectId,
    assets:
      !isEmbedded && !isModePreview
        ? (defaultStandaloneAssets as unknown as ProjectDataAsset[])
        : [],
  };

  let program: Instruction[] = [];
  let titleConfig: Partial<TitleScreenConfig> | undefined;
  let entryScene: string | undefined;
  let projectSettings: ProjectRuntimeSettings | undefined;

  // 2. Nạp game bundle cho chế độ standalone (không áp dụng khi preview/embedded)
  if (!isEmbedded) {
    const loadResult = await loadGameBundle({
      document,
      fetchFn: url => fetch(url, { cache: 'no-cache' }),
      baseUrl: document.baseURI,
    });

    if (loadResult.kind === 'error') {
      const uiRoot = document.getElementById('ui-root');
      if (uiRoot) {
        render(h(GameDataErrorScreen, { error: loadResult.error }), uiRoot);
      }
      return;
    }

    if (loadResult.kind === 'none') {
      if (!import.meta.env.DEV) {
        const uiRoot = document.getElementById('ui-root');
        if (uiRoot) {
          render(h(GameDataErrorScreen, { error: 'not_found' }), uiRoot);
        }
        return;
      }

      // Giữ hành vi biên dịch kịch bản mặc định trong môi trường dev
      try {
        const compileResult = compileString(scenarioSource, 'scenario.vns');
        if (compileResult.success && compileResult.program) {
          program = compileResult.program;
        } else {
          console.error('[RuntimePlayer] Scenario compile error:', compileResult.errors);
        }
      } catch (err) {
        console.error('[RuntimePlayer] Failed to compile scenario:', err);
      }
    } else {
      // loadResult.kind === 'bundle'
      const { bundle, warnings } = loadResult;
      projectId = bundle.projectId;
      currentProjectData.id = projectId;
      currentProjectData.assets = bundle.assets.map(asset => ({ ...asset }));
      program = bundle.program;
      titleConfig = resolveTitleConfig(bundle.title, bundle.titleSettings, bundle.assets, {
        author: bundle.author,
        gameVersion: bundle.gameVersion,
      });
      entryScene = bundle.entryScene;
      // Đã sanitize trong loadGameBundle; Pha 2 chỉ áp dụng gameplay, display truyền qua.
      projectSettings = {
        display: bundle.displaySettings,
        gameplay: bundle.gameplaySettings,
      };
      document.title = bundle.title;
      for (const warning of warnings) {
        console.warn(warning);
      }
    }
  }

  // 3. Khởi tạo Platform Adapters (chỉ khi nạp thành công hoặc preview/embedded)
  let bridge: PreviewBridgeAdapter | null = null;

  const assetResolver = new AssetResolverAdapter(() => currentProjectData, {
    report: diag => {
      bridge?.sendDiagnostic(diag as EngineDiagnostic);
    },
  });

  // Bundle: renderer dựng theo kích thước dự án; preview/dev dùng mặc định 1920×1080.
  const initialDisplay = projectSettings?.display;
  const gameRenderer = new GameRenderer(
    initialDisplay ? { width: initialDisplay.width, height: initialDisplay.height } : undefined,
  );
  await gameRenderer.init();
  /** Co canvas theo container hiện tại (sau khi đổi độ phân giải) nếu canvas đã gắn. */
  const resizeCanvasToStage = () => {
    const canvas = gameRenderer.app.canvas;
    const container = canvas?.parentElement;
    if (container) gameRenderer.resizeToContainer(container);
  };
  const rendererAdapter = new RendererAdapter(gameRenderer, {
    assetGraphicResolver: assetResolver.getAssetGraphicResolver(),
  });

  const audioManager = new AudioManager();
  const audioAdapter = new AudioAdapter(audioManager, {
    assetResolver: assetResolver.getAssetAudioResolver(),
    audioFormatResolver: assetResolver.getAssetAudioFormatResolver(),
  });

  const storageAdapter = new StorageAdapter({
    projectId,
    isPreview: isEmbedded || isModePreview,
  });
  // Ghi nốt settings đang chờ debounce (200ms) trước khi trang bị ẩn/đóng.
  window.addEventListener('pagehide', () => storageAdapter.flushSettings());

  // 4. Khởi tạo VNRuntimeKernel
  const initialMode: PlayerMode = isEmbedded || isModePreview ? 'STANDBY' : 'TITLE';
  const kernel = new VNRuntimeKernel(
    program,
    {
      renderer: rendererAdapter,
      audio: audioAdapter,
      storage: storageAdapter,
    },
    {
      initialMode,
      projectId,
      titleConfig,
      entryScene,
      assetGraphicResolver: assetResolver.getAssetGraphicResolver(),
      projectSettings,
      showRuntimeErrorDetails: !launch.isPublished,
      onRuntimeError: diagnostic => bridge?.sendDiagnostic(diagnostic),
      onWarning: diagnostic => bridge?.sendDiagnostic(diagnostic),
    },
  );

  (window as unknown as { vnKernel: VNRuntimeKernel }).vnKernel = kernel;

  // 5. Kết nối PreviewBridgeAdapter với Web Studio Editor (gói published không mở kênh preview)
  if (launch.enablePreviewBridge) {
    // Chỉ tin đúng origin editor đã cấu hình; không đoán từ tham số URL hay referrer (SAD §3.6).
    const targetEditorOrigin = resolveEditorOrigin(import.meta.env.VITE_EDITOR_ORIGIN);

    let hotReloadSeq = 0;
    const foreignAssetBlobCache = new ForeignAssetBlobCache();

    const previewBridge = new PreviewBridgeAdapter({
      editorOrigin: targetEditorOrigin,
      onHotReload: async (newProgram, opts) => {
        const seq = ++hotReloadSeq;
        let effectiveAssets = opts?.assets;
        if (opts?.assets && opts.assets.length > 0) {
          effectiveAssets = await foreignAssetBlobCache.hydrate(opts.assets, previewBridge);
          if (seq !== hotReloadSeq) {
            return;
          }
        }
        if (effectiveAssets) {
          currentProjectData.id = opts?.projectId || currentProjectData.id;
          currentProjectData.assets =
            (effectiveAssets as unknown as ProjectDataAsset[]) || currentProjectData.assets;
          assetResolver.resetWarnedAssets();
        }
        if (
          opts?.title !== undefined ||
          opts?.titleSettings !== undefined ||
          opts?.author !== undefined ||
          opts?.gameVersion !== undefined
        ) {
          kernel.setTitleConfig(
            resolveTitleConfig(opts.title, opts.titleSettings, effectiveAssets ?? [], {
              author: opts.author,
              gameVersion: opts.gameVersion,
            }),
          );
        }
        kernel.setEntryScene(opts?.entryScene);
        const { displaySettings, gameplaySettings, ...loadOpts } = opts ?? {};
        // Áp cài đặt dự án trước loadProgram để lượt catch-up dùng giá trị mới.
        if (
          displaySettings !== undefined &&
          (displaySettings.width !== gameRenderer.baseWidth ||
            displaySettings.height !== gameRenderer.baseHeight)
        ) {
          // Đổi độ phân giải trước loadProgram để catch-up vẽ lại theo kích thước mới.
          gameRenderer.setResolution(displaySettings.width, displaySettings.height);
          // Stage DOM đổi kích thước sau khi Preact render lại, nên đo lại ở frame sau.
          requestAnimationFrame(resizeCanvasToStage);
        }
        if (displaySettings !== undefined || gameplaySettings !== undefined) {
          kernel.setProjectSettings({ display: displaySettings, gameplay: gameplaySettings });
        }
        const startAtTitle = opts?.startMode === 'title';
        await kernel.loadProgram(newProgram, {
          ...loadOpts,
          ...(opts?.routeWaypoints !== undefined ? { routeWaypoints: opts.routeWaypoints } : {}),
          assets: effectiveAssets,
          startAtTitle,
          startGameplay: opts?.startMode === 'scene',
        });
        if (kernel.getState().mode === 'STANDBY' && !startAtTitle) {
          await kernel.startNewGame();
        }
      },
      onSetVariable: (name, value) => {
        kernel.setVariable(name, value);
      },
    });
    previewBridge.init();
    bridge = previewBridge;
  }

  // 6. Gắn canvas PixiJS khi chuyển sang GAMEPLAY mode
  const attachCanvasToStage = () => {
    const container = document.getElementById('pixi-canvas-container');
    if (container && gameRenderer.app.canvas && !container.contains(gameRenderer.app.canvas)) {
      container.innerHTML = '';
      container.appendChild(gameRenderer.app.canvas);
      gameRenderer.resizeToContainer(container);
    }
  };

  kernel.subscribe(state => {
    if (state.mode === 'GAMEPLAY') {
      requestAnimationFrame(attachCanvasToStage);
    }
    bridge?.sendStateUpdate(kernel.getVariables(), kernel.getLocalVariables());
  });

  // 7. Mount Preact UI Root vào #ui-root
  const uiRoot = document.getElementById('ui-root');
  if (uiRoot) {
    render(h(PlayerUIProvider, { kernel }, h(PlayerApp, null)), uiRoot);
  }
});
