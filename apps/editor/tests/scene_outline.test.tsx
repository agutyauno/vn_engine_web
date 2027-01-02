// @vitest-environment jsdom
// apps/editor/tests/scene_outline.test.tsx
// TASK-editor-ui-redesign Pha 5 - TC-10 (AC-09, mục 4.4).
//
// Contract chọn cho SceneOutline (src/components/studio/SceneOutline.tsx, named export, component thuần):
//   file: ScriptFile | null                 // file của tab đang chọn; null → "No script tab open"
//   sceneIndex: SceneIndex | null           // StudioWorkspacePage truyền index của sceneIndexStore
//   onJumpToScene: (fileId: string, line: number) => void
//   onRunScene: (sceneName: string) => void // tên canonical (scene cục bộ: 'intro.sub')
// DOM quan sát được:
//   - <section aria-label="Scene Outline"> (role region); chiều cao Outline đặt bằng style.height (px)
//     trên chính phần tử này.
//   - nút tiêu đề "OUTLINE · <file.name>" có aria-expanded; thu gọn thì không render các dòng scene.
//   - mỗi dòng: data-testid="outline-row-<name canonical>", data-local="true|false"; scene cục bộ có
//     class thụt khác dòng thường; nút tên (displayName + "L<line>") và nút "Run" title="Run to <displayName>".
//   - thanh ngăn role="separator" aria-orientation="horizontal" (kéo bằng pointer, như ColumnSplitter):
//     kéo lên tăng chiều cao; kẹp trong [96px, 70% chiều cao khung tab Scripts].
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { SceneOutline } from '../src/components/studio/SceneOutline';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { PreviewBridge } from '../src/core/services/previewBridge';
import type { SceneIndex } from '../src/core/services/sceneIndex';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { HotReloadPayload } from '../src/core/stores/livePreviewStore';
import { setupTestStore } from './testStoreHelpers';

const MAIN_FILE: ScriptFile = {
  id: 'f-main',
  name: 'main.vns',
  content: '',
  order: 0,
  version: 1,
};
const EMPTY_FILE: ScriptFile = {
  id: 'f-empty',
  name: 'notes.vns',
  content: '',
  order: 1,
  version: 1,
};

// Deliberately not in line order, with scenes of another file mixed in.
const INDEX: SceneIndex = {
  scenes: [
    { name: 'ending', displayName: 'ending', isLocal: false, fileId: 'f-main', line: 12 },
    { name: 'other', displayName: 'other', isLocal: false, fileId: 'f-other', line: 3 },
    { name: 'intro', displayName: 'intro', isLocal: false, fileId: 'f-main', line: 2 },
    { name: 'intro.sub', displayName: '.sub', isLocal: true, fileId: 'f-main', line: 7 },
  ],
  references: [],
};

function renderOutline(file: ScriptFile | null, sceneIndex: SceneIndex | null = INDEX) {
  const onJumpToScene = vi.fn();
  const onRunScene = vi.fn();
  const view = render(
    <div data-testid="scripts-tab-host">
      <SceneOutline
        file={file}
        sceneIndex={sceneIndex}
        onJumpToScene={onJumpToScene}
        onRunScene={onRunScene}
      />
    </div>,
  );
  return { ...view, onJumpToScene, onRunScene };
}

function outlineRows(): HTMLElement[] {
  return screen.queryAllByTestId(/^outline-row-/);
}

function rowFor(name: string): HTMLElement {
  return screen.getByTestId(`outline-row-${name}`);
}

/** The scene name (jump) button of a row: the button that is not "Run". */
function jumpButton(name: string): HTMLElement {
  const btn = within(rowFor(name))
    .getAllByRole('button')
    .find(b => b.textContent?.trim() !== 'Run');
  if (!btn) throw new Error(`no jump button in outline row ${name}`);
  return btn;
}

