// @vitest-environment jsdom
// apps/editor/tests/toast_events.test.tsx
// TASK-editor-ui-redesign Pha 6b - TC-31 phần Studio (AC-T02, mục 4.4 "Lưu Settings ở Studio").
// Phần Hub (Duplicate/Delete project): Pha 9.
// TASK-safe-asset-delete Pha 1 - TC-10, TC-11 (xoá asset ở trang Studio): cuối file.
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
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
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
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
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
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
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

// ---------------------------------------------------------------------------
// TASK-safe-asset-delete Pha 1: xoá asset ở trang Studio (TC-10, TC-11)
// ---------------------------------------------------------------------------

const DELETE_FAILED = 'Failed to delete. No assets were removed.';

function makeAsset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 5 };
}

function makeAssetProject(overrides: Partial<Project> = {}): Project {
  return makeProject({
    assets: [
      makeAsset('bg_a', 'background'),
      makeAsset('bg_b', 'background'),
      makeAsset('alice', 'sprite'),
      makeAsset('alice.happy', 'sprite'),
      makeAsset('logo', 'ui'),
    ],
    ...overrides,
  });
}

/** Mở hộp xác nhận bằng giao diện thật; trả nút xác nhận. */
interface StudioDelete {
  name: string;
  open: () => HTMLElement;
  deletedIds: string[];
  keptIds: string[];
  isShown: () => boolean;
}

