// @vitest-environment jsdom
// apps/editor/tests/toast_events.test.tsx
// TASK-editor-ui-redesign Pha 6b - TC-31 phần Studio (AC-T02, mục 4.4 "Lưu Settings ở Studio").
// Phần Hub (Duplicate/Delete project): Pha 9, cuối file.
//
// Contract chọn:
//   - Play / Run from Cursor bị chặn vì lỗi compile → toast error "Fix compile errors before playing" có
//     action "Open Problems"; action mở dock (isDrawerOpen true) ở tab Problems; ToastHost đóng toast.
//   - Lỗi lưu nào cũng chỉ có một toast error "Failed to save project." (từ projectStore.saveProject).
//   - handleSaveSettings: saveProject true → success "Project settings saved".
//   - Tạo/đổi tên/xoá script: saveProject true → success "Created script '<tên>'",
//     "Renamed script to '<tên>'", "Deleted script '<tên>'". <tên> là tên file đầy đủ có ".vns"
//     (như preview: `Created script '${normalizedName}'`, `Renamed script to '${f.name}'`).
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { ToastHost } from '../src/components/common/ToastHost';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { useToastStore } from '../src/core/stores/toastStore';
import { setupTestStore } from './testStoreHelpers';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import { chooseCardMenuItem, createFakeHubRepository, makeHubProject } from './hubTestHelpers';

const PLAY_BLOCKED = 'Fix compile errors before playing';
const SAVE_FAILED = 'Failed to save project.';

const MAIN_SOURCE = ['scene start {', '    "Main line."', '}'].join('\n');
const MAIN_EDITED = ['scene start {', '    "Main line, edited."', '}'].join('\n');
const INVALID_SOURCE = 'scene start {\n  this is invalid vns syntax @@@\n}\n';
const CHAPTER_SOURCE = ['scene chapter {', '    "Chapter line."', '}'].join('\n');

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-toast-events',
    title: 'Toast Events Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    editorSettings: { autoSave: false, autoSaveDebounceMs: 1000 },
    files: [
      { id: 'file-main', name: 'main.vns', order: 0, version: 1, content: MAIN_SOURCE },
      { id: 'file-ch1', name: 'chapter1.vns', order: 1, version: 1, content: CHAPTER_SOURCE },
    ],
    assets: [],
    ...overrides,
  };
}

