// @vitest-environment jsdom
// apps/editor/tests/safe_delete_script.test.tsx
// TASK-editor-ui-redesign Pha 6b - TC-13 (AC-08 phần entry, AC-13, AC-M01, AC-M04, AC-T02).
//
// Contract chọn cho component mới `src/components/studio/SafeDeleteScriptModal.tsx`:
//   export interface SafeDeleteScriptModalProps {
//     isOpen: boolean;
//     file: ScriptFile | null;          // file sắp xoá
//     files: ScriptFile[];              // mọi file của project, để hiện tên file nguồn của tham chiếu
//     sceneIndex: SceneIndex | null;    // chỉ mục AC-10 hiện có
//     status: SceneIndexStatus;         // 'ready' | 'stale' | 'unavailable'
//     onCancel: () => void;             // Cancel, Esc, nút X
//     onConfirm: () => void;            // "Delete Anyway" / "Delete Script"
//   }
//   - dùng khung `Modal` chung (role="dialog", tên = tiêu đề), focus mở vào "Cancel";
//   - tham chiếu = references có target là scene khai báo trong `file` và fileId khác `file.id`;
//     mỗi dòng gồm phần tử chữ "<tên file nguồn> · <scene đích>" và "L<dòng>" trong cùng một phần tử cha.
// StudioWorkspacePage: "Delete Script" trong menu mở modal này (đọc sceneIndexStore), xác nhận thì
// deleteFile + đóng tab + saveProject; `true` → toast "Deleted script '<file.name>'" (tên có .vns,
// như preview `showToast(\`Deleted script '${f.name}'\`)`).
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { ToastHost } from '../src/components/common/ToastHost';
import type { SceneIndex } from '../src/core/services/sceneIndex';
import {
  useSceneIndexStore,
  initialSceneIndexState,
  type SceneIndexStatus,
} from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { useToastStore } from '../src/core/stores/toastStore';
import { setupTestStore } from './testStoreHelpers';

// ---------------------------------------------------------------------------
// Component (nạp động: file chưa tồn tại ở pha RED thì chỉ các test component fail,
// các test Studio vẫn chạy và fail theo hành vi)
// ---------------------------------------------------------------------------

interface SafeDeleteScriptModalProps {
  isOpen: boolean;
  file: ScriptFile | null;
  files: ScriptFile[];
  sceneIndex: SceneIndex | null;
  status: SceneIndexStatus;
  onCancel: () => void;
  onConfirm: () => void;
}

const MODAL_MODULE = '../src/components/studio/SafeDeleteScriptModal';

async function loadModal(): Promise<React.FC<SafeDeleteScriptModalProps>> {
  const mod = (await import(/* @vite-ignore */ MODAL_MODULE)) as {
    SafeDeleteScriptModal: React.FC<SafeDeleteScriptModalProps>;
  };
  return mod.SafeDeleteScriptModal;
}

// ---------------------------------------------------------------------------
// Dữ liệu
// ---------------------------------------------------------------------------

const MAIN_SOURCE = [
  'scene start {', // 1
  '    "Begin."', // 2
  '    goto prologue', // 3
  '    choice {', // 4
  '        "Read on": goto prologue', // 5
  '        "Skip": goto bonus_scene', // 6
  '    }', // 7
  '}', // 8
].join('\n');

const CHAPTER_SOURCE = [
  'scene chapter {', // 1
  '    "Chapter."', // 2
  '    goto prologue', // 3
  '}', // 4
].join('\n');

const CHAPTER_SOURCE_MORE = [
  'scene chapter {', // 1
  '    "Chapter."', // 2
  '    goto prologue', // 3
  '    goto prologue', // 4
  '}', // 5
].join('\n');

const PROLOGUE_SOURCE = [
  'scene prologue {', // 1
  '    "Prologue."', // 2
  '    goto prologue', // 3 (tham chiếu trong chính file bị xoá: bị loại)
  '}', // 4
].join('\n');

const BONUS_SOURCE = ['scene bonus_scene {', '    "Bonus."', '}'].join('\n');
const NOTES_SOURCE = ['scene notes {', '    "Notes."', '}'].join('\n');

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-safe-delete-script',
    title: 'Safe Delete Script Project',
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
      { id: 'file-pro', name: 'prologue.vns', order: 2, version: 1, content: PROLOGUE_SOURCE },
      { id: 'file-bonus', name: 'bonus.vns', order: 3, version: 1, content: BONUS_SOURCE },
      { id: 'file-notes', name: 'notes.vns', order: 4, version: 1, content: NOTES_SOURCE },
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

