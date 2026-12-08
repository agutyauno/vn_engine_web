// @vitest-environment jsdom
// apps/editor/tests/editor_tabs_breadcrumb.test.tsx
// TASK-editor-ui-redesign Pha 5 - TC-11 (AC-11), TC-12 (AC-12), mục 4.4.
//
// Contract chọn:
//   EditorTabBar (props giữ nguyên, chỉ nới activeFileId: string | null):
//     - mỗi tab là phần tử role="tab" (aria-selected), chứa tên bỏ .vns và chấm dirty (title "Unsaved changes");
//     - nút đóng là nút anh em của tab, aria-label="Close <tên> tab";
//     - nút "+" aria-label="New Script File" gọi onNewFile.
//   EditorBreadcrumb (named export mới trong EditorTabBar.tsx):
//     file: ScriptFile | null; sceneIndex: SceneIndex | null; cursorLine: number;
//     onJumpToScene: (fileId: string, line: number) => void
//     - phần tử data-testid="editor-breadcrumb": nút "<file.name> › <displayName>" (aria-haspopup="menu",
//       aria-expanded); không có file → chữ "No script tab open";
//     - menu role="menu", mỗi scene của file là role="menuitem" (displayName + "L<line>"), theo thứ tự dòng.
//   StudioWorkspacePage: breadcrumb đặt trên Monaco, theo dòng con trỏ (onCursorChange của Monaco);
//   "+" mở ô nhập tên script mới trong tab Scripts (không tạo file ngay).
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { EditorTabBar, EditorBreadcrumb } from '../src/components/studio/EditorTabBar';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import type { SceneIndex } from '../src/core/services/sceneIndex';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { setupTestStore } from './testStoreHelpers';

// Monaco does not mount in jsdom. Wrap the real container so tests can fire `onCursorChange`
// (as Monaco's onDidChangeCursorPosition would) while the real empty state still renders.
vi.mock('../src/components/studio/MonacoEditorContainer', async () => {
  const actual = await vi.importActual<
    typeof import('../src/components/studio/MonacoEditorContainer')
  >('../src/components/studio/MonacoEditorContainer');
  const ReactMod = await import('react');
  type Props = React.ComponentProps<typeof actual.MonacoEditorContainer>;
  const Wrapped = ReactMod.forwardRef<unknown, Props>(function WrappedMonaco(props, ref) {
    return ReactMod.createElement(
      ReactMod.Fragment,
      null,
      ReactMod.createElement('input', {
        'data-testid': 'test-monaco-cursor-line',
        type: 'number',
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          props.onCursorChange?.(Number(e.target.value), 1),
      }),
      ReactMod.createElement(actual.MonacoEditorContainer, {
        ...props,
        ref: ref as React.Ref<never>,
      }),
    );
  });
  return { ...actual, MonacoEditorContainer: Wrapped };
});

const FILES: ScriptFile[] = [
  { id: 'file-1', name: 'chapter1.vns', content: '', order: 0, version: 1 },
  { id: 'file-2', name: 'chapter2.vns', content: '', order: 1, version: 1 },
];