function createRepo(project: Project): ProjectRepository {
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi.fn().mockResolvedValue(project),
    createProject: vi.fn(),
    updateProject: vi.fn().mockResolvedValue(undefined),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn(),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    deleteAssetBlob: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

async function renderStudio(project: Project = makeProject()): Promise<ProjectRepository> {
  const repo = createRepo(project);
  render(
    <>
      <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />
      <ToastHost />
    </>,
  );
  await waitFor(() => {
    expect(useProjectStore.getState().project).not.toBeNull();
  });
  return repo;
}

function toastMessages(): string[] {
  return useToastStore.getState().toasts.map(t => t.message);
}

function edit(fileId: string, content: string): void {
  act(() => {
    useProjectStore.getState().updateFileContent(fileId, content);
  });
}

async function settle(ms = 50): Promise<void> {
  await act(async () => {
    await new Promise(r => setTimeout(r, ms));
  });
}

function row(fileId: string): HTMLElement {
  return screen.getByTestId(`file-item-${fileId}`);
}

function openActions(fileId: string): HTMLElement {
  const btn = within(row(fileId))
    .queryAllByRole('button')
    .find(
      b =>
        b.getAttribute('title') === 'Script actions' ||
        b.getAttribute('aria-label') === 'Script actions',
    );
  if (!btn) throw new Error(`no "Script actions" button in row ${fileId}`);
  fireEvent.click(btn);
  return screen.getByRole('menu');
}

async function expectOnlySaveFailedToast(): Promise<void> {
  expect(await screen.findByRole('alert')).toHaveTextContent(SAVE_FAILED);
  await settle();
  expect(screen.getAllByText(SAVE_FAILED)).toHaveLength(1);
  expect(toastMessages()).toEqual([SAVE_FAILED]);
}

async function createScript(name: string): Promise<void> {
  fireEvent.click(screen.getByTestId('btn-new-script'));
  const input = screen.getByTestId('input-new-script-name');
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}

function renameScript(fileId: string, name: string): void {
  fireEvent.click(within(openActions(fileId)).getByRole('menuitem', { name: 'Rename Script' }));
  const input = screen.getByTestId(`input-rename-file-${fileId}`);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
}

async function deleteScriptThroughModal(fileId: string): Promise<void> {
  await waitFor(() => {
    expect(useSceneIndexStore.getState().status).toBe('ready');
    expect(useSceneIndexStore.getState().index).not.toBeNull();
  });
  fireEvent.click(within(openActions(fileId)).getByRole('menuitem', { name: 'Delete Script' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete Script' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Script' }));
}

beforeEach(() => {
  setupTestStore();
  useSceneIndexStore.setState({ ...initialSceneIndexState });
  useToastStore.setState({ toasts: [] });
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  cleanup();
  useToastStore.setState({ toasts: [] });
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Play / Run bị chặn vì lỗi compile
// ---------------------------------------------------------------------------

describe('TC-31: Play blocked by compile errors (AC-T02)', () => {
  it('TC-31: Play with compile errors shows the error toast with an "Open Problems" action', async () => {
    await renderStudio();
    edit('file-main', INVALID_SOURCE);

    fireEvent.click(screen.getByTestId('btn-header-play'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(PLAY_BLOCKED);
    expect(within(alert).getByRole('button', { name: 'Open Problems' })).toBeInTheDocument();
    expect(toastMessages()).toEqual([PLAY_BLOCKED]);
  });

  it('TC-31: "Open Problems" opens the closed dock on the Problems tab and dismisses the toast', async () => {
    await renderStudio();
    edit('file-main', INVALID_SOURCE);
    fireEvent.click(screen.getByTestId('btn-header-play'));
    const alert = await screen.findByRole('alert');

    // Move the dock away from Problems and close it, so the action has real work to do.
    fireEvent.click(screen.getByTestId('tab-drawer-console'));
    if (useEditorUIStore.getState().isDrawerOpen) {
      fireEvent.click(screen.getByTestId('btn-toggle-drawer'));
    }
    expect(useEditorUIStore.getState().isDrawerOpen).toBe(false);
    expect(screen.getByTestId('tab-drawer-console')).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(within(alert).getByRole('button', { name: 'Open Problems' }));

    expect(useEditorUIStore.getState().isDrawerOpen).toBe(true);
    expect(screen.getByTestId('tab-drawer-problems')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText(PLAY_BLOCKED)).toBeNull();
    expect(toastMessages()).toEqual([]);
  });

  it('TC-31: Run from Cursor blocked by compile errors shows the same toast', async () => {
    await renderStudio();
    edit('file-main', INVALID_SOURCE);

    fireEvent.click(screen.getByTestId('btn-header-run-cursor'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(PLAY_BLOCKED);
    expect(within(alert).getByRole('button', { name: 'Open Problems' })).toBeInTheDocument();
  });

  it('TC-31: a successful Play shows no toast', async () => {
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
    await renderStudio();
    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalled();
    });
    hotReloadSpy.mockClear();

    fireEvent.click(screen.getByTestId('btn-header-play'));

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(toastMessages()).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Lỗi lưu
// ---------------------------------------------------------------------------

describe('TC-31: "Failed to save project." (AC-T02)', () => {
  it('TC-31: Save button with a rejected save shows exactly one "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    edit('file-main', MAIN_EDITED);

    fireEvent.click(screen.getByTestId('btn-manual-save'));

    await expectOnlySaveFailedToast();
    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it('TC-31: Ctrl+S with a rejected save shows exactly one "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    edit('file-main', MAIN_EDITED);

    fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });

    await expectOnlySaveFailedToast();
  });

  it('TC-31: auto-save rejection shows the same toast and no unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const repo = await renderStudio(
        makeProject({ editorSettings: { autoSave: true, autoSaveDebounceMs: 20 } }),
      );
      vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
      edit('file-main', MAIN_EDITED);

      await expectOnlySaveFailedToast();
      expect(repo.updateProject).toHaveBeenCalled();
      await settle();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

// ---------------------------------------------------------------------------
// Settings trong Studio
// ---------------------------------------------------------------------------

describe('TC-31: Project Settings saved in the Studio (AC-T02, 4.4)', () => {
  it('TC-31: Save Settings shows "Project settings saved"', async () => {
    const repo = await renderStudio();
    fireEvent.click(screen.getByTestId('btn-header-settings'));
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/ }));

    expect(await screen.findByText('Project settings saved')).toBeInTheDocument();
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(['Project settings saved']);
  });

  it('TC-31: Save Settings with a rejected save shows only "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    fireEvent.click(screen.getByTestId('btn-header-settings'));
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/ }));

    await expectOnlySaveFailedToast();
    expect(screen.queryByText('Project settings saved')).toBeNull();
    expect(useProjectStore.getState().isDirty).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Tạo / đổi tên / xoá script
// ---------------------------------------------------------------------------

describe('TC-31: script create / rename / delete toasts (AC-T02)', () => {
  it('TC-31: creating a script shows "Created script \'bonus.vns\'"', async () => {
    const repo = await renderStudio();
    await createScript('bonus');

    expect(await screen.findByText("Created script 'bonus.vns'")).toBeInTheDocument();
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(["Created script 'bonus.vns'"]);
  });

  it('TC-31: creating a script with a rejected save shows only "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    await createScript('bonus');

    await expectOnlySaveFailedToast();
    expect(screen.queryByText(/Created script/)).toBeNull();
  });

  it('TC-31: renaming a script shows "Renamed script to \'chapter_one.vns\'"', async () => {
    const repo = await renderStudio();
    renameScript('file-ch1', 'chapter_one');

    expect(await screen.findByText("Renamed script to 'chapter_one.vns'")).toBeInTheDocument();
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(["Renamed script to 'chapter_one.vns'"]);
  });

  it('TC-31: renaming a script with a rejected save shows only "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    renameScript('file-ch1', 'chapter_one');

    await expectOnlySaveFailedToast();
    expect(screen.queryByText(/Renamed script/)).toBeNull();
  });

  it('TC-31: deleting a script shows "Deleted script \'chapter1.vns\'"', async () => {
    const repo = await renderStudio();
    await deleteScriptThroughModal('file-ch1');

    expect(await screen.findByText("Deleted script 'chapter1.vns'")).toBeInTheDocument();
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(toastMessages()).toEqual(["Deleted script 'chapter1.vns'"]);
  });

  it('TC-31: deleting a script with a rejected save shows only "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValue(new Error('quota exceeded'));
    await deleteScriptThroughModal('file-ch1');

    await expectOnlySaveFailedToast();
    expect(screen.queryByText(/Deleted script/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Hub: Duplicate / Delete project (Pha 9)
// ---------------------------------------------------------------------------

describe('TC-31: Hub duplicate / delete toasts (AC-T02)', () => {
  async function renderHubWithToasts() {
    const repo = createFakeHubRepository([makeHubProject({ id: 'proj-alpha', title: 'Alpha' })]);
    render(
      <>
        <ProjectHubView repository={repo} onOpenProject={vi.fn()} />
        <ToastHost />
      </>,
    );
    await screen.findByText('Alpha');
    return repo;
  }

  function confirmDelete(title: string): void {
    fireEvent.change(screen.getByTestId('confirm-delete-title-input'), {
      target: { value: title },
    });
    fireEvent.click(screen.getByTestId('btn-confirm-delete-project'));
  }

  it('TC-31: Duplicate Project shows "Duplicated \'Alpha\'"', async () => {
    const repo = await renderHubWithToasts();

    chooseCardMenuItem('Alpha', 'Duplicate Project');

    expect(await screen.findByText("Duplicated 'Alpha'")).toBeInTheDocument();
    expect(repo.duplicateProject).toHaveBeenCalledWith('proj-alpha', 'Copy of Alpha');
    expect(await screen.findByText('Copy of Alpha')).toBeInTheDocument();
    expect(toastMessages()).toEqual(["Duplicated 'Alpha'"]);
    expect(useToastStore.getState().toasts[0]?.variant).toBe('success');
  });

  it('TC-31: Duplicate Project failing shows only "Failed to duplicate project."', async () => {
    const repo = await renderHubWithToasts();
    vi.mocked(repo.duplicateProject).mockRejectedValueOnce(new Error('quota exceeded'));

    chooseCardMenuItem('Alpha', 'Duplicate Project');

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to duplicate project.');
    await settle();
    expect(toastMessages()).toEqual(['Failed to duplicate project.']);
    expect(screen.queryByText(/Duplicated/)).toBeNull();
    expect(screen.queryByText('Copy of Alpha')).toBeNull();
  });

  it('TC-31: Delete Project shows "Deleted project \'Alpha\'"', async () => {
    const repo = await renderHubWithToasts();

    chooseCardMenuItem('Alpha', 'Delete Project');
    confirmDelete('Alpha');

    expect(await screen.findByText("Deleted project 'Alpha'")).toBeInTheDocument();
    expect(repo.deleteProject).toHaveBeenCalledWith('proj-alpha');
    await waitFor(() => expect(screen.queryByTestId('card-project-proj-alpha')).toBeNull());
    expect(toastMessages()).toEqual(["Deleted project 'Alpha'"]);
    expect(useToastStore.getState().toasts[0]?.variant).toBe('success');
  });

  it('TC-31: Delete Project failing shows only "Failed to delete project." and keeps the card', async () => {
    const repo = await renderHubWithToasts();
    vi.mocked(repo.deleteProject).mockRejectedValueOnce(new Error('db closed'));

    chooseCardMenuItem('Alpha', 'Delete Project');
    confirmDelete('Alpha');

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to delete project.');
    await settle();
    expect(toastMessages()).toEqual(['Failed to delete project.']);
    expect(screen.queryByText(/Deleted project/)).toBeNull();
    expect(screen.getByTestId('card-project-proj-alpha')).toBeInTheDocument();
  });
});
