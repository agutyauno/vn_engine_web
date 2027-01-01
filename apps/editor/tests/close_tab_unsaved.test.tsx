// @vitest-environment jsdom
// apps/editor/tests/close_tab_unsaved.test.tsx
// TASK-editor-ui-redesign Pha 6b - TC-14 (a)–(g) (AC-14, AC-M01, AC-M04, AC-T02, mục 4.4 "Đóng tab").
// TC-14(h) (store/draft) đã có ở tests/stores/project_store_revert.test.ts và useDraftSnapshot (Pha 6a).
//
// Contract chọn:
//   - StudioWorkspacePage.handleCloseTab: file trong dirtyFileIds → triggerUnsavedGuard({ type: 'close-tab',
//     fileId }) thay vì đóng ngay; nút X của tab, Ctrl+F4 và Alt+W cùng đi qua đây.
//   - UnsavedChangesModal (role="dialog", tên "Unsaved Changes") hiện thêm dòng gợi ý
//     "Closing an unsaved tab asks to save before closing." chỉ khi guard là close-tab
//     (chữ lấy từ preview, bỏ nhãn "New"); về Hub thì không có dòng này.
//     Focus mở vào "Cancel"; Escape = Cancel (AC-M01, AC-M04).
//   - close-tab: Don't Save → projectStore.revertFile(fileId) rồi đóng tab;
//     Save & Continue → đóng tab chỉ khi saveProject trả true.
//   - project-hub: Save & Continue chỉ gọi onBackToHub khi saveProject trả true.
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { ToastHost } from '../src/components/common/ToastHost';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { useToastStore } from '../src/core/stores/toastStore';
import { setupTestStore } from './testStoreHelpers';

const CLOSE_TAB_HINT = 'Closing an unsaved tab asks to save before closing.';

const MAIN_SOURCE = ['scene start {', '    "Main line."', '}'].join('\n');
const MAIN_EDITED = ['scene start {', '    "Main line, edited."', '}'].join('\n');
const CHAPTER_SOURCE = ['scene chapter {', '    "Chapter line."', '}'].join('\n');
const CHAPTER_EDITED = ['scene chapter {', '    "Chapter line, edited."', '}'].join('\n');

function makeProject(): Project {
  return {
    id: 'proj-close-tab-unsaved',
    title: 'Close Tab Project',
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

async function renderStudio(onBackToHub?: () => void): Promise<ProjectRepository> {
  const project = makeProject();
  const repo = createRepo(project);
  render(
    <>
      <StudioWorkspacePage
        projectId={project.id}
        repository={repo}
        initialProject={project}
        onBackToHub={onBackToHub}
      />
      <ToastHost />
    </>,
  );
  await waitFor(() => {
    expect(useProjectStore.getState().project).not.toBeNull();
  });
  return repo;
}

function tabBar(): HTMLElement {
  return screen.getByTestId('workspace-tab-bar');
}

function closeButton(name: string): HTMLElement {
  return within(tabBar()).getByRole('button', { name: `Close ${name} tab` });
}

function hasTab(name: string): boolean {
  return within(tabBar()).queryByRole('button', { name: `Close ${name} tab` }) !== null;
}

function unsavedDialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Unsaved Changes' });
}

function fileContent(fileId: string): string | undefined {
  return useProjectStore.getState().project?.files.find(f => f.id === fileId)?.content;
}

function edit(fileId: string, content: string): void {
  act(() => {
    useProjectStore.getState().updateFileContent(fileId, content);
  });
}

function pressEscape(): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' });
}

beforeEach(() => {
  setupTestStore();
  useSceneIndexStore.setState({ ...initialSceneIndexState });
  useToastStore.setState({ toasts: [] });
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
  vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  cleanup();
  useToastStore.setState({ toasts: [] });
  vi.restoreAllMocks();
});

