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
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-draft-snapshot-fixes.md
// Phase 1: AC-02..AC-04 (TC-02..TC-05). Phase 2: AC-05, AC-06 (TC-06, TC-07).

const PROJECT_ID = 'proj-draft-fixes';
const SAVED_UPDATED_AT = 1000;
const MANUAL_SAVE: Project['editorSettings'] = { autoSave: false, autoSaveDebounceMs: 1000 };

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
    id: PROJECT_ID,
    title: 'Draft Fixes Project',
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
    editorSettings: MANUAL_SAVE,
    files: savedFiles.map(f => ({ ...f })),
    assets: [],
    ...overrides,
  };
}

function makeDraft(): DraftSnapshot {
  return {
    projectId: PROJECT_ID,
    files: [
      {
        id: 'file-1',
        name: 'chapter1.vns',
        order: 0,
        version: 2,
        content: 'scene school:\n"Alice" "Draft version (unsaved)"\n',
      },
    ],
    projectUpdatedAt: SAVED_UPDATED_AT + 5000,
    capturedAt: Date.UTC(2026, 10, 29, 9, 30, 0),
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

async function waitForStudioLoaded(title = 'Draft Fixes Project'): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('header-project-title')).toHaveTextContent(title);
  });
}

function renderStudio(repo: ProjectRepository, draftRepo: MockDraftRepository) {
  return render(
    <StudioWorkspacePage
      projectId={PROJECT_ID}
      repository={repo}
      draftSnapshotRepository={draftRepo}
    />,
  );
}

async function loadStudioWithoutDraft(
  repo: ProjectRepository,
  draftRepo: MockDraftRepository,
): Promise<ReturnType<typeof render>> {
  const view = renderStudio(repo, draftRepo);
  await waitForStudioLoaded();
  await waitFor(() => {
    expect(draftRepo.getSnapshot).toHaveBeenCalledWith(PROJECT_ID);
  });
  await flushAsync();
  return view;
}

function editFile(content: string): void {
  act(() => {
    useProjectStore.getState().updateFileContent('file-1', content);
  });
}

function saveSettingsWithTitle(title: string): void {
  act(() => {
    // TC-28 (Pha 3): Settings moved from the removed ActivityBar to the header (AC-05).
    fireEvent.click(screen.getByTestId('btn-header-settings'));
  });
  expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();
  act(() => {
    fireEvent.change(screen.getByTestId('input-settings-title'), { target: { value: title } });
  });
  act(() => {
    fireEvent.click(screen.getByTestId('btn-save-settings'));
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

describe('Draft snapshot fixes: Phase 1 (L1, L2, L4)', () => {
  it('TC-02: re-mounting the Studio on the same project while the store is dirty keeps the draft and shows the modal', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => null);

    const first = await loadStudioWithoutDraft(repo, draftRepo);

    editFile('scene school:\n"Alice" "Edited, not saved"\n');
    expect(useProjectStore.getState().isDirty).toBe(true);

    // Browser Back to the Hub: Studio unmounts without the unsaved guard; the store stays dirty.
    first.unmount();
    expect(useProjectStore.getState().isDirty).toBe(true);

    draftRepo.getSnapshot.mockImplementation(async () => makeDraft());

    renderStudio(repo, draftRepo);
    await waitForStudioLoaded();

    expect(await screen.findByTestId('modal-draft-recovery')).toBeInTheDocument();
    await flushAsync();
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('TC-03: global shortcuts are disabled while the draft recovery modal is open and work again after Discard', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());

    renderStudio(repo, draftRepo);
    await waitForStudioLoaded();
    expect(await screen.findByTestId('modal-draft-recovery')).toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    });
    await flushAsync();
    expect(repo.updateProject).not.toHaveBeenCalled();

    act(() => {
      fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    });
    await flushAsync();
    expect(screen.queryByTestId('modal-project-settings')).not.toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByTestId('btn-discard-draft'));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    });

    act(() => {
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    });
    await waitFor(() => {
      expect(repo.updateProject).toHaveBeenCalled();
    });
  });

  it('TC-04: a failed settings save keeps the store dirty, keeps the draft and reports E_STORAGE_SAVE', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const project = makeProject();
    const repo = createMockRepository(project);
    repo.updateProject = vi.fn().mockRejectedValue(new Error('disk full'));
    const draftRepo = createMockDraftRepository(async () => null);

    await loadStudioWithoutDraft(repo, draftRepo);

    editFile('scene school:\n"Alice" "Edited before settings"\n');
    expect(useProjectStore.getState().dirtyFileIds).toContain('file-1');

    saveSettingsWithTitle('Renamed Project');

    await waitFor(() => {
      expect(repo.updateProject).toHaveBeenCalled();
    });
    await flushAsync();

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(true);
    expect(state.dirtyFileIds).toContain('file-1');
    expect(state.project?.title).toBe('Renamed Project');
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
    expect(
      useDiagnosticsStore.getState().runtimeDiagnostics.some(d => d.code === 'E_STORAGE_SAVE'),
    ).toBe(true);
  });

  it('TC-05: a successful settings save persists the new title, clears dirty and deletes the draft', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => null);

    await loadStudioWithoutDraft(repo, draftRepo);

    editFile('scene school:\n"Alice" "Edited before settings"\n');
    expect(useProjectStore.getState().isDirty).toBe(true);

    saveSettingsWithTitle('Renamed Project');

    await waitFor(() => {
      expect(repo.updateProject).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Renamed Project' }),
      );
    });
    await waitFor(() => {
      expect(useProjectStore.getState().isDirty).toBe(false);
    });
    await waitFor(() => {
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);
    });
  });
});

