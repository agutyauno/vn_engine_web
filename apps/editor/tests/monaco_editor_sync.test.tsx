// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';

// Spec: docs/tasks/TASK-draft-snapshot-fixes.md (Phase 2: AC-07..AC-09; TC-08..TC-11)
//
// Monaco does not run in jsdom, so `monaco-editor` is replaced by a fake editor whose `setValue`
// fires the content listeners synchronously (as real Monaco does). Each test re-imports the store
// and the component after `vi.resetModules()` and re-registers the async `monaco-editor` factory,
// so the factory (and its gate for TC-11) runs again for every test instead of being cached.

interface FakeDisposable {
  dispose: () => void;
}

interface FakeEditor {
  createdWith: string;
  value: string;
  setValueCalls: string[];
  getValue: () => string;
  setValue: (value: string) => void;
  onDidChangeModelContent: (listener: (e: unknown) => void) => FakeDisposable;
  onDidChangeCursorPosition: (listener: (e: unknown) => void) => FakeDisposable;
  getModel: () => null;
  getPosition: () => null;
  revealLineInCenter: () => void;
  setPosition: () => void;
  focus: () => void;
  dispose: () => void;
  /** Simulates the user typing: the value changes and listeners fire outside `setValue`. */
  simulateUserEdit: (value: string) => void;
}

const fake = vi.hoisted(() => {
  const state = {
    editors: [] as FakeEditor[],
    gate: Promise.resolve() as Promise<void>,
    factoryRuns: 0,
    /** Tăng ở mỗi test; editor do lượt nạp của test trước tạo muộn sẽ bị bỏ qua. */
    generation: 0,
  };

  function createFakeEditor(initialValue: string): FakeEditor {
    const contentListeners: Array<(e: unknown) => void> = [];
    const editor: FakeEditor = {
      createdWith: initialValue,
      value: initialValue,
      setValueCalls: [],
      getValue: () => editor.value,
      setValue: (value: string) => {
        editor.setValueCalls.push(value);
        editor.value = value;
        // Real Monaco emits onDidChangeModelContent synchronously inside setValue.
        contentListeners.forEach(listener => listener({ changes: [], isFlush: true }));
      },
      onDidChangeModelContent: listener => {
        contentListeners.push(listener);
        return { dispose: () => {} };
      },
      onDidChangeCursorPosition: () => ({ dispose: () => {} }),
      getModel: () => null,
      getPosition: () => null,
      revealLineInCenter: () => {},
      setPosition: () => {},
      focus: () => {},
      dispose: () => {},
      simulateUserEdit: (value: string) => {
        editor.value = value;
        contentListeners.forEach(listener => listener({ changes: [], isFlush: false }));
      },
    };
    return editor;
  }

  /** Async module factory for `monaco-editor`: waits on `state.gate` (closed only in TC-11). */
  async function monacoFactory() {
    state.factoryRuns += 1;
    const generation = state.generation;
    await state.gate;
    return {
      editor: {
        create: (_container: HTMLElement, options: { value?: string }) => {
          const editor = createFakeEditor(options.value ?? '');
          if (generation === state.generation) {
            state.editors.push(editor);
          }
          return editor;
        },
        registerCommand: () => ({ dispose: () => {} }),
        setModelMarkers: () => {},
      },
    };
  }

  return { state, monacoFactory };
});

vi.mock('monaco-editor', () => fake.monacoFactory());

vi.mock('../src/vnsLanguage', () => ({ registerVnsLanguage: () => {} }));
vi.mock('../src/vnsLanguageFeatures', () => ({
  registerVnsLanguageFeatures: () => ({ dispose: () => {} }),
}));
vi.mock('../src/core/services/vnsContextProvider', () => ({
  createVnsProjectContext: () => ({}),
}));
vi.mock('../src/monacoEnvironment', () => ({ setupMonacoEnvironment: () => {} }));

const PROJECT_ID = 'proj-monaco-sync';

const FILE_A: ScriptFile = {
  id: 'file-a',
  name: 'main.vns',
  order: 0,
  version: 1,
  content: 'a',
};

const FILE_B: ScriptFile = {
  id: 'file-b',
  name: 'second.vns',
  order: 1,
  version: 1,
  content: 'b',
};

