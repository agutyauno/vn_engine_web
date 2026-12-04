// @vitest-environment jsdom
// ============================================================================
// TASK-route-map-seek, Phase D, TC-29 (AC-10, AC-08): "Run from cursor" sends a
// HOT_RELOAD_PROGRAM payload with `line`, the `fileId` of the file shown in Monaco and
// `startMode: 'scene'`, and no `preserveState` (a targeted jump recomputes variables along the
// route). With every tab closed, `fileId` falls back to the first file of the project, the same
// rule as `currentActiveFileId` in StudioWorkspacePage.
// The payload is read from a spy on PreviewBridge.prototype.hotReload (before the bridge merges it
// into pendingProgram), like studio_preview_runner.test.tsx TC-07.
// ============================================================================
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { HotReloadPayload } from '../src/core/stores/livePreviewStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-run-from-cursor';

function makeProject(): Project {
  const files: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'main.vns',
      order: 0,
      version: 1,
      content: 'scene intro {\n  "Intro line"\n  goto chapter2\n}\n',
    },
    {
      id: 'file-2',
      name: 'chapter2.vns',
      order: 1,
      version: 1,
      content: 'scene chapter2 {\n  "Chapter two line"\n  end\n}\n',
    },
  ];

  return {
    id: PROJECT_ID,
    title: 'Run From Cursor Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    editorSettings: {
      autoSave: false,
      autoSaveDebounceMs: 1000,
    },
    files,
    assets: [],
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject)) as Project;
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated)) as Project;
    }),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn().mockResolvedValue(proj),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 1024, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    deleteAssetBlob: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('TC-29: "Run from cursor" payload carries line + fileId, no preserveState (TASK-route-map-seek)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(() => null);
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  /** Payloads sent by Play or "Run from cursor" (they carry startMode); auto-recompiles do not. */
  function launchPayloads(): HotReloadPayload[] {
    return hotReloadSpy.mock.calls
      .map(([payload]) => payload)
      .filter(payload => payload.startMode !== undefined);
  }

  async function renderStudio(): Promise<void> {
    const project = makeProject();
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
  }

  async function runFromCursor(): Promise<HotReloadPayload> {
    fireEvent.click(screen.getByTestId('btn-header-run-cursor'));
    await waitFor(() => {
      expect(launchPayloads()).toHaveLength(1);
    });
    const payload = launchPayloads()[0];
    if (!payload) throw new Error('no run-from-cursor payload was sent');
    return payload;
  }

  it('TC-29: file-2 shown in Monaco -> payload has line, fileId "file-2", startMode "scene", no preserveState', async () => {
    await renderStudio();
    act(() => {
      useEditorUIStore.getState().selectTab('file-2');
    });
    expect(useEditorUIStore.getState().activeFileId).toBe('file-2');

    const payload = await runFromCursor();

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-2');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('preserveState');
    expect(payload).not.toHaveProperty('restart');
  });

  it('TC-29: every tab closed (activeFileId null) -> fileId falls back to the first project file', async () => {
    await renderStudio();
    act(() => {
      useEditorUIStore.getState().selectTab('file-2');
      useEditorUIStore.getState().closeTab('file-1');
      useEditorUIStore.getState().closeTab('file-2');
    });
    expect(useEditorUIStore.getState().openFileIds).toEqual([]);
    expect(useEditorUIStore.getState().activeFileId).toBeNull();

    const payload = await runFromCursor();

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-1');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('preserveState');
  });
});