/**
 * Presses Tab (or Shift+Tab) on the focused element. jsdom does not move focus on Tab by itself, so
 * any focus change comes from the modal's handler. Returns false when the event was preventDefault-ed.
 */
function pressTab(shiftKey = false): boolean {
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Tab',
      shiftKey,
    });
  });
  return notPrevented;
}

function focusElement(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
  expect(document.activeElement).toBe(element);
}

async function openStudioWithDraftModal(): Promise<void> {
  const project = makeProject();
  const repo = createMockRepository(project);
  const draftRepo = createMockDraftRepository(async () => makeDraft());
  renderStudio(repo, draftRepo);
  await waitForStudioLoaded();
  expect(await screen.findByTestId('modal-draft-recovery')).toBeInTheDocument();
}

describe('Draft snapshot fixes: Phase 2 (L5, DraftRecoveryModal focus)', () => {
  it('TC-06: opening the recovery modal moves focus from the editor into the dialog', async () => {
    let resolveDraft: (draft: DraftSnapshot | null) => void = () => {};
    const pendingDraft = new Promise<DraftSnapshot | null>(resolve => {
      resolveDraft = resolve;
    });
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(() => pendingDraft);

    renderStudio(repo, draftRepo);
    await waitForStudioLoaded();
    await waitFor(() => {
      expect(draftRepo.getSnapshot).toHaveBeenCalledWith(PROJECT_ID);
    });
    expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();

    focusElement(screen.getByTestId('monaco-fallback-textarea'));

    await act(async () => {
      resolveDraft(makeDraft());
      await pendingDraft;
    });

    const dialog = await screen.findByTestId('modal-draft-recovery');
    await waitFor(() => {
      expect(document.activeElement).toBe(dialog);
    });
  });

  it('TC-07: while the modal is open, Tab and Shift+Tab stay on the dialog buttons', async () => {
    await openStudioWithDraftModal();
    const discard = screen.getByTestId('btn-discard-draft');
    const restore = screen.getByTestId('btn-restore-draft');
    const editorTextarea = screen.getByTestId('monaco-fallback-textarea');

    // Last button + Tab wraps to the first button.
    focusElement(restore);
    expect(pressTab()).toBe(false);
    expect(document.activeElement).toBe(discard);

    // First button + Shift+Tab wraps to the last button.
    expect(pressTab(true)).toBe(false);
    expect(document.activeElement).toBe(restore);

    // Focus outside the dialog (the editor behind it) + Tab goes to the first button.
    focusElement(editorTextarea);
    expect(pressTab()).toBe(false);
    expect(document.activeElement).toBe(discard);

    // Focus outside the dialog + Shift+Tab goes to the last button.
    focusElement(editorTextarea);
    expect(pressTab(true)).toBe(false);
    expect(document.activeElement).toBe(restore);
  });

  // TASK-editor-ui-redesign TC-28 (Pha 11, AC-M08): after the move to the shared Modal frame,
  // Escape still does nothing in the recovery modal (no Discard, no Restore, modal stays open).
  it('TC-28 (AC-M08): Escape in the Studio recovery modal neither discards nor restores the draft', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());
    renderStudio(repo, draftRepo);
    await waitForStudioLoaded();
    expect(await screen.findByTestId('modal-draft-recovery')).toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    await flushAsync();

    expect(screen.getByTestId('modal-draft-recovery')).toBeInTheDocument();
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.project?.files.find(f => f.id === 'file-1')?.content).toBe(savedFiles[0]?.content);
  });

  it('TC-07: after the modal closes, Tab is no longer trapped', async () => {
    await openStudioWithDraftModal();

    act(() => {
      fireEvent.click(screen.getByTestId('btn-discard-draft'));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('modal-draft-recovery')).not.toBeInTheDocument();
    });

    const editorTextarea = screen.getByTestId('monaco-fallback-textarea');
    focusElement(editorTextarea);
    expect(pressTab()).toBe(true);
    expect(document.activeElement).toBe(editorTextarea);
  });
});