describe('TC-14: closing tabs with unsaved changes (AC-14)', () => {
  it('TC-14(a): closing a clean tab closes it immediately without a modal', async () => {
    await renderStudio();
    fireEvent.click(closeButton('chapter1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hasTab('chapter1')).toBe(false);
    expect(useEditorUIStore.getState().openFileIds).toEqual(['file-main']);
  });

  it.each([
    ['the tab X button', () => fireEvent.click(closeButton('main'))],
    ['Ctrl+F4', () => fireEvent.keyDown(window, { key: 'F4', code: 'F4', ctrlKey: true })],
    ['Alt+W', () => fireEvent.keyDown(window, { key: 'w', code: 'KeyW', altKey: true })],
  ])(
    'TC-14(b): closing a dirty tab with %s opens "Unsaved Changes" with the close-tab hint and keeps the tab',
    async (_label, close) => {
      await renderStudio();
      expect(useEditorUIStore.getState().activeFileId).toBe('file-main');
      edit('file-main', MAIN_EDITED);

      close();

      const dialog = unsavedDialog();
      expect(dialog).toHaveTextContent('There are unsaved modifications in your project.');
      expect(dialog).toHaveTextContent(CLOSE_TAB_HINT);
      for (const name of ['Cancel', "Don't Save", 'Save & Continue']) {
        expect(within(dialog).getByRole('button', { name })).toBeInTheDocument();
      }
      expect(hasTab('main')).toBe(true);
      expect(useEditorUIStore.getState().openFileIds).toContain('file-main');
    },
  );

  it('TC-14(b): focus starts on "Cancel" (AC-M01)', async () => {
    await renderStudio();
    edit('file-main', MAIN_EDITED);
    fireEvent.click(closeButton('main'));
    const dialog = unsavedDialog();
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    });
  });

  it.each([
    [
      'Cancel',
      () => fireEvent.click(within(unsavedDialog()).getByRole('button', { name: 'Cancel' })),
    ],
    ['Escape', () => pressEscape()],
  ])('TC-14(c): %s keeps the tab, its content and its dirty state', async (_label, cancel) => {
    const repo = await renderStudio();
    edit('file-main', MAIN_EDITED);
    fireEvent.click(closeButton('main'));
    unsavedDialog();

    cancel();

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Unsaved Changes' })).toBeNull();
    });
    expect(hasTab('main')).toBe(true);
    expect(fileContent('file-main')).toBe(MAIN_EDITED);
    expect(useProjectStore.getState().dirtyFileIds).toContain('file-main');
    expect(useProjectStore.getState().isDirty).toBe(true);
    expect(repo.updateProject).not.toHaveBeenCalled();
  });

  it("TC-14(d): Don't Save reverts only that file, closes its tab and keeps other dirty files", async () => {
    const repo = await renderStudio();
    edit('file-main', MAIN_EDITED);
    edit('file-ch1', CHAPTER_EDITED);

    fireEvent.click(closeButton('main'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: "Don't Save" }));

    await waitFor(() => {
      expect(hasTab('main')).toBe(false);
    });
    expect(screen.queryByRole('dialog', { name: 'Unsaved Changes' })).toBeNull();
    expect(fileContent('file-main')).toBe(MAIN_SOURCE);
    expect(useProjectStore.getState().dirtyFileIds).toEqual(['file-ch1']);
    expect(fileContent('file-ch1')).toBe(CHAPTER_EDITED);
    expect(useProjectStore.getState().isDirty).toBe(true);
    expect(hasTab('chapter1')).toBe(true);
    expect(repo.updateProject).not.toHaveBeenCalled();
  });

  it("TC-14(d): Don't Save on the only dirty file leaves the project clean", async () => {
    await renderStudio();
    edit('file-main', MAIN_EDITED);

    fireEvent.click(closeButton('main'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: "Don't Save" }));

    await waitFor(() => {
      expect(hasTab('main')).toBe(false);
    });
    expect(fileContent('file-main')).toBe(MAIN_SOURCE);
    expect(useProjectStore.getState().dirtyFileIds).toEqual([]);
    expect(useProjectStore.getState().isDirty).toBe(false);
  });

  it('TC-14(e): Save & Continue saves the project and closes the tab', async () => {
    const repo = await renderStudio();
    edit('file-main', MAIN_EDITED);

    fireEvent.click(closeButton('main'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: 'Save & Continue' }));

    await waitFor(() => {
      expect(hasTab('main')).toBe(false);
    });
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(vi.mocked(repo.updateProject).mock.calls[0]?.[0].files[0]?.content).toBe(MAIN_EDITED);
    expect(fileContent('file-main')).toBe(MAIN_EDITED);
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Unsaved Changes' })).toBeNull();
  });

  // goldfish-diff Pha 6b F1: choices made while Save & Continue is still saving must not be
  // overridden when the save finishes, so the modal is locked until the save settles.
  it("TC-14(e): while Save & Continue is saving, Cancel, Don't Save and Escape are locked; the tab closes after the save", async () => {
    const repo = await renderStudio();
    let finishSave: () => void = () => {};
    vi.mocked(repo.updateProject).mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishSave = resolve;
        }),
    );
    edit('file-main', MAIN_EDITED);

    fireEvent.click(closeButton('main'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: 'Save & Continue' }));

    await waitFor(() => {
      expect(repo.updateProject).toHaveBeenCalledTimes(1);
    });
    const dialog = unsavedDialog();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: "Don't Save" })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Save & Continue' })).toBeDisabled();
    pressEscape();
    expect(screen.getByRole('dialog', { name: 'Unsaved Changes' })).toBeInTheDocument();
    expect(fileContent('file-main')).toBe(MAIN_EDITED);

    await act(async () => {
      finishSave();
    });
    await waitFor(() => {
      expect(hasTab('main')).toBe(false);
    });
    expect(screen.queryByRole('dialog', { name: 'Unsaved Changes' })).toBeNull();
  });

  it('TC-14(e): Save & Continue with a rejected save keeps the tab and dirty state and shows "Failed to save project."', async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('quota exceeded'));
    edit('file-main', MAIN_EDITED);

    fireEvent.click(closeButton('main'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: 'Save & Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save project.');
    // Give any pending close a chance to run.
    await act(async () => {
      await new Promise(r => setTimeout(r, 50));
    });
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(hasTab('main')).toBe(true);
    expect(useEditorUIStore.getState().openFileIds).toContain('file-main');
    expect(useProjectStore.getState().dirtyFileIds).toContain('file-main');
    expect(fileContent('file-main')).toBe(MAIN_EDITED);
  });

  it("TC-14(f): a new file whose first save failed is removed by Don't Save", async () => {
    const repo = await renderStudio();
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('quota exceeded'));

    fireEvent.click(screen.getByTestId('btn-new-script'));
    const input = screen.getByTestId('input-new-script-name');
    fireEvent.change(input, { target: { value: 'draft' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save project.');
    const draft = useProjectStore.getState().project?.files.find(f => f.name === 'draft.vns');
    expect(draft).toBeDefined();
    expect(hasTab('draft')).toBe(true);

    fireEvent.click(closeButton('draft'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: "Don't Save" }));

    await waitFor(() => {
      expect(hasTab('draft')).toBe(false);
    });
    expect(useProjectStore.getState().project?.files.map(f => f.name)).toEqual([
      'main.vns',
      'chapter1.vns',
    ]);
    expect(useEditorUIStore.getState().openFileIds).not.toContain(draft?.id);
  });
});