const STUDIO_DELETES: StudioDelete[] = [
  {
    name: 'one asset',
    open: () => {
      const card = screen.getByTestId('asset-item-bg_a');
      fireEvent.click(within(card).getByRole('button', { name: 'Asset actions for bg_a' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
      const dialog = screen.getByRole('dialog', { name: 'Delete Asset' });
      return within(dialog).getByTestId('btn-confirm-delete-asset');
    },
    deletedIds: ['bg_a'],
    keptIds: ['bg_b', 'alice', 'alice.happy', 'logo'],
    isShown: () => screen.queryByTestId('asset-item-bg_a') !== null,
  },
  {
    name: 'a sprite',
    open: () => {
      const card = screen.getByRole('group', { name: 'Sprite alice' });
      fireEvent.click(within(card).getByRole('button', { name: 'Sprite actions' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Sprite…' }));
      const dialog = screen.getByRole('dialog', { name: 'Delete sprite alice' });
      return within(dialog).getByTestId('btn-confirm-delete-asset');
    },
    deletedIds: ['alice', 'alice.happy'],
    keptIds: ['bg_a', 'bg_b', 'logo'],
    isShown: () => screen.queryByRole('group', { name: 'Sprite alice' }) !== null,
  },
  {
    name: 'selected assets',
    open: () => {
      fireEvent.click(screen.getByTestId('btn-select-assets'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select bg_a' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select logo' }));
      fireEvent.click(screen.getByTestId('btn-bulk-delete'));
      const dialog = screen.getByRole('dialog', { name: 'Delete 2 assets' });
      return within(dialog).getByRole('button', { name: 'Delete 2 assets' });
    },
    deletedIds: ['bg_a', 'logo'],
    keptIds: ['bg_b', 'alice', 'alice.happy'],
    isShown: () =>
      screen.queryByTestId('asset-item-bg_a') !== null &&
      screen.queryByTestId('asset-item-logo') !== null,
  },
];

function storeAssetIds(): string[] | undefined {
  return useProjectStore.getState().project?.assets.map(a => a.id);
}

function openAssetsTab(): void {
  fireEvent.click(screen.getByRole('tab', { name: /^Assets/ }));
}

describe.each(STUDIO_DELETES)('TC-10: deleting $name in the Studio (AC-03)', target => {
  it('TC-10: a rejected delete shows one error toast, keeps the assets and saves nothing', async () => {
    const repo = await renderStudio(makeAssetProject());
    openAssetsTab();
    expect(target.isShown()).toBe(true);
    const confirm = target.open();
    vi.mocked(repo.saveProjectWithAssetDeletions).mockRejectedValue(new Error('quota exceeded'));

    fireEvent.click(confirm);

    expect(await screen.findByRole('alert')).toHaveTextContent(DELETE_FAILED);
    await settle();
    expect(screen.getAllByText(DELETE_FAILED)).toHaveLength(1);
    expect(toastMessages()).toEqual([DELETE_FAILED]);
    expect(useToastStore.getState().toasts[0]?.variant).toBe('error');
    expect(repo.saveProjectWithAssetDeletions).toHaveBeenCalledTimes(1);
    expect(repo.updateProject).not.toHaveBeenCalled();
    expect(target.isShown()).toBe(true);
    expect(storeAssetIds()).toEqual(makeAssetProject().assets.map(a => a.id));
  });

  it('TC-10: a successful delete shows no toast and still saves the project afterwards', async () => {
    const repo = await renderStudio(makeAssetProject());
    openAssetsTab();
    fireEvent.click(target.open());

    await waitFor(() => expect(repo.updateProject).toHaveBeenCalledTimes(1));
    await settle();

    const saveDeletions = vi.mocked(repo.saveProjectWithAssetDeletions);
    const updateProject = vi.mocked(repo.updateProject);
    expect(saveDeletions).toHaveBeenCalledTimes(1);
    expect(saveDeletions.mock.calls[0]?.[1]).toEqual(target.deletedIds);
    expect(saveDeletions.mock.invocationCallOrder[0]).toBeLessThan(
      updateProject.mock.invocationCallOrder[0] ?? 0,
    );
    expect(updateProject).toHaveBeenCalledTimes(1);
    expect(updateProject.mock.calls[0]?.[0].assets.map(a => a.id)).toEqual(target.keptIds);
    expect(target.isShown()).toBe(false);
    expect(toastMessages()).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe.each(STUDIO_DELETES)('TC-11: deleting $name while it is being written', target => {
  let repo: IndexedDBProjectRepository;
  let releaseDelete: () => void = () => undefined;

  beforeEach(() => {
    repo = new IndexedDBProjectRepository(`toast_delete_${Date.now()}_${Math.random()}`);
    releaseDelete = () => undefined;
  });

  afterEach(async () => {
    // Nhả lần xoá cả khi test fail sớm: src xếp hàng các lần xoá ở cấp module
    releaseDelete();
    await settle();
    await repo.close();
  });

  async function savedAssetIds(projectId: string): Promise<string[] | undefined> {
    return (await repo.getProject(projectId))?.assets.map(a => a.id);
  }

  /**
   * Render trang, mở hộp xác nhận rồi xoá. Trả về khi giao dịch xoá đã ghi xong xuống
   * IndexedDB nhưng promise của nó còn bị giữ lại.
   */
  async function deleteAndHoldAfterWrite(project: Project) {
    await repo.updateProject(project);
    for (const a of project.assets) {
      await repo.saveAssetBlob(project.id, a.id, new Blob([`bytes-${a.id}`]));
    }
    render(
      <>
        <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />
        <ToastHost />
      </>,
    );
    await waitFor(() => expect(useProjectStore.getState().project?.id).toBe(project.id));
    openAssetsTab();
    const confirm = target.open();

    const original = repo.saveProjectWithAssetDeletions;
    const hold = new Promise<void>(resolve => {
      releaseDelete = resolve;
    });
    let written = false;
    vi.spyOn(repo, 'saveProjectWithAssetDeletions').mockImplementation(async (next, ids) => {
      await original.call(repo, next, ids);
      written = true;
      await hold;
    });
    const updateProject = vi.spyOn(repo, 'updateProject');

    fireEvent.click(confirm);
    await waitFor(() => expect(written).toBe(true));

    // Đã ghi xong thật: project đã lưu và kho file đều mất các asset đó
    expect(await savedAssetIds(project.id)).toEqual(target.keptIds);
    for (const id of target.deletedIds) {
      expect(await repo.getAssetBlob(project.id, id)).toBeNull();
    }
    expect(updateProject).not.toHaveBeenCalled();
    return { updateProject };
  }

  it('TC-11: Ctrl+S in between cannot bring the deleted assets back (AC-01)', async () => {
    const project = makeAssetProject();
    const { updateProject } = await deleteAndHoldAfterWrite(project);

    fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
    await waitFor(() => expect(updateProject.mock.settledResults[0]?.type).toBe('fulfilled'));
    // Lần lưu này ghi lại danh sách cũ: đúng tình huống cần sửa
    expect(await savedAssetIds(project.id)).toEqual(project.assets.map(a => a.id));

    releaseDelete();

    await waitFor(async () => expect(await savedAssetIds(project.id)).toEqual(target.keptIds));
    await settle();
    expect(await savedAssetIds(project.id)).toEqual(target.keptIds);
    expect(storeAssetIds()).toEqual(target.keptIds);
    expect(toastMessages()).toEqual([]);
  });

  it.each(['initProject', 'setProject'] as const)(
    'TC-11: switching projects through %s in between never saves the new project (AC-05)',
    async method => {
      const { updateProject } = await deleteAndHoldAfterWrite(makeAssetProject());
      const other = makeAssetProject({ id: 'proj-toast-other', title: 'Other Project' });

      act(() => {
        if (method === 'initProject') useProjectStore.getState().initProject(other, repo);
        else useProjectStore.getState().setProject(other);
      });
      releaseDelete();
      await settle(100);

      expect(updateProject).not.toHaveBeenCalled();
      expect(await repo.getProject(other.id)).toBeNull();
      expect(useProjectStore.getState().project).toBe(other);
      expect(toastMessages()).toEqual([]);
    },
  );
});
