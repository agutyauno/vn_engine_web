// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type {
  DraftSnapshot,
  DraftSnapshotRepository,
  ProjectRepository,
} from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-emergency-draft-snapshot.md (Phase 3: AC-07..AC-11; TC-14..TC-20)

const SAVED_UPDATED_AT = 1000;

const savedFiles: ScriptFile[] = [
  {
    id: 'file-1',
    name: 'chapter1.vns',
    order: 0,
    version: 1,
    content: 'scene school:\n"Alice" "Saved version"\n',
  },
];

function makeProject(overrides?: Partial<Project>): Project {
  return {
    id: 'proj-draft-recovery',
    title: 'Draft Recovery Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: SAVED_UPDATED_AT,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    files: savedFiles.map(f => ({ ...f })),
    assets: [],
    ...overrides,
  };
}

const draftFiles: ScriptFile[] = [
  {
    id: 'file-1',
    name: 'chapter1.vns',
    order: 0,
    version: 1,
    content: 'scene school:\n"Alice" "Draft version (unsaved)"\n',
  },
  {
    id: 'file-draft-new',
    name: 'chapter2.vns',
    order: 1,
    version: 1,
    content: 'scene park:\n"Bob" "Brand new file from the draft"\n',
  },
];

const CAPTURED_AT = Date.UTC(2026, 10, 27, 9, 30, 0);

function makeDraft(overrides?: Partial<DraftSnapshot>): DraftSnapshot {
  return {
    projectId: 'proj-draft-recovery',
    files: draftFiles.map(f => ({ ...f })),
    projectUpdatedAt: SAVED_UPDATED_AT + 5000,
    capturedAt: CAPTURED_AT,
    ...overrides,
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject));
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated));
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

interface MockDraftRepository extends DraftSnapshotRepository {
  getSnapshot: ReturnType<typeof vi.fn<(projectId: string) => Promise<DraftSnapshot | null>>>;
  saveSnapshot: ReturnType<typeof vi.fn<(snapshot: DraftSnapshot) => Promise<void>>>;
  deleteSnapshot: ReturnType<typeof vi.fn<(projectId: string) => Promise<void>>>;
}

function createMockDraftRepository(
  getSnapshotImpl: (projectId: string) => Promise<DraftSnapshot | null>,
): MockDraftRepository {
  return {
    getSnapshot: vi.fn<(projectId: string) => Promise<DraftSnapshot | null>>(getSnapshotImpl),
    saveSnapshot: vi.fn<(snapshot: DraftSnapshot) => Promise<void>>(async () => undefined),
    deleteSnapshot: vi.fn<(projectId: string) => Promise<void>>(async () => undefined),
  };
}

/** Lets pending microtasks/effects settle so a late call would be observed. */
async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

async function waitForStudioLoaded(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('header-project-title')).toHaveTextContent('Draft Recovery Project');
  });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    value: 1920,
    configurable: true,
    writable: true,
  });
  setupTestStore();
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  setupTestStore();
  vi.restoreAllMocks();
});

