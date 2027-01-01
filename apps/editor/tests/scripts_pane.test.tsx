// @vitest-environment jsdom
// apps/editor/tests/scripts_pane.test.tsx
// TASK-editor-ui-redesign Pha 5 - TC-07, AC-08; Pha 6b - TC-07(entry): nhãn Entry và khoá Delete theo
// resolveEntryFileId.
//
// Contract chọn cho FileExplorerPane (props, component thuần):
//   dirtyFileIds?: ReadonlySet<string>   // file trong tập này có chấm chưa lưu (title "Unsaved changes")
//   sceneIndex?: SceneIndex | null       // dòng phụ "N scene"/"N scenes" = số SceneEntry có fileId của file
//                                        // (tính cả scene cục bộ); null/undefined → không có dòng phụ
// StudioWorkspacePage truyền `dirtyFileIds` của projectStore và `index` của sceneIndexStore.
//   entryFileId?: string | null          // Pha 6b, thay `entrySceneName`: file có id này mang nhãn "Entry"
//                                        // và Delete bị khoá (title "Entry scene cannot be deleted");
//                                        // null/undefined → không file nào là entry.
// StudioWorkspacePage tính entryFileId = resolveEntryFileId(project, sceneIndexStore.index).
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  createEvent,
  cleanup,
  within,
  waitFor,
} from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { FileExplorerPane, validateFileName } from '../src/components/studio/FileExplorerPane';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import type { SceneIndex } from '../src/core/services/sceneIndex';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

const FILES: ScriptFile[] = [
  { id: 'f-main', name: 'main.vns', content: 'scene intro {\n}\n', order: 0, version: 1 },
  { id: 'f-ch1', name: 'chapter1.vns', content: 'scene ch1 {\n}\n', order: 1, version: 1 },
  { id: 'f-end', name: 'ending.vns', content: '', order: 2, version: 1 },
];

const INDEX: SceneIndex = {
  scenes: [
    { name: 'intro', displayName: 'intro', isLocal: false, fileId: 'f-main', line: 1 },
    { name: 'intro.sub', displayName: '.sub', isLocal: true, fileId: 'f-main', line: 5 },
    { name: 'credits', displayName: 'credits', isLocal: false, fileId: 'f-main', line: 9 },
    { name: 'ch1', displayName: 'ch1', isLocal: false, fileId: 'f-ch1', line: 1 },
  ],
  references: [],
};

type PaneProps = ComponentProps<typeof FileExplorerPane>;

function renderPane(overrides: Partial<PaneProps> = {}) {
  const props: PaneProps = {
    files: FILES,
    activeFileId: 'f-main',
    entryFileId: 'f-main',
    onSelectFile: vi.fn(),
    onCreateFile: vi.fn(),
    onRenameFile: vi.fn(),
    onDeleteFile: vi.fn(),
    onSetEntryScene: vi.fn(),
    dirtyFileIds: new Set<string>(),
    sceneIndex: null,
    ...overrides,
  };
  const view = render(<FileExplorerPane {...props} />);
  return { ...view, props };
}

function row(fileId: string): HTMLElement {
  return screen.getByTestId(`file-item-${fileId}`);
}

/** The per-row "Script actions" button (title or aria-label "Script actions"). */
function actionsButton(fileId: string): HTMLElement {
  const btn = within(row(fileId))
    .queryAllByRole('button')
    .find(
      b =>
        b.getAttribute('title') === 'Script actions' ||
        b.getAttribute('aria-label') === 'Script actions',
    );
  if (!btn) throw new Error(`no "Script actions" button in row ${fileId}`);
  return btn;
}

function openActions(fileId: string): HTMLElement {
  fireEvent.click(actionsButton(fileId));
  return screen.getByRole('menu');
}

function isDisabled(el: HTMLElement): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

function startCreate(): HTMLInputElement {
  fireEvent.click(screen.getByRole('button', { name: 'New Script File' }));
  return screen.getByTestId('input-new-script-name') as HTMLInputElement;
}