function makeProject(editorSettings: Project['editorSettings']): Project {
  return {
    id: PROJECT_ID,
    title: 'Monaco Sync Project',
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
    editorSettings,
    files: [{ ...FILE_A }, { ...FILE_B }],
    assets: [],
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  const proj: Project = JSON.parse(JSON.stringify(initialProject));
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi.fn().mockResolvedValue(proj),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockResolvedValue(undefined),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn().mockResolvedValue(proj),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Re-imports the store and the component with a fresh module registry, initialises the project in
 * the store and wraps `updateFileContent` with a call-through spy. The component calls
 * `useProjectStore.getState().updateFileContent(...)`, so the spy sees every call it makes.
 */
async function loadModules(project: Project, repo: ProjectRepository) {
  vi.resetModules();
  // resetModules keeps an already evaluated mock, so register the factory again: the next
  // `import('monaco-editor')` inside initMonaco then runs it (and waits on the gate) once more.
  vi.doMock('monaco-editor', () => fake.monacoFactory());
  const { useProjectStore } = await import('../src/core/stores/projectStore');
  const { setupTestStore } = await import('./testStoreHelpers');
  const { MonacoEditorContainer } = await import('../src/components/studio/MonacoEditorContainer');

  setupTestStore();
  useProjectStore.getState().initProject(project, repo);

  const realUpdateFileContent = useProjectStore.getState().updateFileContent;
  const updateFileContent = vi.fn((fileId: string, content: string) => {
    realUpdateFileContent(fileId, content);
  });
  useProjectStore.setState({ updateFileContent });

  return { useProjectStore, MonacoEditorContainer, updateFileContent };
}

function storeFileContent(
  store: { getState: () => { project: Project | null } },
  fileId: string,
): string | undefined {
  return store.getState().project?.files.find(f => f.id === fileId)?.content;
}

/** Waits until the fake Monaco editor exists, so `editorRef` is set before any rerender. */
async function waitForEditorMounted(expectedCount = 1): Promise<FakeEditor> {
  await waitFor(() => {
    expect(fake.state.editors).toHaveLength(expectedCount);
  });
  await waitFor(() => {
    expect(screen.queryByTestId('monaco-fallback-textarea')).not.toBeInTheDocument();
  });
  const editor = fake.state.editors[expectedCount - 1];
  if (!editor) throw new Error('fake Monaco editor was not created');
  return editor;
}

const originalUserAgent = window.navigator.userAgent;

// Biên dịch trước cây module một lần: import lại sau `vi.resetModules()` trong từng test dùng bản
// đã biên dịch, nên test đầu tiên không còn gánh chi phí này trong giới hạn 5000 ms.
beforeAll(async () => {
  await import('../src/core/stores/projectStore');
  await import('./testStoreHelpers');
  await import('../src/components/studio/MonacoEditorContainer');
}, 60000);

beforeEach(() => {
  fake.state.generation += 1;
  fake.state.editors = [];
  fake.state.gate = Promise.resolve();
  fake.state.factoryRuns = 0;
  // Make `isJsdom` in MonacoEditorContainer false so the (fake) Monaco path runs.
  Object.defineProperty(window.navigator, 'userAgent', {
    value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TestBrowser/1.0',
    configurable: true,
  });
  if (!window.matchMedia) {
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(window.navigator, 'userAgent', {
    value: originalUserAgent,
    configurable: true,
  });
  vi.restoreAllMocks();
});

describe('MonacoEditorContainer sync: Phase 2 (L3, L6)', () => {
  it('TC-08: an external content change applied with setValue does not call updateFileContent or onChange', async () => {
    const project = makeProject({ autoSave: false, autoSaveDebounceMs: 1000 });
    const repo = createMockRepository(project);
    const { MonacoEditorContainer, updateFileContent } = await loadModules(project, repo);
    const onChange = vi.fn();

    const view = render(
      <MonacoEditorContainer file={{ ...FILE_A }} project={project} onChange={onChange} />,
    );
    const editor = await waitForEditorMounted();
    expect(fake.state.factoryRuns).toBe(1);
    expect(editor.getValue()).toBe('a');

    act(() => {
      view.rerender(
        <MonacoEditorContainer
          file={{ ...FILE_A, content: 'b', version: 2 }}
          project={project}
          onChange={onChange}
        />,
      );
    });

    // Precondition: the sync effect really pushed the new content into the editor.
    expect(editor.setValueCalls).toEqual(['b']);
    expect(editor.getValue()).toBe('b');

    expect(updateFileContent).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('TC-09: with auto-save on, an external content change does not schedule a save', async () => {
    const project = makeProject({ autoSave: true, autoSaveDebounceMs: 1000 });
    const repo = createMockRepository(project);
    const { MonacoEditorContainer } = await loadModules(project, repo);

    const view = render(<MonacoEditorContainer file={{ ...FILE_A }} project={project} />);
    const editor = await waitForEditorMounted();

    // Fake timers only after the editor is mounted (waitFor needs real timers).
    vi.useFakeTimers();

    act(() => {
      view.rerender(
        <MonacoEditorContainer
          file={{ ...FILE_A, content: 'restored draft', version: 2 }}
          project={project}
        />,
      );
    });
    expect(editor.setValueCalls).toEqual(['restored draft']);

    act(() => {
      vi.runAllTimers();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(repo.updateProject).not.toHaveBeenCalled();
  });

  it('TC-10: after switching to file B, a user edit updates file B and calls the latest onChange only', async () => {
    const project = makeProject({ autoSave: false, autoSaveDebounceMs: 1000 });
    const repo = createMockRepository(project);
    const { MonacoEditorContainer, useProjectStore, updateFileContent } = await loadModules(
      project,
      repo,
    );
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();

    const view = render(
      <MonacoEditorContainer file={{ ...FILE_A }} project={project} onChange={onChangeA} />,
    );
    const editor = await waitForEditorMounted();

    act(() => {
      view.rerender(
        <MonacoEditorContainer file={{ ...FILE_B }} project={project} onChange={onChangeB} />,
      );
    });
    expect(editor.getValue()).toBe('b');

    // Only the user edit below is under test here (the setValue path is covered by TC-08).
    // Re-initialise the store so file A is back to 'a' whatever the setValue path did to it.
    updateFileContent.mockClear();
    onChangeA.mockClear();
    onChangeB.mockClear();
    useProjectStore.getState().initProject(makeProject(project.editorSettings), repo);

    act(() => {
      editor.simulateUserEdit('b typed');
    });

    expect(updateFileContent).toHaveBeenCalledWith('file-b', 'b typed');
    expect(updateFileContent).not.toHaveBeenCalledWith('file-a', expect.anything());
    expect(onChangeB).toHaveBeenCalledWith('b typed');
    expect(onChangeA).not.toHaveBeenCalled();
    expect(storeFileContent(useProjectStore, 'file-b')).toBe('b typed');
    expect(storeFileContent(useProjectStore, 'file-a')).toBe('a');
  });

  it('TC-11: when the file changes while Monaco is still loading, the editor shows the latest file and edits go to it', async () => {
    const gate = deferred();
    fake.state.gate = gate.promise;
    const project = makeProject({ autoSave: false, autoSaveDebounceMs: 1000 });
    const repo = createMockRepository(project);
    const { MonacoEditorContainer, useProjectStore, updateFileContent } = await loadModules(
      project,
      repo,
    );

    const view = render(<MonacoEditorContainer file={{ ...FILE_A }} project={project} />);
    await waitFor(() => {
      expect(fake.state.factoryRuns).toBe(1);
    });
    // initMonaco is still awaiting the gated import: no editor yet.
    expect(fake.state.editors).toHaveLength(0);
    expect(screen.getByTestId('monaco-fallback-textarea')).toBeInTheDocument();

    act(() => {
      view.rerender(<MonacoEditorContainer file={{ ...FILE_B }} project={project} />);
    });

    await act(async () => {
      gate.resolve();
      await gate.promise;
    });
    const editor = await waitForEditorMounted();

    // Shown content must match the current prop (created with it, or set right after mount).
    expect(editor.getValue()).toBe('b');

    updateFileContent.mockClear();
    act(() => {
      editor.simulateUserEdit('b typed');
    });

    expect(updateFileContent).toHaveBeenCalledWith('file-b', 'b typed');
    expect(storeFileContent(useProjectStore, 'file-a')).toBe('a');
  });
});