describe('TC-14(g): Unsaved Changes when going back to the Hub (AC-14)', () => {
  it('TC-14(g): the back-to-Hub modal has no close-tab hint', async () => {
    const onBackToHub = vi.fn();
    await renderStudio(onBackToHub);
    edit('file-main', MAIN_EDITED);

    fireEvent.click(screen.getByTestId('btn-back-hub'));

    const dialog = unsavedDialog();
    expect(dialog).toHaveTextContent('There are unsaved modifications in your project.');
    expect(dialog).not.toHaveTextContent(CLOSE_TAB_HINT);
    expect(onBackToHub).not.toHaveBeenCalled();
  });

  it('TC-14(g): Save & Continue with a rejected save stays in the Studio and does not call onBackToHub', async () => {
    const onBackToHub = vi.fn();
    const repo = await renderStudio(onBackToHub);
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('quota exceeded'));
    edit('file-main', MAIN_EDITED);

    fireEvent.click(screen.getByTestId('btn-back-hub'));
    fireEvent.click(within(unsavedDialog()).getByRole('button', { name: 'Save & Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save project.');
    await act(async () => {
      await new Promise(r => setTimeout(r, 50));
    });
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(onBackToHub).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-workspace-page')).toBeInTheDocument();
    expect(useProjectStore.getState().isDirty).toBe(true);
  });
});