beforeEach(() => {
  setupTestStore();
  useSceneIndexStore.setState({ ...initialSceneIndexState });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TC-07: FileExplorerPane rows (AC-08)', () => {
  it('TC-07: each row shows the file name without .vns', () => {
    renderPane();
    expect(within(row('f-main')).getByText('main')).toBeInTheDocument();
    expect(within(row('f-ch1')).getByText('chapter1')).toBeInTheDocument();
    expect(within(row('f-end')).getByText('ending')).toBeInTheDocument();
    expect(screen.queryByText('main.vns')).toBeNull();
    expect(screen.queryByText('chapter1.vns')).toBeNull();
  });

  it('TC-07: unsaved dot only on files in dirtyFileIds', () => {
    renderPane({ dirtyFileIds: new Set(['f-ch1']) });
    expect(within(row('f-ch1')).getByTitle('Unsaved changes')).toBeInTheDocument();
    expect(within(row('f-main')).queryByTitle('Unsaved changes')).toBeNull();
    expect(within(row('f-end')).queryByTitle('Unsaved changes')).toBeNull();
  });

  it('TC-07: secondary line "1 scene" / "3 scenes" counts the scenes of each file from the index', () => {
    renderPane({ sceneIndex: INDEX });
    expect(within(row('f-main')).getByText('3 scenes')).toBeInTheDocument();
    expect(within(row('f-ch1')).getByText('1 scene')).toBeInTheDocument();
  });

  it('TC-07: no secondary line when the scene index is null', () => {
    renderPane({ sceneIndex: null });
    for (const id of ['f-main', 'f-ch1', 'f-end']) {
      expect(within(row(id)).queryByText(/\d+ scenes?$/)).toBeNull();
    }
  });

  it('TC-07: only the file open in the current tab has aria-current="true"', () => {
    renderPane({ activeFileId: 'f-ch1' });
    expect(row('f-ch1').querySelector('[aria-current="true"]')).not.toBeNull();
    expect(row('f-main').querySelector('[aria-current="true"]')).toBeNull();
    expect(row('f-end').querySelector('[aria-current="true"]')).toBeNull();
    const pane = screen.getByTestId('pane-file-explorer');
    expect(pane.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
  });

  it('TC-07: no file has aria-current when no tab is open (activeFileId null)', () => {
    renderPane({ activeFileId: null });
    const pane = screen.getByTestId('pane-file-explorer');
    expect(pane.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
  });

  it('TC-07: clicking anywhere on the file card selects the file once', () => {
    const { props } = renderPane({
      activeFileId: 'f-ch1',
      entryFileId: 'f-main',
      sceneIndex: INDEX,
    });

    fireEvent.click(row('f-end'));
    expect(props.onSelectFile).toHaveBeenCalledTimes(1);
    expect(props.onSelectFile).toHaveBeenLastCalledWith('f-end');

    fireEvent.click(within(row('f-main')).getByText('3 scenes'));
    expect(props.onSelectFile).toHaveBeenCalledTimes(2);
    expect(props.onSelectFile).toHaveBeenLastCalledWith('f-main');

    fireEvent.click(screen.getByTestId('badge-entry-f-main'));
    expect(props.onSelectFile).toHaveBeenCalledTimes(3);
    expect(props.onSelectFile).toHaveBeenLastCalledWith('f-main');

    fireEvent.click(within(row('f-ch1')).getByText('chapter1'));
    expect(props.onSelectFile).toHaveBeenCalledTimes(4);
    expect(props.onSelectFile).toHaveBeenLastCalledWith('f-ch1');
  });

  it('TC-07: "New Script File" button comes before the first file row', () => {
    renderPane();
    const newBtn = screen.getByRole('button', { name: 'New Script File' });
    expect(newBtn).toHaveTextContent('New Script File');
    const firstRow = row('f-main');
    expect(
      newBtn.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe('TC-07: "Script actions" menu (AC-08)', () => {
  it('TC-07: rows have no loose rename/delete/entry buttons; the menu has exactly the 3 items', () => {
    renderPane();
    const r = row('f-ch1');
    expect(within(r).queryByRole('button', { name: 'Rename Script' })).toBeNull();
    expect(within(r).queryByRole('button', { name: 'Delete Script' })).toBeNull();
    expect(within(r).queryByRole('button', { name: 'Set as Entry Scene' })).toBeNull();

    const button = actionsButton('f-ch1');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');

    const menu = openActions('f-ch1');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map(i => i.textContent?.trim())).toEqual([
      'Rename Script',
      'Set as Entry Scene',
      'Delete Script',
    ]);
  });

  it('TC-07: "Delete Script" calls onDeleteFile for a deletable file', () => {
    const { props } = renderPane();
    const menu = openActions('f-ch1');
    const del = within(menu).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(del)).toBe(false);
    fireEvent.click(del);
    expect(props.onDeleteFile).toHaveBeenCalledWith('f-ch1');
  });

  it('TC-07: "Delete Script" is locked for the only script file, with title "Cannot delete the only script file"', () => {
    const solo: ScriptFile[] = [
      { id: 'f-solo', name: 'solo.vns', content: '', order: 0, version: 1 },
    ];
    const { props } = renderPane({
      files: solo,
      activeFileId: 'f-solo',
      entryFileId: null,
    });
    const menu = openActions('f-solo');
    const del = within(menu).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(del)).toBe(true);
    expect(del).toHaveAttribute('title', 'Cannot delete the only script file');
    fireEvent.click(del);
    expect(props.onDeleteFile).not.toHaveBeenCalled();
  });

  it('TC-07: "Set as Entry Scene" calls onSetEntryScene with the file name', () => {
    const { props } = renderPane();
    const menu = openActions('f-ch1');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Set as Entry Scene' }));
    expect(props.onSetEntryScene).toHaveBeenCalledWith('chapter1.vns');
  });

  it('TC-07: opening the menu does not select the file', () => {
    const { props } = renderPane();
    const menu = openActions('f-ch1');
    fireEvent.click(menu);
    expect(props.onSelectFile).not.toHaveBeenCalled();
  });
});

describe('TC-07: inline create (AC-08)', () => {
  it('TC-07: the create input has "Add" and "Cancel" buttons', () => {
    renderPane();
    startCreate();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('TC-07: Enter creates the file with the normalized name', () => {
    const { props } = renderPane();
    const input = startCreate();
    fireEvent.change(input, { target: { value: 'prologue' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(props.onCreateFile).toHaveBeenCalledWith('prologue.vns');
  });

  it('TC-07: clicking "Add" creates the file', () => {
    const { props } = renderPane();
    const input = startCreate();
    fireEvent.change(input, { target: { value: 'prologue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(props.onCreateFile).toHaveBeenCalledWith('prologue.vns');
  });

  it('TC-07: valid name then Cancel does not create and closes the input', () => {
    const { props } = renderPane();
    const input = startCreate();
    fireEvent.change(input, { target: { value: 'prologue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCreateFile).not.toHaveBeenCalled();
    expect(screen.queryByTestId('input-new-script-name')).toBeNull();
  });

  it('TC-07: blur alone does not create the file', () => {
    const { props } = renderPane();
    const input = startCreate();
    fireEvent.change(input, { target: { value: 'prologue' } });
    fireEvent.blur(input);
    expect(props.onCreateFile).not.toHaveBeenCalled();
  });

  it('TC-07: Esc cancels: input closes and nothing is created', () => {
    const { props } = renderPane();
    const input = startCreate();
    fireEvent.change(input, { target: { value: 'prologue' } });
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(props.onCreateFile).not.toHaveBeenCalled();
    expect(screen.queryByTestId('input-new-script-name')).toBeNull();
  });

  it.each([
    ['empty', '   '],
    ['forbidden character', 'bad/chapter'],
    ['duplicate (case-insensitive)', 'CHAPTER1'],
  ])(
    'TC-07: %s name shows the existing validation message and does not create',
    (_label, value) => {
      const expected = validateFileName(
        value,
        FILES.map(f => f.name),
      ).error;
      expect(expected).toBeTruthy();

      const { props } = renderPane();
      const input = startCreate();
      fireEvent.change(input, { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));

      expect(props.onCreateFile).not.toHaveBeenCalled();
      expect(screen.getByText(expected as string)).toBeInTheDocument();
    },
  );
});

describe('TC-07: inline rename (AC-08)', () => {
  function startRename(fileId: string): HTMLInputElement {
    const menu = openActions(fileId);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Rename Script' }));
    return screen.getByTestId(`input-rename-file-${fileId}`) as HTMLInputElement;
  }

  it('TC-07: rename input is prefilled and has "Save" and "Cancel" buttons', () => {
    renderPane();
    const input = startRename('f-ch1');
    expect(input).toHaveValue('chapter1');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('TC-07: "Save" renames with the normalized name; duplicate shows the existing message', () => {
    const { props } = renderPane();
    const input = startRename('f-ch1');

    fireEvent.change(input, { target: { value: 'ending' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(props.onRenameFile).not.toHaveBeenCalled();
    expect(screen.getByText('File "ending.vns" already exists!')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'chapter_one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(props.onRenameFile).toHaveBeenCalledWith('f-ch1', 'chapter_one.vns');
  });

  it('TC-07: Enter saves the rename', () => {
    const { props } = renderPane();
    const input = startRename('f-ch1');
    fireEvent.change(input, { target: { value: 'chapter_one' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(props.onRenameFile).toHaveBeenCalledWith('f-ch1', 'chapter_one.vns');
  });

  it('TC-07: blur does not rename', () => {
    const { props } = renderPane();
    const input = startRename('f-ch1');
    fireEvent.change(input, { target: { value: 'chapter_one' } });
    fireEvent.blur(input);
    expect(props.onRenameFile).not.toHaveBeenCalled();
  });

  it('TC-07: Cancel and Esc close the rename input without renaming', () => {
    const { props } = renderPane();
    let input = startRename('f-ch1');
    fireEvent.change(input, { target: { value: 'chapter_one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onRenameFile).not.toHaveBeenCalled();
    expect(screen.queryByTestId('input-rename-file-f-ch1')).toBeNull();

    input = startRename('f-ch1');
    fireEvent.change(input, { target: { value: 'chapter_two' } });
    fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });
    expect(props.onRenameFile).not.toHaveBeenCalled();
    expect(screen.queryByTestId('input-rename-file-f-ch1')).toBeNull();
  });

  it('TC-07: double-clicking the file name opens inline rename prefilled with clean name', () => {
    const { props } = renderPane();
    const nameEl = within(row('f-ch1')).getByText('chapter1');
    fireEvent.doubleClick(nameEl);

    const input = screen.getByTestId('input-rename-file-f-ch1') as HTMLInputElement;
    expect(input).toHaveValue('chapter1');

    // Clicking inside the card while renaming must not trigger file selection.
    fireEvent.click(row('f-ch1'));
    expect(props.onSelectFile).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'chapter_renamed' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(props.onRenameFile).toHaveBeenCalledWith('f-ch1', 'chapter_renamed.vns');
  });

  it('TC-07: double-clicking the card outside the file name does not open inline rename', () => {
    renderPane({ sceneIndex: INDEX });
    fireEvent.doubleClick(row('f-ch1'));
    expect(screen.queryByTestId('input-rename-file-f-ch1')).toBeNull();

    fireEvent.doubleClick(within(row('f-ch1')).getByText('1 scene'));
    expect(screen.queryByTestId('input-rename-file-f-ch1')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// StudioWorkspacePage thật: pane nhận dirtyFileIds và chỉ mục scene từ store.
// ---------------------------------------------------------------------------

const STUDIO_MAIN = [
  'scene intro {', // 1
  '    "Hello."', // 2
  '    goto ending', // 3
  '', // 4
  '    scene .sub {', // 5
  '        "Inside sub."', // 6
  '    }', // 7
  '}', // 8
  'scene ending {', // 9
  '    "The end."', // 10
  '}', // 11
].join('\n');

const STUDIO_CHAPTER = ['scene chapter {', '    "Chapter."', '}'].join('\n');

function makeStudioProject(): Project {
  return {
    id: 'proj-scripts-pane',
    title: 'Scripts Pane Project',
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
      { id: 'file-main', name: 'main.vns', order: 0, version: 1, content: STUDIO_MAIN },
      { id: 'file-ch', name: 'chapter.vns', order: 1, version: 1, content: STUDIO_CHAPTER },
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

describe('TC-07: Scripts pane inside StudioWorkspacePage (AC-08, AC-10)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
  });

  it('TC-07: scene counts come from the compiled scene index; dirty dot follows the store', async () => {
    const project = makeStudioProject();
    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={createRepo(project)}
        initialProject={project}
      />,
    );

    await waitFor(() => {
      expect(useSceneIndexStore.getState().index).not.toBeNull();
    });
    await waitFor(() => {
      expect(within(row('file-main')).getByText('3 scenes')).toBeInTheDocument();
    });
    expect(within(row('file-ch')).getByText('1 scene')).toBeInTheDocument();
    expect(within(row('file-main')).queryByTitle('Unsaved changes')).toBeNull();

    // Active tab is main.vns after load.
    expect(row('file-main').querySelector('[aria-current="true"]')).not.toBeNull();

    // Typing in the editor marks main.vns dirty.
    fireEvent.change(screen.getByTestId('monaco-fallback-textarea'), {
      target: { value: `${STUDIO_MAIN}\n` },
    });
    await waitFor(() => {
      expect(useProjectStore.getState().dirtyFileIds).toContain('file-main');
    });
    expect(within(row('file-main')).getByTitle('Unsaved changes')).toBeInTheDocument();
    expect(within(row('file-ch')).queryByTitle('Unsaved changes')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TC-07(entry) (Pha 6b): nhãn Entry và khoá Delete theo resolveEntryFileId
// ---------------------------------------------------------------------------

describe('TC-07(entry): FileExplorerPane follows entryFileId (AC-08)', () => {
  it('TC-07(entry): the file with entryFileId gets the Entry label and a locked Delete; main.vns is an ordinary file', () => {
    const { props } = renderPane({ entryFileId: 'f-ch1' });
    expect(within(row('f-ch1')).getByText('Entry')).toBeInTheDocument();
    expect(within(row('f-main')).queryByText('Entry')).toBeNull();

    const chDelete = within(openActions('f-ch1')).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(chDelete)).toBe(true);
    expect(chDelete).toHaveAttribute('title', 'Entry scene cannot be deleted');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });

    const mainDelete = within(openActions('f-main')).getByRole('menuitem', {
      name: 'Delete Script',
    });
    expect(isDisabled(mainDelete)).toBe(false);
    fireEvent.click(mainDelete);
    expect(props.onDeleteFile).toHaveBeenCalledWith('f-main');
  });

  it('TC-07(entry): entryFileId null -> no Entry label and main.vns is deletable', () => {
    const { props } = renderPane({ entryFileId: null });
    for (const id of ['f-main', 'f-ch1', 'f-end']) {
      expect(within(row(id)).queryByText('Entry')).toBeNull();
    }
    const mainDelete = within(openActions('f-main')).getByRole('menuitem', {
      name: 'Delete Script',
    });
    expect(isDisabled(mainDelete)).toBe(false);
    fireEvent.click(mainDelete);
    expect(props.onDeleteFile).toHaveBeenCalledWith('f-main');
  });
});

describe('TC-07(entry): entry file inside StudioWorkspacePage uses resolveEntryFileId (AC-08)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
  });

  function entryProject(entryScene: string | undefined, files: ScriptFile[]): Project {
    const base = makeStudioProject();
    return {
      ...base,
      id: `proj-entry-${entryScene ?? 'empty'}`,
      files,
      ...(entryScene !== undefined ? { entryScene } : {}),
    };
  }

  async function renderEntryStudio(project: Project): Promise<void> {
    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={createRepo(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
  }

  function expectEntry(entryId: string, others: string[]): void {
    expect(within(row(entryId)).getByText('Entry')).toBeInTheDocument();
    for (const id of others) {
      expect(within(row(id)).queryByText('Entry')).toBeNull();
    }
    const del = within(openActions(entryId)).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(del)).toBe(true);
    expect(del).toHaveAttribute('title', 'Entry scene cannot be deleted');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
  }

  it("TC-07(entry): entryScene 'start' with start.vns -> Entry on start.vns, main.vns deletable", async () => {
    await renderEntryStudio(
      entryProject('start', [
        { id: 'e-main', name: 'main.vns', order: 0, version: 1, content: STUDIO_CHAPTER },
        {
          id: 'e-start',
          name: 'start.vns',
          order: 1,
          version: 1,
          content: ['scene opening {', '    "Start."', '}'].join('\n'),
        },
      ]),
    );
    expectEntry('e-start', ['e-main']);
    const mainDelete = within(openActions('e-main')).getByRole('menuitem', {
      name: 'Delete Script',
    });
    expect(isDisabled(mainDelete)).toBe(false);
  });

  it("TC-07(entry): entryScene 'intro' declared in chapter1.vns (no file named intro) -> Entry on chapter1.vns", async () => {
    await renderEntryStudio(
      entryProject('intro', [
        {
          id: 'e-main',
          name: 'main.vns',
          order: 0,
          version: 1,
          content: ['scene other {', '    "Other."', '}'].join('\n'),
        },
        {
          id: 'e-ch1',
          name: 'chapter1.vns',
          order: 1,
          version: 1,
          content: ['scene intro {', '    "Intro."', '}'].join('\n'),
        },
      ]),
    );
    await waitFor(() => {
      expect(within(row('e-ch1')).getByText('Entry')).toBeInTheDocument();
    });
    expectEntry('e-ch1', ['e-main']);
  });

  it('TC-07(entry): empty entryScene -> Entry on main.vns', async () => {
    await renderEntryStudio(
      entryProject(undefined, [
        { id: 'e-ch1', name: 'chapter1.vns', order: 0, version: 1, content: STUDIO_CHAPTER },
        { id: 'e-main', name: 'main.vns', order: 1, version: 1, content: STUDIO_MAIN },
      ]),
    );
    expectEntry('e-main', ['e-ch1']);
  });
});

describe('TC-07: script right-click context menu', () => {
  it('TC-07(context): right-clicking a file card prevents default, clamps to viewport, and does not select file', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const { props } = renderPane();

    const ch1Row = row('f-ch1');
    const event = createEvent.contextMenu(ch1Row, { clientX: 1190, clientY: 790 });
    fireEvent(ch1Row, event);

    expect(event.defaultPrevented).toBe(true);
    expect(props.onSelectFile).not.toHaveBeenCalled();

    const menu = screen.getByRole('menu', { name: 'Script actions for chapter1.vns' });
    expect(menu.style.position).toBe('fixed');
    expect(menu.className).toContain('bg-tf-chrome-card');
    expect(menu.className).toContain('border-tf-chrome-input-border');
    expect(menu.className).toContain('rounded-[7px]');
    expect(menu.className).toContain('shadow-tf-float');
    expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(1200 - 176 - 8);
    expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(800 - 130 - 8);

    const items = within(menu).getAllByRole('menuitem');
    expect(items.map(i => i.textContent?.trim())).toEqual([
      'Rename Script',
      'Set as Entry Scene',
      'Delete Script',
    ]);
  });

  it('TC-07(context): dismisses on Escape (stopPropagation), outside click, and scroll', () => {
    const parentEscape = vi.fn();
    render(
      <div onKeyDown={parentEscape}>
        <FileExplorerPane
          files={FILES}
          activeFileId="f-main"
          onSelectFile={vi.fn()}
          onCreateFile={vi.fn()}
          onRenameFile={vi.fn()}
          onDeleteFile={vi.fn()}
        />
      </div>,
    );

    const pane = screen.getByTestId('pane-file-explorer');
    fireEvent.contextMenu(row('f-ch1'), { clientX: 100, clientY: 120 });
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(pane, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(parentEscape).not.toHaveBeenCalled();

    fireEvent.contextMenu(row('f-ch1'), { clientX: 100, clientY: 120 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(row('f-ch1'), { clientX: 100, clientY: 120 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.scroll(window);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('TC-07(context): clicking Rename Script starts inline rename and Delete Script is disabled for Entry scene', () => {
    renderPane({ entryFileId: 'f-main' });

    fireEvent.contextMenu(row('f-main'), { clientX: 60, clientY: 60 });
    const entryMenu = screen.getByRole('menu');
    const delItem = within(entryMenu).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(delItem)).toBe(true);

    fireEvent.contextMenu(row('f-ch1'), { clientX: 80, clientY: 100 });
    const ch1Menu = screen.getByRole('menu');
    fireEvent.click(within(ch1Menu).getByRole('menuitem', { name: 'Rename Script' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByTestId('input-rename-file-f-ch1')).toBeInTheDocument();
  });
});
