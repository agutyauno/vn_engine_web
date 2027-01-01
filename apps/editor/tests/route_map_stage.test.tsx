// @vitest-environment jsdom
// ============================================================================
// TASK-route-map-ui, Phase H, TC-33 (AC-08, AC-21, 4.1): the editor stage has a
// Code / Split / Route Map button group (role="group", aria-label "Workspace layout mode",
// aria-pressed on the selected button). Default is Code and the Route Map pane
// ([data-testid="route-map-pane"]) is not in the DOM. Split shows the editor and the pane with a
// role="separator" handle between them; Route Map shows the pane without the editor.
// The mode is persisted with the layout in localStorage['vn_editor_layout_dims'], survives other
// layout writes (setNavWidth) and is read back when uiStore is loaded again.
// The editor is found by [data-testid="monaco-editor-container"] (MonacoEditorContainer renders it
// in jsdom with the fallback textarea).
//
// TC-41b (b), (c) (AC-08b): leaving Route Map restores Monaco's cursor to the line the page
// remembers, and "Insert at cursor" in Route Map switches to Split and inserts once the editor is
// ready. `monaco-editor` is replaced by a fake editor (below). The TC-33 tests keep the jsdom user
// agent, so the container never loads Monaco there and keeps its fallback textarea; the TC-41b
// tests pretend to be a browser so the fake editor is created.
//
// TC-35 (Jump to Code part, AC-10) and TC-42 (AC-10b), Phase I2: in Route Map mode, Jump to Code
// in the Route Map inspector, a Problems row and an Outline item switch the stage to Split and the
// (fake) Monaco cursor lands on the target line. In Code mode a Problems click keeps Code.
// ============================================================================
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within, act } from '@testing-library/react';
import type { AssetRef, EngineDiagnostic, Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
interface FakePosition {
  lineNumber: number;
  column: number;
}

interface FakeEdit {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
  text: string;
}

const fakeMonaco = vi.hoisted(() => {
  interface Editor {
    value: string;
    position: FakePosition | null;
    setPosition: ReturnType<typeof vi.fn>;
    /** Fires onDidChangeCursorPosition as Monaco does when the user moves the caret. */
    emitCursor: (position: FakePosition) => void;
  }
  const editors: Editor[] = [];

  function offsetOf(value: string, line: number, column: number): number {
    const lines = value.split('\n');
    let offset = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) offset += (lines[i] ?? '').length + 1;
    return offset + column - 1;
  }

  function createEditor(initialValue: string) {
    const contentListeners: Array<(e: unknown) => void> = [];
    const cursorListeners: Array<(e: { position: FakePosition }) => void> = [];
    const fireContent = () => contentListeners.forEach(l => l({ changes: [] }));
    const editor = {
      value: initialValue,
      position: null as FakePosition | null,
      getValue: () => editor.value,
      setValue: (value: string) => {
        editor.value = value;
        fireContent();
      },
      getModel: () => ({
        getLineContent: (line: number) => editor.value.split('\n')[line - 1] ?? '',
      }),
      getPosition: () => editor.position,
      setPosition: vi.fn((position: FakePosition) => {
        editor.position = position;
      }),
      revealLineInCenter: vi.fn(),
      focus: vi.fn(),
      dispose: vi.fn(),
      onDidChangeModelContent: (listener: (e: unknown) => void) => {
        contentListeners.push(listener);
        return { dispose: () => undefined };
      },
      onDidChangeCursorPosition: (listener: (e: { position: FakePosition }) => void) => {
        cursorListeners.push(listener);
        return { dispose: () => undefined };
      },
      executeEdits: vi.fn((_source: string, edits: FakeEdit[]) => {
        for (const edit of edits) {
          const { startLineNumber, startColumn, endLineNumber, endColumn } = edit.range;
          const start = offsetOf(editor.value, startLineNumber, startColumn);
          const end = offsetOf(editor.value, endLineNumber, endColumn);
          editor.value = editor.value.slice(0, start) + edit.text + editor.value.slice(end);
        }
        fireContent();
        return true;
      }),
      emitCursor: (position: FakePosition) => {
        editor.position = position;
        cursorListeners.forEach(l => l({ position }));
      },
    };
    editors.push(editor);
    return editor;
  }

  return { editors, createEditor };
});

