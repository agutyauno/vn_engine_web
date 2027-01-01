// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useProjectStore } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

const monacoMockState = vi.hoisted(() => {
  let editorValue = '';
  let contentChangeListeners: Array<() => void> = [];
  let editorCreatedCount = 0;

  const mockModel = {
    getLineCount: () => 1,
    getLineMaxColumn: () => 80,
    getLineContent: () => '',
  };

  const mockEditor = {
    getValue: () => editorValue,
    setValue: (next: string) => {
      editorValue = next;
    },
    onDidChangeModelContent: (listener: () => void) => {
      contentChangeListeners.push(listener);
      return { dispose: vi.fn() };
    },
    onDidChangeCursorPosition: () => ({ dispose: vi.fn() }),
    getModel: () => mockModel,
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    setPosition: vi.fn(),
    revealLineInCenter: vi.fn(),
    focus: vi.fn(),
    executeEdits: vi.fn(),
    dispose: vi.fn(),
  };

  return {
    getEditorCreatedCount: () => editorCreatedCount,
    triggerContentChange: (next: string) => {
      editorValue = next;
      for (const listener of contentChangeListeners) {
        listener();
      }
    },
    reset: () => {
      editorValue = '';
      contentChangeListeners = [];
      editorCreatedCount = 0;
    },
    createEditor: (_el: HTMLElement, options?: { value?: string }) => {
      editorValue = options?.value ?? '';
      editorCreatedCount += 1;
      return mockEditor;
    },
  };
});

vi.mock('monaco-editor', () => ({
  MarkerSeverity: { Info: 2, Warning: 4, Error: 8 },
  Range: class MockRange {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
  editor: {
    create: (el: HTMLElement, options?: { value?: string }) =>
      monacoMockState.createEditor(el, options),
    setModelMarkers: vi.fn(),
    registerCommand: vi.fn(() => ({ dispose: vi.fn() })),
  },
}));

vi.mock('../src/monacoEnvironment', () => ({
  setupMonacoEnvironment: vi.fn(),
}));

vi.mock('../src/vnsLanguage', () => ({
  registerVnsLanguage: vi.fn(),
}));

vi.mock('../src/vnsLanguageFeatures', () => ({
  registerVnsLanguageFeatures: vi.fn(() => ({ dispose: vi.fn() })),
}));

const PROJECT_ID = 'proj-monaco-single-update';

function makeProject(overrides?: Partial<Project>): Project {
  const files: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'chapter1.vns',
      order: 0,
      version: 1,
      content: 'scene school:\n"Alice" "Initial"\n',
    },
  ];

  return {
    id: PROJECT_ID,
    title: 'Monaco Single Update Project',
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
    editorSettings: { autoSave: false, autoSaveDebounceMs: 1000 },
    files,
    assets: [],
    ...overrides,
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
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('MonacoEditorContainer + StudioWorkspacePage single store update', () => {
  beforeEach(() => {
    monacoMockState.reset();
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  it('MC-01: changing Monaco content once calls updateFileContent once and increments file version by 1', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Vitest Mock Monaco)',
    );

    const project = makeProject();
    const repo = createMockRepository(project);
    const updateSpy = vi.spyOn(useProjectStore.getState(), 'updateFileContent');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('header-project-title')).toHaveTextContent(
        'Monaco Single Update Project',
      );
      expect(monacoMockState.getEditorCreatedCount()).toBe(1);
      expect(screen.queryByTestId('monaco-fallback-textarea')).not.toBeInTheDocument();
    });

    expect(updateSpy).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project?.files.find(f => f.id === 'file-1')?.version).toBe(1);

    const nextContent = 'scene school:\n"Alice" "Updated once"\n';
    act(() => {
      monacoMockState.triggerContentChange(nextContent);
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith('file-1', nextContent);

    const updatedFile = useProjectStore.getState().project?.files.find(f => f.id === 'file-1');
    expect(updatedFile?.content).toBe(nextContent);
    expect(updatedFile?.version).toBe(2);
  });

  it('MC-01 (fallback textarea): changing fallback textarea once calls updateFileContent once and increments file version by 1', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const updateSpy = vi.spyOn(useProjectStore.getState(), 'updateFileContent');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    const textarea = await screen.findByTestId('monaco-fallback-textarea');
    expect(updateSpy).not.toHaveBeenCalled();

    const nextContent = 'scene school:\n"Alice" "Updated via textarea"\n';
    act(() => {
      fireEvent.change(textarea, { target: { value: nextContent } });
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith('file-1', nextContent);

    const updatedFile = useProjectStore.getState().project?.files.find(f => f.id === 'file-1');
    expect(updatedFile?.content).toBe(nextContent);
    expect(updatedFile?.version).toBe(2);
  });
});