beforeEach(() => {
  setupTestStore();
  useSceneIndexStore.setState({ ...initialSceneIndexState });
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TC-10: SceneOutline component (AC-09)', () => {
  it('TC-10: header "OUTLINE · main.vns" toggles aria-expanded and hides the rows', () => {
    renderOutline(MAIN_FILE);
    const header = screen.getByRole('button', { name: /OUTLINE · main\.vns/ });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(outlineRows()).toHaveLength(3);

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(outlineRows()).toHaveLength(0);

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(outlineRows()).toHaveLength(3);
  });

  it('TC-10: lists only the scenes of the open file, in file (line) order, with L<line>', () => {
    renderOutline(MAIN_FILE);
    expect(outlineRows().map(r => r.getAttribute('data-testid'))).toEqual([
      'outline-row-intro',
      'outline-row-intro.sub',
      'outline-row-ending',
    ]);
    expect(screen.queryByTestId('outline-row-other')).toBeNull();

    expect(jumpButton('intro')).toHaveTextContent('intro');
    expect(jumpButton('intro')).toHaveTextContent('L2');
    expect(jumpButton('ending')).toHaveTextContent('L12');
  });

  it('TC-10: local scene shows ".sub", is marked local and indented; a normal scene shows its name', () => {
    renderOutline(MAIN_FILE);
    const sub = rowFor('intro.sub');
    const intro = rowFor('intro');

    expect(jumpButton('intro.sub')).toHaveTextContent('.sub');
    expect(jumpButton('intro.sub')).toHaveTextContent('L7');
    expect(jumpButton('intro.sub')).not.toHaveTextContent('intro.sub');
    expect(sub).toHaveAttribute('data-local', 'true');
    expect(intro).toHaveAttribute('data-local', 'false');
    // Indentation is a visual class on the row: the local row's class list differs.
    expect(sub.className).not.toBe(intro.className);
  });

  it('TC-10: clicking a scene name jumps to its declaration line in that file', () => {
    const { onJumpToScene } = renderOutline(MAIN_FILE);
    fireEvent.click(jumpButton('intro.sub'));
    expect(onJumpToScene).toHaveBeenCalledWith('f-main', 7);
  });

  it('TC-10: Run uses the canonical name; title is "Run to <display name>"', () => {
    const { onRunScene } = renderOutline(MAIN_FILE);

    const subRun = within(rowFor('intro.sub')).getByRole('button', { name: /Run/ });
    expect(subRun).toHaveAttribute('title', 'Run to .sub');
    expect(subRun).toHaveTextContent('Run');
    fireEvent.click(subRun);
    expect(onRunScene).toHaveBeenLastCalledWith('intro.sub');

    const introRun = within(rowFor('intro')).getByRole('button', { name: /Run/ });
    expect(introRun).toHaveAttribute('title', 'Run to intro');
    fireEvent.click(introRun);
    expect(onRunScene).toHaveBeenLastCalledWith('intro');
  });

  it('TC-10: a file without scenes shows "No scenes declared in this script."', () => {
    renderOutline(EMPTY_FILE);
    expect(screen.getByText('No scenes declared in this script.')).toBeInTheDocument();
    expect(outlineRows()).toHaveLength(0);
  });

  it('TC-10: no open tab shows "No script tab open"', () => {
    renderOutline(null);
    expect(screen.getByText('No script tab open')).toBeInTheDocument();
    expect(outlineRows()).toHaveLength(0);
  });

  describe('TC-10: resize separator clamps the outline height to [96px, 70%]', () => {
    const TAB_HEIGHT = 500;

    beforeEach(() => {
      // Every element (the Scripts tab host included) reports 500px tall.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 260,
        bottom: TAB_HEIGHT,
        width: 260,
        height: TAB_HEIGHT,
        toJSON: () => ({}),
      } as DOMRect);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(TAB_HEIGHT);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(TAB_HEIGHT);
    });

    function drag(separator: HTMLElement, fromY: number, toY: number) {
      fireEvent.pointerDown(separator, { clientX: 100, clientY: fromY, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 100, clientY: toY, pointerId: 1 });
      fireEvent.pointerUp(window, { clientX: 100, clientY: toY, pointerId: 1 });
    }

    function outlineHeight(): string {
      return screen.getByRole('region', { name: 'Scene Outline' }).style.height;
    }

    it('TC-10: dragging far up stops at 70% of the Scripts tab (350px)', () => {
      renderOutline(MAIN_FILE);
      const separator = screen.getByRole('separator');
      expect(separator).toHaveAttribute('aria-orientation', 'horizontal');
      drag(separator, 300, -2000);
      expect(outlineHeight()).toBe(`${TAB_HEIGHT * 0.7}px`);
    });

    it('TC-10: dragging far down stops at 96px', () => {
      renderOutline(MAIN_FILE);
      drag(screen.getByRole('separator'), 300, 4000);
      expect(outlineHeight()).toBe('96px');
    });
  });
});