vi.mock('monaco-editor', () => ({
  editor: {
    create: (_container: HTMLElement, options: { value?: string }) =>
      fakeMonaco.createEditor(options.value ?? ''),
    registerCommand: () => ({ dispose: () => undefined }),
    setModelMarkers: () => undefined,
  },
  MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
}));
vi.mock('../src/monacoEnvironment', () => ({ setupMonacoEnvironment: () => undefined }));
vi.mock('../src/vnsLanguage', () => ({ registerVnsLanguage: () => undefined }));
vi.mock('../src/vnsLanguageFeatures', () => ({
  registerVnsLanguageFeatures: () => ({ dispose: () => undefined }),
}));
vi.mock('../src/core/services/vnsContextProvider', () => ({
  createVnsProjectContext: () => ({}),
}));
vi.mock('../src/core/services/monacoMarkerBridge', () => ({ syncMonacoMarkers: () => undefined }));

import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-route-map-stage';
const STORAGE_KEY = 'vn_editor_layout_dims';

function makeProject(assets: AssetRef[] = []): Project {
  const files: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'main.vns',
      order: 0,
      version: 1,
      content: 'scene intro {\n  "Intro line"\n  goto chapter2\n}\n',
    },
    {
      id: 'file-2',
      name: 'chapter2.vns',
      order: 1,
      version: 1,
      content: 'scene chapter2 {\n  "Chapter two line"\n  end\n}\n',
    },
  ];

  return {
    id: PROJECT_ID,
    title: 'Route Map Stage Project',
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
    files,
    assets,
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject)) as Project;
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated)) as Project;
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

function readStoredLayout(): Record<string, unknown> {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) throw new Error(`localStorage['${STORAGE_KEY}'] is empty`);
  return JSON.parse(raw) as Record<string, unknown>;
}

function modeGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Workspace layout mode' });
}

function modeButton(name: 'Code' | 'Split' | 'Route Map'): HTMLElement {
  return within(modeGroup()).getByRole('button', { name });
}

function expectPressed(selected: 'Code' | 'Split' | 'Route Map'): void {
  for (const name of ['Code', 'Split', 'Route Map'] as const) {
    expect(modeButton(name)).toHaveAttribute('aria-pressed', name === selected ? 'true' : 'false');
  }
}