beforeEach(() => {
  setupTestStore();
  useSceneIndexStore.setState({ ...initialSceneIndexState });
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// TC-11: EditorTabBar
// ---------------------------------------------------------------------------

describe('TC-11: EditorTabBar (AC-11)', () => {
  function renderBar(overrides: Partial<React.ComponentProps<typeof EditorTabBar>> = {}) {
    const props: React.ComponentProps<typeof EditorTabBar> = {
      files: FILES,
      openFileIds: ['file-1', 'file-2'],
      activeFileId: 'file-1',
      dirtyFileIds: new Set(['file-2']),
      onSelectTab: vi.fn(),
      onCloseTab: vi.fn(),
      onNewFile: vi.fn(),
      ...overrides,
    };
    render(<EditorTabBar {...props} />);
    return props;
  }

  it('TC-11: each open file is a role="tab" with the name without .vns and aria-selected', () => {
    renderBar();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveTextContent('chapter1');
    expect(tabs[0]).not.toHaveTextContent('chapter1.vns');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveTextContent('chapter2');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
  });

  it('TC-11: unsaved dot only inside the tab of a dirty file', () => {
    renderBar();
    const [tab1, tab2] = screen.getAllByRole('tab') as [HTMLElement, HTMLElement];
    expect(within(tab2).getByTitle('Unsaved changes')).toBeInTheDocument();
    expect(within(tab1).queryByTitle('Unsaved changes')).toBeNull();
  });

  it('TC-11: clicking a tab selects it; the close button "Close <name> tab" closes it only', () => {
    const props = renderBar();
    fireEvent.click(screen.getAllByRole('tab')[1] as HTMLElement);
    expect(props.onSelectTab).toHaveBeenCalledWith('file-2');

    fireEvent.click(screen.getByRole('button', { name: 'Close chapter1 tab' }));
    expect(props.onCloseTab).toHaveBeenCalledWith('file-1');
    expect(props.onSelectTab).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Close chapter2 tab' })).toBeInTheDocument();
  });

  it('TC-11: the "+" button is labelled "New Script File" and calls onNewFile', () => {
    const props = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'New Script File' }));
    expect(props.onNewFile).toHaveBeenCalledTimes(1);
  });

  it('TC-11: no open tab (openFileIds [], activeFileId null) renders no tab but keeps "+"', () => {
    renderBar({ openFileIds: [], activeFileId: null });
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'New Script File' })).toBeInTheDocument();
  });

  it('TC-11: no Code / Split / Route Map switches', () => {
    renderBar();
    for (const name of [/route map/i, /^split$/i, /^code$/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
      expect(screen.queryByRole('tab', { name })).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// TC-12: EditorBreadcrumb
// ---------------------------------------------------------------------------

const MAIN_FILE: ScriptFile = { id: 'f-main', name: 'main.vns', content: '', order: 0, version: 1 };
const BARE_FILE: ScriptFile = {
  id: 'f-bare',
  name: 'notes.vns',
  content: '',
  order: 1,
  version: 1,
};

const INDEX: SceneIndex = {
  scenes: [
    { name: 'ending', displayName: 'ending', isLocal: false, fileId: 'f-main', line: 10 },
    { name: 'intro', displayName: 'intro', isLocal: false, fileId: 'f-main', line: 2 },
    { name: 'intro.sub', displayName: '.sub', isLocal: true, fileId: 'f-main', line: 6 },
    // Another file's scene on an earlier line must never be picked for main.vns.
    { name: 'other', displayName: 'other', isLocal: false, fileId: 'f-other', line: 1 },
  ],
  references: [],
};

describe('TC-12: EditorBreadcrumb (AC-12)', () => {
  function renderCrumb(file: ScriptFile | null, cursorLine: number) {
    const onJumpToScene = vi.fn();
    const view = render(
      <div>
        <button type="button">outside</button>
        <EditorBreadcrumb
          file={file}
          sceneIndex={INDEX}
          cursorLine={cursorLine}
          onJumpToScene={onJumpToScene}
        />
      </div>,
    );
    return { ...view, onJumpToScene };
  }

  function crumb(): HTMLElement {
    return screen.getByTestId('editor-breadcrumb');
  }

  it.each([
    [1, 'main.vns'],
    [2, 'main.vns › intro'],
    [4, 'main.vns › intro'],
    [6, 'main.vns › .sub'],
    [8, 'main.vns › .sub'],
    [10, 'main.vns › ending'],
    [40, 'main.vns › ending'],
  ])('TC-12: cursor line %i -> "%s"', (line, expected) => {
    renderCrumb(MAIN_FILE, line);
    expect(crumb().textContent?.trim()).toBe(expected);
  });

  it('TC-12: a file without scenes shows only the file name', () => {
    renderCrumb(BARE_FILE, 5);
    expect(crumb().textContent?.trim()).toBe('notes.vns');
  });

  it('TC-12: following the cursor: rerender with a new line updates the scene', () => {
    const onJumpToScene = vi.fn();
    const { rerender } = render(
      <EditorBreadcrumb
        file={MAIN_FILE}
        sceneIndex={INDEX}
        cursorLine={3}
        onJumpToScene={onJumpToScene}
      />,
    );
    expect(crumb().textContent?.trim()).toBe('main.vns › intro');
    rerender(
      <EditorBreadcrumb
        file={MAIN_FILE}
        sceneIndex={INDEX}
        cursorLine={11}
        onJumpToScene={onJumpToScene}
      />,
    );
    expect(crumb().textContent?.trim()).toBe('main.vns › ending');
  });

  it('TC-12: clicking opens a menu of the file scenes (name, L<line>) in line order', () => {
    renderCrumb(MAIN_FILE, 4);
    expect(crumb()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(crumb());
    expect(crumb()).toHaveAttribute('aria-expanded', 'true');

    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('intro');
    expect(items[0]).toHaveTextContent('L2');
    expect(items[1]).toHaveTextContent('.sub');
    expect(items[1]).toHaveTextContent('L6');
    expect(items[2]).toHaveTextContent('ending');
    expect(items[2]).toHaveTextContent('L10');
  });

  it('TC-12: choosing an item jumps to that line and closes the menu', () => {
    const { onJumpToScene } = renderCrumb(MAIN_FILE, 4);
    fireEvent.click(crumb());
    fireEvent.click(screen.getByRole('menuitem', { name: /ending/ }));
    expect(onJumpToScene).toHaveBeenCalledWith('f-main', 10);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('TC-12: Escape closes the menu without jumping', () => {
    const { onJumpToScene } = renderCrumb(MAIN_FILE, 4);
    fireEvent.click(crumb());
    const menu = screen.getByRole('menu');
    fireEvent.keyDown(within(menu).getAllByRole('menuitem')[0] as HTMLElement, {
      key: 'Escape',
      code: 'Escape',
    });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onJumpToScene).not.toHaveBeenCalled();
  });

  it('TC-12: clicking outside closes the menu without jumping', () => {
    const { onJumpToScene } = renderCrumb(MAIN_FILE, 4);
    fireEvent.click(crumb());
    expect(screen.getByRole('menu')).toBeInTheDocument();

    const outside = screen.getByRole('button', { name: 'outside' });
    fireEvent.pointerDown(outside);
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);

    expect(screen.queryByRole('menu')).toBeNull();
    expect(onJumpToScene).not.toHaveBeenCalled();
  });

  it('TC-12: no open tab shows "No script tab open"', () => {
    renderCrumb(null, 1);
    expect(crumb()).toHaveTextContent('No script tab open');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// StudioWorkspacePage thật
// ---------------------------------------------------------------------------

const PROJECT_ID = 'proj-tabs-breadcrumb';

const MAIN_SOURCE = [
  '', // 1
  'scene intro {', // 2
  '    "Hello."', // 3
  '    goto ending', // 4
  '', // 5
  '    scene .sub {', // 6
  '        "Inside sub."', // 7
  '    }', // 8
  '}', // 9
  'scene ending {', // 10
  '    "The end."', // 11
  '}', // 12
].join('\n');

const CHAPTER_SOURCE = ['scene chapter {', '    "Chapter."', '}'].join('\n');

function makeProject(): Project {
  return {
    id: PROJECT_ID,
    title: 'Tabs Breadcrumb Project',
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
      { id: 'file-ch', name: 'chapter.vns', order: 1, version: 1, content: CHAPTER_SOURCE },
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
    deleteAssetBlob: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

async function renderStudio(): Promise<void> {
  const project = makeProject();
  render(
    <StudioWorkspacePage
      projectId={PROJECT_ID}
      repository={createRepo(project)}
      initialProject={project}
    />,
  );
  await waitFor(() => {
    expect(useProjectStore.getState().project).not.toBeNull();
  });
}

function tabBar(): HTMLElement {
  return screen.getByTestId('workspace-tab-bar');
}

describe('TC-11: tab bar inside StudioWorkspacePage (AC-11)', () => {
  it('TC-11: closing every tab leaves no tab and the editor shows "No script tab open" (no reopen fallback)', async () => {
    await renderStudio();
    expect(within(tabBar()).getAllByRole('tab')).toHaveLength(2);

    fireEvent.click(within(tabBar()).getByRole('button', { name: 'Close main tab' }));
    fireEvent.click(within(tabBar()).getByRole('button', { name: 'Close chapter tab' }));

    expect(useEditorUIStore.getState().openFileIds).toEqual([]);
    expect(useEditorUIStore.getState().activeFileId).toBeNull();
    expect(within(tabBar()).queryAllByRole('tab')).toHaveLength(0);
    expect(screen.queryByTestId('monaco-fallback-textarea')).toBeNull();

    const workspace = screen.getByTestId('col-workspace');
    expect(within(workspace).getByTestId('editor-breadcrumb')).toHaveTextContent(
      'No script tab open',
    );
    expect(
      within(screen.getByRole('region', { name: 'Scene Outline' })).getByText('No script tab open'),
    ).toBeInTheDocument();

    // Still nothing reopened after pending effects/compiles settle.
    await act(async () => {
      await new Promise(r => setTimeout(r, 300));
    });
    expect(useEditorUIStore.getState().openFileIds).toEqual([]);
    expect(within(tabBar()).queryAllByRole('tab')).toHaveLength(0);

    // Reopen by clicking the file in the Scripts tab.
    fireEvent.click(within(screen.getByTestId('file-item-file-ch')).getByText('chapter'));
    const tabs = within(tabBar()).getAllByRole('tab');
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toHaveTextContent('chapter');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  it.each([
    ['collapsed (last tab Assets)', { activeTab: null, lastSidebarTab: 'assets' } as const],
    ['on Assets', { activeTab: 'assets', lastSidebarTab: 'assets' } as const],
    ['on Scripts', { activeTab: 'scripts', lastSidebarTab: 'scripts' } as const],
  ])(
    'TC-11: "+" with the sidetab %s opens Scripts and focuses the new script name input',
    async (_label, ui) => {
      setupTestStore({ ui });
      await renderStudio();
      const before = useProjectStore.getState().project?.files.length;

      fireEvent.click(within(tabBar()).getByRole('button', { name: 'New Script File' }));

      expect(useEditorUIStore.getState().activeTab).toBe('scripts');
      const input = await screen.findByTestId('input-new-script-name');
      expect(
        within(screen.getByTestId('pane-file-explorer')).getByTestId('input-new-script-name'),
      ).toBe(input);
      await waitFor(() => {
        expect(document.activeElement).toBe(input);
      });
      // "+" opens the input; it does not create a file by itself.
      expect(useProjectStore.getState().project?.files.length).toBe(before);
    },
  );

  // goldfish-diff Pha 5 F1: re-selecting the already open Scripts tab must not break "+".
  it('TC-11: "+" opens the input again after Cancel and a click on the selected Scripts tab', async () => {
    setupTestStore({ ui: { activeTab: 'scripts', lastSidebarTab: 'scripts' } });
    await renderStudio();
    const plus = () => within(tabBar()).getByRole('button', { name: 'New Script File' });

    fireEvent.click(plus());
    await screen.findByTestId('input-new-script-name');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('input-new-script-name')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /^Scripts/ }));
    fireEvent.click(plus());

    const input = await screen.findByTestId('input-new-script-name');
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  // goldfish-diff Pha 5 F2: reopening the sidetab with Ctrl+B must not reopen the create input.
  it('TC-11: after "+" and Cancel, Ctrl+B twice reopens Scripts without the create input', async () => {
    setupTestStore({ ui: { activeTab: 'scripts', lastSidebarTab: 'scripts' } });
    await renderStudio();

    fireEvent.click(within(tabBar()).getByRole('button', { name: 'New Script File' }));
    await screen.findByTestId('input-new-script-name');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(useEditorUIStore.getState().activeTab).toBeNull();
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(useEditorUIStore.getState().activeTab).toBe('scripts');

    await screen.findByTestId('pane-file-explorer');
    expect(screen.queryByTestId('input-new-script-name')).toBeNull();
  });

  it('TC-11: no Route Map / Split / Code switch anywhere in the Studio', async () => {
    await renderStudio();
    for (const name of [/route map/i, /^split$/i, /^code$/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('TC-12: breadcrumb inside StudioWorkspacePage (AC-12)', () => {
  async function renderWithIndex(): Promise<void> {
    await renderStudio();
    await waitFor(() => {
      const names = (useSceneIndexStore.getState().index?.scenes ?? []).map(s => s.name);
      expect(names).toEqual(expect.arrayContaining(['intro', 'intro.sub', 'ending']));
    });
  }

  function setCursor(line: number) {
    fireEvent.change(screen.getByTestId('test-monaco-cursor-line'), {
      target: { value: String(line) },
    });
  }

  it('TC-12: breadcrumb above the editor follows the Monaco cursor line', async () => {
    await renderWithIndex();
    const crumb = within(screen.getByTestId('col-workspace')).getByTestId('editor-breadcrumb');
    expect(
      crumb.compareDocumentPosition(screen.getByTestId('monaco-editor-container')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    setCursor(1);
    await waitFor(() => expect(crumb.textContent?.trim()).toBe('main.vns'));
    setCursor(4);
    await waitFor(() => expect(crumb.textContent?.trim()).toBe('main.vns › intro'));
    setCursor(7);
    await waitFor(() => expect(crumb.textContent?.trim()).toBe('main.vns › .sub'));
    setCursor(10);
    await waitFor(() => expect(crumb.textContent?.trim()).toBe('main.vns › ending'));
  });

  it('TC-12: choosing a scene from the breadcrumb menu sets cursorJumpTarget { line, col: 1 }', async () => {
    await renderWithIndex();
    setCursor(3);
    const crumb = screen.getByTestId('editor-breadcrumb');
    await waitFor(() => expect(crumb.textContent?.trim()).toBe('main.vns › intro'));

    fireEvent.click(crumb);
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /ending/ }));

    expect(useEditorUIStore.getState().activeFileId).toBe('file-main');
    expect(useEditorUIStore.getState().cursorJumpTarget).toEqual({ line: 10, col: 1 });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