// ---------------------------------------------------------------------------
// StudioWorkspacePage thật
// ---------------------------------------------------------------------------

const PROJECT_ID = 'proj-scene-outline';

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
    title: 'Scene Outline Project',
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
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('TC-10: Scene Outline inside StudioWorkspacePage (AC-09, 4.4)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
  });

  afterEach(() => {
    setupTestStore();
  });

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
    await waitFor(() => {
      const scenes = useSceneIndexStore.getState().index?.scenes ?? [];
      expect(scenes.map(s => s.name)).toEqual(
        expect.arrayContaining(['intro', 'intro.sub', 'ending', 'chapter']),
      );
    });
  }

  it('TC-10: Outline sits below the script list in the Scripts tab and shows the open file', async () => {
    await renderStudio();
    const nav = screen.getByTestId('col-navigation');
    const region = within(nav).getByRole('region', { name: 'Scene Outline' });
    const lastFileRow = screen.getByTestId('file-item-file-ch');
    expect(
      lastFileRow.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(within(region).getByRole('button', { name: /OUTLINE · main\.vns/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(region).getByTestId('outline-row-intro.sub')).toBeInTheDocument();
    });
    expect(within(region).queryByTestId('outline-row-chapter')).toBeNull();

    act(() => {
      useEditorUIStore.getState().selectTab('file-ch');
    });
    expect(
      within(region).getByRole('button', { name: /OUTLINE · chapter\.vns/ }),
    ).toBeInTheDocument();
    expect(within(region).getByTestId('outline-row-chapter')).toBeInTheDocument();
    expect(within(region).queryByTestId('outline-row-intro')).toBeNull();
  });

  it('TC-10: clicking a scene name sets cursorJumpTarget { line, col: 1 } on the right file', async () => {
    await renderStudio();
    const region = screen.getByRole('region', { name: 'Scene Outline' });
    await waitFor(() => {
      expect(within(region).getByTestId('outline-row-ending')).toBeInTheDocument();
    });
    const row = within(region).getByTestId('outline-row-ending');
    const jump = within(row)
      .getAllByRole('button')
      .find(b => b.textContent?.trim() !== 'Run');
    if (!jump) throw new Error('no jump button');

    fireEvent.click(jump);

    expect(useEditorUIStore.getState().activeFileId).toBe('file-main');
    expect(useEditorUIStore.getState().cursorJumpTarget).toEqual({ line: 10, col: 1 });
  });

  it('TC-10: Run on a local scene runs like Run from Cursor with the canonical scene (startMode "scene")', async () => {
    await renderStudio();
    const region = screen.getByRole('region', { name: 'Scene Outline' });
    await waitFor(() => {
      expect(within(region).getByTestId('outline-row-intro.sub')).toBeInTheDocument();
    });

    fireEvent.click(
      within(within(region).getByTestId('outline-row-intro.sub')).getByRole('button', {
        name: /Run/,
      }),
    );

    await waitFor(() => {
      const launches = hotReloadSpy.mock.calls
        .map(([p]) => p)
        .filter(p => p.startMode !== undefined);
      expect(launches).toHaveLength(1);
    });
    const payload = hotReloadSpy.mock.calls.map(([p]) => p).find(p => p.startMode !== undefined);
    expect(payload).toHaveProperty('scene', 'intro.sub');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('restart');
  });
});