/** True when `a` comes before `b` in document order. */
function precedes(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('TC-33: workspace stage mode Code / Split / Route Map (TASK-route-map-ui, Phase H)', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function renderStudio(): Promise<void> {
    const project = makeProject();
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
    await screen.findByTestId('monaco-editor-container');
  }

  it('TC-33: default mode is Code; the Route Map pane is not in the DOM', async () => {
    await renderStudio();

    const group = modeGroup();
    expect(group).toHaveAttribute('role', 'group');
    expect(group).toHaveAttribute('aria-label', 'Workspace layout mode');
    expectPressed('Code');

    expect(screen.getByTestId('monaco-editor-container')).toBeInTheDocument();
    expect(screen.queryByTestId('route-map-pane')).not.toBeInTheDocument();
  });

  it('TC-33: Split shows the editor and the Route Map pane with a separator between them', async () => {
    await renderStudio();

    fireEvent.click(modeButton('Split'));

    const pane = await screen.findByTestId('route-map-pane');
    const editor = screen.getByTestId('monaco-editor-container');
    expectPressed('Split');

    const handle = screen
      .getAllByRole('separator')
      .find(sep => precedes(editor, sep) && precedes(sep, pane));
    expect(handle).toBeDefined();
  });

  it('TC-33: Route Map shows the pane without the editor', async () => {
    await renderStudio();

    fireEvent.click(modeButton('Route Map'));

    expect(await screen.findByTestId('route-map-pane')).toBeInTheDocument();
    expect(screen.queryByTestId('monaco-editor-container')).not.toBeInTheDocument();
    expectPressed('Route Map');

    fireEvent.click(modeButton('Code'));
    await waitFor(() => {
      expect(screen.queryByTestId('route-map-pane')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('monaco-editor-container')).toBeInTheDocument();
    expectPressed('Code');
  });

  it('TC-33: Split is persisted, kept after setNavWidth, and read back when uiStore is reloaded', async () => {
    await renderStudio();

    fireEvent.click(modeButton('Split'));
    await screen.findByTestId('route-map-pane');

    expect(readStoredLayout()).toHaveProperty('stageMode', 'split');

    useEditorUIStore.getState().setNavWidth(300);
    const afterNav = readStoredLayout();
    expect(afterNav).toHaveProperty('navWidth', 300);
    expect(afterNav).toHaveProperty('stageMode', 'split');

    cleanup();
    vi.resetModules();
    const fresh = await import('../src/core/stores/uiStore');
    expect(fresh.useEditorUIStore.getState().stageMode).toBe('split');
  });
});

const BG_ASSET: AssetRef = {
  id: 'bg_school',
  category: 'background',
  ext: 'png',
  storageUrl: 'blob:bg_school',
  sizeBytes: 100_000,
};

describe('TC-41b: cursor and Insert at cursor across stage modes (TASK-route-map-ui, AC-08b)', () => {
  const originalUserAgent = window.navigator.userAgent;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(() => null);
    fakeMonaco.editors.length = 0;
    // Pretend to be a real browser so MonacoEditorContainer creates the fake Monaco editor.
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'test-browser',
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window.navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true,
    });
    Reflect.deleteProperty(window, 'matchMedia');
    setupTestStore();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function renderStudioWithMonaco(assets: AssetRef[] = []) {
    const project = makeProject(assets);
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
    await waitFor(() => expect(fakeMonaco.editors).toHaveLength(1));
    const editor = fakeMonaco.editors[0];
    if (!editor) throw new Error('fake Monaco editor was not created');
    return editor;
  }

  function mainFileContent(): string {
    const file = useProjectStore.getState().project?.files.find(f => f.id === 'file-1');
    if (!file) throw new Error('main.vns is missing from the project store');
    return file.content;
  }

  it('TC-41b: leaving Route Map for Code puts the remounted Monaco cursor back on the remembered line', async () => {
    const first = await renderStudioWithMonaco();

    act(() => {
      first.emitCursor({ lineNumber: 4, column: 1 });
    });

    fireEvent.click(modeButton('Route Map'));
    await screen.findByTestId('route-map-pane');
    expect(screen.queryByTestId('monaco-editor-container')).not.toBeInTheDocument();

    fireEvent.click(modeButton('Code'));
    await waitFor(() => expect(fakeMonaco.editors).toHaveLength(2));
    const remounted = fakeMonaco.editors[1];
    if (!remounted) throw new Error('fake Monaco editor was not created again');

    await waitFor(() => {
      expect(remounted.setPosition).toHaveBeenCalledWith(
        expect.objectContaining({ lineNumber: 4 }),
      );
    });
  });

  it('TC-41b: "Insert at cursor" in Route Map switches to Split and inserts the snippet once the editor is ready', async () => {
    await renderStudioWithMonaco([BG_ASSET]);
    const before = mainFileContent();
    expect(before).not.toContain('background bg_school');

    fireEvent.click(modeButton('Route Map'));
    await screen.findByTestId('route-map-pane');

    fireEvent.click(screen.getByRole('tab', { name: /^Assets/ }));
    fireEvent.click(await screen.findByTitle('Insert at cursor'));

    await waitFor(() => expectPressed('Split'));
    await waitFor(() => {
      expect(mainFileContent()).toContain('background bg_school');
    });
  });
});

// ---------- TC-35 / TC-42: jump targets from Route Map mode (AC-10, AC-10b) ----------

const JUMP_PROJECT_ID = 'proj-route-map-jump';

/** side is at main.vns line 6; chapter2 is at chapter2.vns line 3 (two blank lines first). */
function makeJumpProject(): Project {
  const base = makeProject();
  return {
    ...base,
    id: JUMP_PROJECT_ID,
    files: [
      {
        id: 'file-1',
        name: 'main.vns',
        order: 0,
        version: 1,
        content: [
          'scene intro {', // 1
          '  "Intro line"', // 2
          '  goto side', // 3
          '}', // 4
          '', // 5
          'scene side {', // 6
          '  "Side line"', // 7
          '  goto chapter2', // 8
          '}', // 9
          '',
        ].join('\n'),
      },
      {
        id: 'file-2',
        name: 'chapter2.vns',
        order: 1,
        version: 1,
        content: '\n\nscene chapter2 {\n  "Chapter two line"\n  end\n}\n',
      },
    ],
  };
}