describe('Emergency draft snapshot: Studio integration', () => {
  it('TC-14: shows the draft recovery modal with capture time and both buttons for a valid draft', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();

    const modal = await screen.findByTestId('modal-draft-recovery');
    expect(modal).toHaveAttribute('role', 'dialog');
    expect(modal).toHaveTextContent(new Date(CAPTURED_AT).toLocaleString());

    const restoreBtn = screen.getByTestId('btn-restore-draft');
    const discardBtn = screen.getByTestId('btn-discard-draft');
    expect(modal).toContainElement(restoreBtn);
    expect(modal).toContainElement(discardBtn);
    expect(restoreBtn).toHaveTextContent('Restore Draft');
    expect(discardBtn).toHaveTextContent('Discard Draft');

    expect(draftRepo.getSnapshot).toHaveBeenCalledWith(project.id);
  });

  it('TC-15: Restore replaces files with the draft, marks dirty, opens draft tabs and closes the modal', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();
    const restoreBtn = await screen.findByTestId('btn-restore-draft');

    act(() => {
      fireEvent.click(restoreBtn);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    });

    const state = useProjectStore.getState();
    expect(state.project?.files).toEqual(draftFiles);
    expect(state.isDirty).toBe(true);
    expect([...state.dirtyFileIds].sort()).toEqual(['file-1', 'file-draft-new']);

    const ui = useEditorUIStore.getState();
    expect(ui.openFileIds).toEqual(['file-1', 'file-draft-new']);
    expect(ui.activeFileId).toBe('file-1');

    expect(await screen.findByTestId('editor-tab-file-draft-new')).toBeInTheDocument();

    // Restore must not save on its own, nor delete the draft.
    expect(repo.updateProject).not.toHaveBeenCalled();
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('TC-16: Discard deletes the draft, keeps the saved files clean and closes the modal', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();
    const discardBtn = await screen.findByTestId('btn-discard-draft');

    act(() => {
      fireEvent.click(discardBtn);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    });

    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(project.id);
    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.project?.files).toEqual(savedFiles);
  });

  it('TC-17: a stale draft shows no modal and is deleted', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () =>
      makeDraft({ projectUpdatedAt: SAVED_UPDATED_AT }),
    );

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();

    await waitFor(() => {
      expect(draftRepo.getSnapshot).toHaveBeenCalledWith(project.id);
    });
    await waitFor(() => {
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(project.id);
    });
    await flushAsync();
    expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    expect(useProjectStore.getState().project?.files).toEqual(savedFiles);
  });

  it('TC-18: a failing getSnapshot still loads the project and shows no modal', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => {
      throw new Error('IndexedDB draft read failed');
    });

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();
    expect(await screen.findByTestId('editor-tab-file-1')).toBeInTheDocument();

    await waitFor(() => {
      expect(draftRepo.getSnapshot).toHaveBeenCalledWith(project.id);
    });
    await flushAsync();

    expect(screen.queryByTestId('studio-error-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    expect(screen.getByTestId('editor-tab-file-1')).toBeInTheDocument();
  });

  it('TC-19: without a draft repository the Studio loads with no modal and no error', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);

    render(<StudioWorkspacePage projectId={project.id} repository={repo} />);

    await waitForStudioLoaded();
    expect(await screen.findByTestId('editor-tab-file-1')).toBeInTheDocument();
    await flushAsync();

    expect(screen.queryByTestId('studio-error-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
  });

  it('TC-20: in Manual Save mode an edit writes a draft after the debounce and Ctrl+S deletes it', async () => {
    const project = makeProject({
      editorSettings: { autoSave: false, autoSaveDebounceMs: 1000 },
    });
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => null);

    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        draftSnapshotRepository={draftRepo}
      />,
    );

    await waitForStudioLoaded();
    await waitFor(() => {
      expect(draftRepo.getSnapshot).toHaveBeenCalledWith(project.id);
    });
    await flushAsync();

    const editedContent = 'scene school:\n"Alice" "Edited but not saved"\n';
    act(() => {
      useProjectStore.getState().updateFileContent('file-1', editedContent);
    });
    expect(useProjectStore.getState().isDirty).toBe(true);

    await waitFor(
      () => {
        expect(draftRepo.saveSnapshot).toHaveBeenCalled();
      },
      { timeout: 3000 },
    );
    const written = draftRepo.saveSnapshot.mock.calls.at(-1)?.[0];
    expect(written?.projectId).toBe(project.id);
    expect(written?.files.find(f => f.id === 'file-1')?.content).toBe(editedContent);

    // Manual save through the global Ctrl+S shortcut.
    act(() => {
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    });

    await waitFor(() => {
      expect(repo.updateProject).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(project.id);
    });
    expect(useProjectStore.getState().isDirty).toBe(false);
  }, 10000);
});
