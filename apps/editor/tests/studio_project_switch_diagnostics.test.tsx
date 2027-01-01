// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import type { EngineDiagnostic, Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { setupTestStore } from './testStoreHelpers';

// Pha 1 of TASK-problems-tab-diagnostics: AC-09 (TC-11).

const RUNTIME_MESSAGE_A = 'Runtime failure left over from project A';
const COMPILER_MESSAGE_A = 'Compiler error left over from project A';

function makeProject(id: string, title: string): Project {
  return {
    id,
    title,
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
    files: [
      {
        id: `${id}-main`,
        name: 'main.vns',
        order: 0,
        version: 1,
        content: 'scene main {\n  "Hello"\n}\n',
      },
    ],
    assets: [],
  };
}

function createMockRepository(projects: Project[]): ProjectRepository {
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) => projects.find(p => p.id === id) ?? null),
    createProject: vi.fn(),
    updateProject: vi.fn().mockResolvedValue(undefined),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn(),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Studio Problems tab after switching project (AC-09)', () => {
  beforeEach(() => {
    setupTestStore();
    useSceneIndexStore.setState({ ...initialSceneIndexState });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('TC-11: switching from A (runtime + compiler diagnostics) to a clean B shows zero problems', async () => {
    const projectA = makeProject('proj-a', 'Project A');
    const projectB = makeProject('proj-b', 'Project B');
    const repo = createMockRepository([projectA, projectB]);

    const { rerender } = render(
      <StudioWorkspacePage projectId={projectA.id} repository={repo} initialProject={projectA} />,
    );

    // Let A's first compile land so it cannot overwrite the diagnostics added below.
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });

    const runtimeDiag: EngineDiagnostic = {
      id: 'diag-runtime-a',
      timestamp: 1,
      category: 'runtime',
      severity: 'error',
      code: 'E_RUNTIME_A',
      message: RUNTIME_MESSAGE_A,
    };
    const compilerDiag: EngineDiagnostic = {
      id: 'diag-compiler-a',
      timestamp: 1,
      category: 'compiler',
      severity: 'error',
      code: 'E_COMPILER_A',
      message: COMPILER_MESSAGE_A,
      fileId: 'proj-a-main',
      line: 1,
      col: 1,
    };
    act(() => {
      useDiagnosticsStore.getState().addRuntimeDiagnostic(runtimeDiag);
      useDiagnosticsStore.getState().setCompilerDiagnostics([compilerDiag]);
    });

    // Precondition: A's problems are listed.
    expect(screen.getByTestId('dock-problems-table')).toBeInTheDocument();
    expect(screen.getByText(RUNTIME_MESSAGE_A)).toBeInTheDocument();
    expect(screen.getByText(COMPILER_MESSAGE_A)).toBeInTheDocument();

    rerender(
      <StudioWorkspacePage projectId={projectB.id} repository={repo} initialProject={projectB} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('zero-problems-message')).toBeInTheDocument();
    });
    expect(screen.queryByText(RUNTIME_MESSAGE_A)).not.toBeInTheDocument();
    expect(screen.queryByText(COMPILER_MESSAGE_A)).not.toBeInTheDocument();
  });
});