describe('TC-35 / TC-42: jump targets in Route Map mode switch to Split (TASK-route-map-ui, AC-10, AC-10b)', () => {
  const originalUserAgent = window.navigator.userAgent;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(() => null);
    fakeMonaco.editors.length = 0;
    // Pretend to be a real browser so MonacoEditorContainer creates the fake Monaco editor.
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'test-browser',
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window.navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true,
    });
    Reflect.deleteProperty(window, 'matchMedia');
    setupTestStore();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function renderJumpStudio(): Promise<void> {
    const project = makeJumpProject();
    render(
      <StudioWorkspacePage
        projectId={JUMP_PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
    await waitFor(() => expect(fakeMonaco.editors).toHaveLength(1));
  }

  /** Route Map mode with the compiled map drawn (the node of `scene` is in the pane). */
  async function enterRouteMode(scene: string): Promise<HTMLElement> {
    fireEvent.click(modeButton('Route Map'));
    const pane = await screen.findByTestId('route-map-pane');
    await waitFor(() => {
      expect(pane.querySelector(`[data-scene="${scene}"]`)).not.toBeNull();
    });
    expect(screen.queryByTestId('monaco-editor-container')).not.toBeInTheDocument();
    return pane;
  }

  /** The newest fake editor ends with its cursor on `line`. */
  async function expectCursorOnLine(line: number): Promise<void> {
    await waitFor(() => {
      const editor = fakeMonaco.editors[fakeMonaco.editors.length - 1];
      expect(editor?.position?.lineNumber).toBe(line);
    });
  }

  function addRuntimeDiagnosticAt(fileId: string, line: number): void {
    const diag: EngineDiagnostic = {
      id: 'diag-tc42',
      timestamp: 1,
      category: 'runtime',
      severity: 'error',
      code: 'E_TC42',
      message: 'TC-42 runtime problem',
      fileId,
      line,
      col: 1,
    };
    act(() => {
      useDiagnosticsStore.getState().addRuntimeDiagnostic(diag);
    });
  }

  it('TC-35: Jump to Code in Route Map mode switches to Split, opens the file and puts the cursor on the scene line', async () => {
    await renderJumpStudio();
    expect(useEditorUIStore.getState().activeFileId).toBe('file-1');
    const pane = await enterRouteMode('chapter2');

    const node = pane.querySelector<HTMLElement>('[data-scene="chapter2"]');
    if (!node) throw new Error('no chapter2 node');
    fireEvent.click(node);
    fireEvent.click(within(pane).getByRole('button', { name: 'Jump to Code' }));

    await waitFor(() => expectPressed('Split'));
    expect(await screen.findByTestId('monaco-editor-container')).toBeInTheDocument();
    expect(useEditorUIStore.getState().activeFileId).toBe('file-2');
    await expectCursorOnLine(3);
  });

  it('TC-42: a Problems row clicked in Route Map mode switches to Split with the cursor on the diagnostic line', async () => {
    await renderJumpStudio();
    await enterRouteMode('side');
    addRuntimeDiagnosticAt('file-1', 7);

    fireEvent.click(await screen.findByTitle('Jump to main.vns line 7'));

    await waitFor(() => expectPressed('Split'));
    expect(await screen.findByTestId('monaco-editor-container')).toBeInTheDocument();
    await expectCursorOnLine(7);
  });

  it('TC-42: an Outline item clicked in Route Map mode switches to Split with the cursor on the scene line', async () => {
    await renderJumpStudio();
    await enterRouteMode('side');

    const region = screen.getByRole('region', { name: 'Scene Outline' });
    const row = await within(region).findByTestId('outline-row-side');
    fireEvent.click(within(row).getByTitle('side'));

    await waitFor(() => expectPressed('Split'));
    expect(await screen.findByTestId('monaco-editor-container')).toBeInTheDocument();
    await expectCursorOnLine(6);
  });

  it('TC-42: a Problems row clicked in Code mode keeps Code and moves the cursor', async () => {
    await renderJumpStudio();
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
    addRuntimeDiagnosticAt('file-1', 7);

    fireEvent.click(await screen.findByTitle('Jump to main.vns line 7'));

    await expectCursorOnLine(7);
    expectPressed('Code');
    expect(screen.queryByTestId('route-map-pane')).not.toBeInTheDocument();
  });
});