async function waitForReadyIndex(sceneName: string): Promise<void> {
  await waitFor(() => {
    const state = useSceneIndexStore.getState();
    expect(state.status).toBe('ready');
    expect((state.index?.scenes ?? []).map(s => s.name)).toContain(sceneName);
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

function clickDeleteInMenu(fileId: string): void {
  const menu = openActions(fileId);
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete Script' }));
}

function isDisabled(el: HTMLElement): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

function confirmButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: /^Delete (Anyway|Script)$/ });
}

/** Phần tử chữ "<nguồn> · <đích>" kèm "L<dòng>" trong cùng phần tử cha. */
function referenceRows(dialog: HTMLElement): Array<{ label: string; line: string }> {
  return within(dialog)
    .queryAllByText(/^\S+\.vns · \S+$/)
    .map(el => ({
      label: el.textContent?.trim() ?? '',
      line: (el.parentElement?.textContent ?? '').match(/L\d+/)?.[0] ?? '',
    }));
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

// ---------------------------------------------------------------------------
// Component riêng: trạng thái chỉ mục
// ---------------------------------------------------------------------------

const FILES_FIXTURE: ScriptFile[] = [
  { id: 'f-main', name: 'main.vns', content: '', order: 0, version: 1 },
  { id: 'f-ch1', name: 'chapter1.vns', content: '', order: 1, version: 1 },
  { id: 'f-pro', name: 'prologue.vns', content: '', order: 2, version: 1 },
];

const INDEX_FIXTURE: SceneIndex = {
  scenes: [
    { name: 'start', displayName: 'start', isLocal: false, fileId: 'f-main', line: 1 },
    { name: 'chapter', displayName: 'chapter', isLocal: false, fileId: 'f-ch1', line: 1 },
    { name: 'prologue', displayName: 'prologue', isLocal: false, fileId: 'f-pro', line: 1 },
    { name: 'prologue.again', displayName: '.again', isLocal: true, fileId: 'f-pro', line: 5 },
  ],
  references: [
    { target: 'prologue', fileId: 'f-ch1', line: 4 },
    { target: 'prologue.again', fileId: 'f-main', line: 7 },
    { target: 'prologue', fileId: 'f-pro', line: 3 }, // trong chính file bị xoá
    { target: 'chapter', fileId: 'f-main', line: 2 }, // tới file khác
  ],
};

describe('TC-13: SafeDeleteScriptModal component (AC-13, AC-M01, AC-M04)', () => {
  async function renderModal(overrides: Partial<SafeDeleteScriptModalProps> = {}) {
    const SafeDeleteScriptModal = await loadModal();
    const props: SafeDeleteScriptModalProps = {
      isOpen: true,
      file: FILES_FIXTURE[2] ?? null,
      files: FILES_FIXTURE,
      sceneIndex: INDEX_FIXTURE,
      status: 'ready',
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
      ...overrides,
    };
    render(<SafeDeleteScriptModal {...props} />);
    return props;
  }

  it('TC-13(a): referenced file -> "Delete Script (In Use)", warning callout, K rows (self references excluded, local scenes included), "Delete Anyway"', async () => {
    const props = await renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Delete Script (In Use)' });
    expect(dialog).toHaveTextContent("Cannot safely delete 'prologue.vns'");
    expect(dialog).toHaveTextContent(
      'This script is referenced by other scripts. Deleting it will break jumps unless you update those references.',
    );
    expect(dialog).toHaveTextContent('Script References (2)');
    expect(referenceRows(dialog)).toEqual(
      expect.arrayContaining([
        { label: 'chapter1.vns · prologue', line: 'L4' },
        { label: 'main.vns · prologue.again', line: 'L7' },
      ]),
    );
    expect(referenceRows(dialog)).toHaveLength(2);
    expect(within(dialog).queryByText(/^prologue\.vns · /)).toBeNull();

    const confirm = within(dialog).getByRole('button', { name: 'Delete Anyway' });
    expect(isDisabled(confirm)).toBe(false);
    fireEvent.click(confirm);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('TC-13(b): unreferenced file -> "Delete Script", question + hint, button "Delete Script"', async () => {
    const props = await renderModal({ file: FILES_FIXTURE[0] ?? null });
    const dialog = screen.getByRole('dialog', { name: 'Delete Script' });
    expect(dialog).toHaveTextContent("Are you sure you want to delete 'main.vns'?");
    expect(dialog).toHaveTextContent(
      'This script is not referenced in any other scripts. Deleting it will remove the file from local project storage.',
    );
    expect(within(dialog).queryByText(/Script References/)).toBeNull();
    const confirm = within(dialog).getByRole('button', { name: 'Delete Script' });
    expect(isDisabled(confirm)).toBe(false);
    fireEvent.click(confirm);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('TC-13(c): status "stale" -> confirm locked and "Waiting for the script check to finish"', async () => {
    const props = await renderModal({ status: 'stale' });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Waiting for the script check to finish');
    const confirm = confirmButton(dialog);
    expect(isDisabled(confirm)).toBe(true);
    fireEvent.click(confirm);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('TC-13(d): status "unavailable" -> confirm locked and "Fix syntax errors before deleting."', async () => {
    const props = await renderModal({ status: 'unavailable' });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Fix syntax errors before deleting.');
    const confirm = confirmButton(dialog);
    expect(isDisabled(confirm)).toBe(true);
    fireEvent.click(confirm);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('TC-13(e): focus starts on "Cancel"; Cancel, Escape and X call onCancel only', async () => {
    const props = await renderModal();
    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    pressEscape();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(props.onCancel).toHaveBeenCalledTimes(3);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('TC-13: isOpen false renders nothing', async () => {
    await renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Studio thật
// ---------------------------------------------------------------------------

describe('TC-13: Safe Delete script inside StudioWorkspacePage (AC-13, AC-T02)', () => {
  it('TC-13(a): "Delete Script" opens the modal (no immediate delete) listing goto and choice references from other files', async () => {
    const repo = await renderStudio();
    await waitForReadyIndex('prologue');

    clickDeleteInMenu('file-pro');

    const dialog = screen.getByRole('dialog', { name: 'Delete Script (In Use)' });
    expect(useProjectStore.getState().project?.files.map(f => f.id)).toContain('file-pro');
    expect(repo.updateProject).not.toHaveBeenCalled();

    expect(dialog).toHaveTextContent("Cannot safely delete 'prologue.vns'");
    expect(dialog).toHaveTextContent('Script References (3)');
    const rows = referenceRows(dialog);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { label: 'main.vns · prologue', line: 'L3' },
        { label: 'main.vns · prologue', line: 'L5' },
        { label: 'chapter1.vns · prologue', line: 'L3' },
      ]),
    );
    expect(within(dialog).queryByText(/^prologue\.vns · /)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Delete Anyway' })).toBeInTheDocument();
  });

  it('TC-13(b): an unreferenced file opens "Delete Script" with the not-referenced text', async () => {
    await renderStudio();
    await waitForReadyIndex('notes');

    clickDeleteInMenu('file-notes');

    const dialog = screen.getByRole('dialog', { name: 'Delete Script' });
    expect(dialog).toHaveTextContent("Are you sure you want to delete 'notes.vns'?");
    expect(within(dialog).getByRole('button', { name: 'Delete Script' })).toBeInTheDocument();
  });

  it('TC-13(c): opened while the index is stale -> locked with the waiting text, then updates itself when the compile finishes', async () => {
    await renderStudio();
    await waitForReadyIndex('prologue');

    act(() => {
      useProjectStore.getState().updateFileContent('file-ch1', CHAPTER_SOURCE_MORE);
    });
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('stale');
    });

    clickDeleteInMenu('file-pro');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Waiting for the script check to finish');
    expect(isDisabled(confirmButton(dialog))).toBe(true);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent('Script References (4)');
    });
    const updated = screen.getByRole('dialog', { name: 'Delete Script (In Use)' });
    expect(updated).not.toHaveTextContent('Waiting for the script check to finish');
    expect(referenceRows(updated)).toEqual(
      expect.arrayContaining([{ label: 'chapter1.vns · prologue', line: 'L4' }]),
    );
    expect(isDisabled(within(updated).getByRole('button', { name: 'Delete Anyway' }))).toBe(false);
  });

  it('TC-13(d): index "unavailable" -> locked with "Fix syntax errors before deleting."', async () => {
    await renderStudio();
    await waitForReadyIndex('prologue');
    act(() => {
      useSceneIndexStore.setState({ status: 'unavailable' });
    });

    clickDeleteInMenu('file-pro');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Fix syntax errors before deleting.');
    expect(isDisabled(confirmButton(dialog))).toBe(true);
  });

  it('TC-13(e): focus on "Cancel"; Cancel, Escape and X close the modal without deleting', async () => {
    const repo = await renderStudio();
    await waitForReadyIndex('prologue');

    const closers: Array<(dialog: HTMLElement) => void> = [
      dialog => fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' })),
      () => pressEscape(),
      dialog => fireEvent.click(within(dialog).getByRole('button', { name: 'Close' })),
    ];
    for (const close of closers) {
      clickDeleteInMenu('file-pro');
      const dialog = screen.getByRole('dialog', { name: 'Delete Script (In Use)' });
      await waitFor(() => {
        expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
      });
      close(dialog);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    }

    expect(useProjectStore.getState().project?.files.map(f => f.id)).toContain('file-pro');
    expect(repo.updateProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().isDirty).toBe(false);
  });

  it('TC-13(f): confirm deletes the file, closes its tab, saves, and shows "Deleted script \'prologue.vns\'"', async () => {
    const repo = await renderStudio();
    await waitForReadyIndex('prologue');
    expect(useEditorUIStore.getState().openFileIds).toContain('file-pro');

    clickDeleteInMenu('file-pro');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete Anyway' }),
    );

    expect(await screen.findByText("Deleted script 'prologue.vns'")).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useProjectStore.getState().project?.files.map(f => f.id)).not.toContain('file-pro');
    expect(useEditorUIStore.getState().openFileIds).not.toContain('file-pro');
    expect(
      within(screen.getByTestId('workspace-tab-bar')).queryByRole('button', {
        name: 'Close prologue tab',
      }),
    ).toBeNull();
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    const saved = vi.mocked(repo.updateProject).mock.calls[0]?.[0];
    expect(saved?.files.map(f => f.id)).not.toContain('file-pro');
    expect(screen.queryByText('Failed to save project.')).toBeNull();
  });

  it('TC-13(f): save rejects -> only "Failed to save project.", file stays removed in memory, project dirty', async () => {
    const repo = await renderStudio();
    await waitForReadyIndex('prologue');
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('quota exceeded'));

    clickDeleteInMenu('file-pro');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete Anyway' }),
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Failed to save project.');
    expect(screen.getAllByText('Failed to save project.')).toHaveLength(1);
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Deleted script/)).toBeNull();
    expect(useToastStore.getState().toasts.map(t => t.message)).toEqual([
      'Failed to save project.',
    ]);
    expect(useProjectStore.getState().project?.files.map(f => f.id)).not.toContain('file-pro');
    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it("TC-13(g): entryScene 'start' with start.vns -> main.vns can be deleted through the modal; start.vns is the locked entry", async () => {
    const project = makeProject({
      entryScene: 'start',
      files: [
        { id: 'f-start', name: 'start.vns', order: 0, version: 1, content: NOTES_SOURCE },
        {
          id: 'f-main',
          name: 'main.vns',
          order: 1,
          version: 1,
          content: ['scene main_scene {', '    "Main."', '}'].join('\n'),
        },
        { id: 'f-other', name: 'other.vns', order: 2, version: 1, content: BONUS_SOURCE },
      ],
    });
    const repo = await renderStudio(project);
    await waitForReadyIndex('main_scene');

    // Entry is start.vns (name match), not main.vns.
    expect(within(row('f-start')).getByText('Entry')).toBeInTheDocument();
    expect(within(row('f-main')).queryByText('Entry')).toBeNull();
    const startDelete = within(openActions('f-start')).getByRole('menuitem', {
      name: 'Delete Script',
    });
    expect(isDisabled(startDelete)).toBe(true);
    expect(startDelete).toHaveAttribute('title', 'Entry scene cannot be deleted');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });

    // projectStore.deleteFile blocks the entry file (3 files, so not the "only file" rule).
    act(() => {
      useProjectStore.getState().deleteFile('f-start');
    });
    expect(useProjectStore.getState().project?.files.map(f => f.id)).toContain('f-start');

    // main.vns: menu Delete opens the modal and confirming deletes it.
    clickDeleteInMenu('f-main');
    const dialog = screen.getByRole('dialog', { name: 'Delete Script' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Script' }));

    expect(await screen.findByText("Deleted script 'main.vns'")).toBeInTheDocument();
    expect(useProjectStore.getState().project?.files.map(f => f.id)).toEqual([
      'f-start',
      'f-other',
    ]);
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
  });
});
