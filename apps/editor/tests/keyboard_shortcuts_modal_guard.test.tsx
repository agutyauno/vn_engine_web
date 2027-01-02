// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type {
  DraftSnapshot,
  DraftSnapshotRepository,
  ProjectRepository,
} from '../src/core/contracts/repository';
import {
  useKeyboardShortcuts,
  type KeyboardShortcutOptions,
} from '../src/hooks/useKeyboardShortcuts';
import { DockDrawer } from '../src/components/studio/DockDrawer';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-modal-focus-and-shortcuts.md (AC-06, AC-08; TC-07, TC-08, TC-13)

const PROJECT_ID = 'proj-modal-shortcuts-guard';
const PROJECT_TITLE = 'Modal Shortcuts Guard Project';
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
    title: PROJECT_TITLE,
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
    capturedAt: Date.UTC(2026, 10, 30, 10, 0, 0),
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

function createMockDraftRepository(
  getSnapshotImpl: (projectId: string) => Promise<DraftSnapshot | null>,
): DraftSnapshotRepository {
  return {
    getSnapshot: vi.fn<(projectId: string) => Promise<DraftSnapshot | null>>(getSnapshotImpl),
    saveSnapshot: vi.fn<(snapshot: DraftSnapshot) => Promise<void>>(async () => undefined),
    deleteSnapshot: vi.fn<(projectId: string) => Promise<void>>(async () => undefined),
  };
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

async function waitForStudioLoaded(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('header-project-title')).toHaveTextContent(PROJECT_TITLE);
  });
}

function ShortcutHarness(props: KeyboardShortcutOptions): null {
  useKeyboardShortcuts(props);
  return null;
}

function dispatchWindowKeyDown(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    ...init,
    cancelable: true,
    bubbles: true,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

let activeModalDivs: HTMLDivElement[] = [];

function appendModalDialog(): HTMLDivElement {
  const div = document.createElement('div');
  div.setAttribute('role', 'dialog');
  div.setAttribute('aria-modal', 'true');
  document.body.appendChild(div);
  activeModalDivs.push(div);
  return div;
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
  for (const div of activeModalDivs) {
    div.remove();
  }
  activeModalDivs = [];
  cleanup();
  setupTestStore();
  vi.restoreAllMocks();
});

describe('Keyboard shortcuts modal guard (AC-06)', () => {
  it('TC-07: blocks Studio shortcuts and calls preventDefault when an aria-modal="true" dialog is open, allows editing keys, and restores Ctrl+S after removal', () => {
    const spies = {
      onSave: vi.fn<() => void>(),
      onTogglePlay: vi.fn<() => void>(),
      onRunFromCursor: vi.fn<() => void>(),
      onToggleDrawer: vi.fn<() => void>(),
      onToggleSidebar: vi.fn<() => void>(),
      onOpenSettings: vi.fn<() => void>(),
      onCloseTab: vi.fn<() => void>(),
      onOpenShortcuts: vi.fn<() => void>(),
    };

    render(<ShortcutHarness {...spies} />);
    const modalDiv = appendModalDialog();

    const guardedShortcuts: ReadonlyArray<{ label: string; init: KeyboardEventInit }> = [
      { label: 'Ctrl+S', init: { key: 's', ctrlKey: true } },
      { label: 'Ctrl+Enter', init: { key: 'Enter', ctrlKey: true } },
      { label: 'F5', init: { key: 'F5' } },
      { label: 'Alt+F5', init: { key: 'F5', altKey: true } },
      { label: 'Ctrl+`', init: { key: '`', ctrlKey: true } },
      { label: 'Ctrl+B', init: { key: 'b', ctrlKey: true } },
      { label: 'Ctrl+,', init: { key: ',', ctrlKey: true } },
      { label: 'Ctrl+F4', init: { key: 'F4', ctrlKey: true } },
      { label: 'Alt+W', init: { key: 'w', altKey: true } },
      { label: 'Ctrl+/', init: { key: '/', ctrlKey: true } },
    ];

    for (const { label, init } of guardedShortcuts) {
      const event = dispatchWindowKeyDown(init);
      expect(event.defaultPrevented, `${label} should call preventDefault()`).toBe(true);
      for (const [name, spy] of Object.entries(spies)) {
        expect(spy, `${label} should not invoke ${name}`).not.toHaveBeenCalled();
      }
    }

    const unguardedKeys: ReadonlyArray<{ label: string; init: KeyboardEventInit }> = [
      { label: 'Ctrl+C', init: { key: 'c', ctrlKey: true } },
      { label: 'Ctrl+V', init: { key: 'v', ctrlKey: true } },
      { label: 'Ctrl+A', init: { key: 'a', ctrlKey: true } },
      { label: 'Ctrl+Z', init: { key: 'z', ctrlKey: true } },
      { label: '?', init: { key: '?' } },
    ];

    for (const { label, init } of unguardedKeys) {
      const event = dispatchWindowKeyDown(init);
      expect(event.defaultPrevented, `${label} should not call preventDefault()`).toBe(false);
      for (const [name, spy] of Object.entries(spies)) {
        expect(spy, `${label} should not invoke ${name}`).not.toHaveBeenCalled();
      }
    }

    modalDiv.remove();

    const afterRemovalEvent = dispatchWindowKeyDown({ key: 's', ctrlKey: true });
    expect(afterRemovalEvent.defaultPrevented).toBe(true);
    expect(spies.onSave).toHaveBeenCalledTimes(1);
  });

  it('TC-08: DockDrawer does not call onToggleDrawer on Ctrl+` while an aria-modal="true" dialog is open, and toggles once removed', () => {
    const onToggleDrawer = vi.fn<() => void>();
    const modalDiv = appendModalDialog();

    render(
      <DockDrawer isOpen={false} errorCount={0} onToggleDrawer={onToggleDrawer}>
        <div>Drawer content</div>
      </DockDrawer>,
    );

    const blockedEvent = dispatchWindowKeyDown({ key: '`', ctrlKey: true });
    expect(blockedEvent.defaultPrevented).toBe(true);
    expect(onToggleDrawer).not.toHaveBeenCalled();

    modalDiv.remove();

    const allowedEvent = dispatchWindowKeyDown({ key: '`', ctrlKey: true });
    expect(allowedEvent.defaultPrevented).toBe(true);
    expect(onToggleDrawer).toHaveBeenCalledTimes(1);
  });

  it('TC-13: StudioWorkspacePage with DraftRecoveryModal open calls preventDefault on Ctrl+S and F5 without saving the project', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const draftRepo = createMockDraftRepository(async () => makeDraft());
    const onQuickPlay = vi.fn<() => void>();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={repo}
        draftSnapshotRepository={draftRepo}
        onQuickPlay={onQuickPlay}
      />,
    );

    await waitForStudioLoaded();
    expect(await screen.findByTestId('modal-draft-recovery')).toBeInTheDocument();

    const ctrlSEvent = dispatchWindowKeyDown({ key: 's', ctrlKey: true });
    expect(ctrlSEvent.defaultPrevented).toBe(true);

    const f5Event = dispatchWindowKeyDown({ key: 'F5' });
    expect(f5Event.defaultPrevented).toBe(true);

    await flushAsync();
    expect(repo.updateProject).not.toHaveBeenCalled();
    expect(onQuickPlay).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});

// Spec: docs/tasks/TASK-beginner-usability.md, Phase 3 (AC-14)
describe('Shortcuts while the script editor has focus (TASK-beginner-usability)', () => {
  type MonacoListener = (e: KeyboardEvent) => void;

  let containers: HTMLElement[] = [];

  afterEach(() => {
    for (const el of containers) el.remove();
    containers = [];
  });

  /**
   * Stand-in for Monaco: a focused textarea inside `.monaco-editor`, whose own keydown listener
   * sits below window. Real Monaco calls preventDefault on the keys it handles; pass
   * `handlesKey: false` for a key it leaves alone.
   */
  function mountFakeMonaco({ handlesKey }: { handlesKey: boolean }) {
    const editor = document.createElement('div');
    editor.className = 'monaco-editor';
    const textarea = document.createElement('textarea');
    editor.appendChild(textarea);
    document.body.appendChild(editor);
    containers.push(editor);
    const monacoListener = vi.fn<MonacoListener>(e => {
      if (handlesKey) e.preventDefault();
    });
    editor.addEventListener('keydown', monacoListener);
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    return { textarea, monacoListener };
  }

  function makeSpies() {
    return {
      onSave: vi.fn<() => void>(),
      onTogglePlay: vi.fn<() => void>(),
      onRunFromCursor: vi.fn<() => void>(),
      onToggleDrawer: vi.fn<() => void>(),
      onToggleSidebar: vi.fn<() => void>(),
      onOpenSettings: vi.fn<() => void>(),
      onCloseTab: vi.fn<() => void>(),
      onOpenShortcuts: vi.fn<() => void>(),
    };
  }
  type Spies = ReturnType<typeof makeSpies>;
  type ActionName = keyof Spies;

  /** Only `name` ran, once; null means that no action ran. */
  function expectOnlyAction(spies: Spies, name: ActionName | null, label: string): void {
    for (const [action, spy] of Object.entries(spies)) {
      expect(spy, `${label}: ${action}`).toHaveBeenCalledTimes(action === name ? 1 : 0);
    }
  }

  function press(target: EventTarget, init: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
    const preventDefault = vi.spyOn(event, 'preventDefault');
    act(() => {
      target.dispatchEvent(event);
    });
    return { event, preventDefault };
  }

  const TAKEN_KEYS: ReadonlyArray<[string, KeyboardEventInit, ActionName]> = [
    ['Ctrl+Enter', { key: 'Enter', ctrlKey: true }, 'onTogglePlay'],
    ['Meta+Enter', { key: 'Enter', metaKey: true }, 'onTogglePlay'],
    ['Alt+w', { key: 'w', altKey: true }, 'onCloseTab'],
    ['Alt+W', { key: 'W', altKey: true }, 'onCloseTab'],
  ];

  it.each(TAKEN_KEYS)(
    'TC-19: %s in the script editor runs its action once and never reaches the editor',
    (label, init, action) => {
      const spies = makeSpies();
      render(<ShortcutHarness {...spies} />);
      const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });

      const { event } = press(textarea, init);

      expectOnlyAction(spies, action, label);
      expect(monacoListener).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    },
  );

  it.each(TAKEN_KEYS)(
    'TC-19: %s runs the latest action once after the component rendered again',
    (label, init, action) => {
      const stale = makeSpies();
      const latest = makeSpies();
      const { rerender } = render(<ShortcutHarness {...stale} />);
      rerender(<ShortcutHarness {...latest} />);
      const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });

      press(textarea, init);

      expectOnlyAction(stale, null, label);
      expectOnlyAction(latest, action, label);
      expect(monacoListener).not.toHaveBeenCalled();
    },
  );

  it.each<[string, KeyboardEventInit]>([
    ['Ctrl+/', { key: '/', ctrlKey: true }],
    ['Meta+/', { key: '/', metaKey: true }],
  ])('TC-19: %s in the script editor is left to the editor', (label, init) => {
    const spies = makeSpies();
    render(<ShortcutHarness {...spies} />);
    // The editor does not prevent the default here, so only the hook itself can skip the key.
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });

    const { event, preventDefault } = press(textarea, init);

    expect(monacoListener).toHaveBeenCalledTimes(1);
    expectOnlyAction(spies, null, label);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('TC-19: Ctrl+/ handled by the editor does not open the shortcuts list', () => {
    const spies = makeSpies();
    render(<ShortcutHarness {...spies} />);
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: true });

    press(textarea, { key: '/', ctrlKey: true });

    expect(monacoListener).toHaveBeenCalledTimes(1);
    expectOnlyAction(spies, null, 'Ctrl+/');
  });

  it.each<[string, KeyboardEventInit]>([
    ['Ctrl+Shift+Enter', { key: 'Enter', ctrlKey: true, shiftKey: true }],
    ['Ctrl+Alt+Enter', { key: 'Enter', ctrlKey: true, altKey: true }],
    ['Ctrl+Alt+W', { key: 'w', ctrlKey: true, altKey: true }],
    ['Alt+Shift+W', { key: 'W', altKey: true, shiftKey: true }],
    ['Enter', { key: 'Enter' }],
    ['w', { key: 'w' }],
  ])('TC-19: %s still goes to the script editor', (label, init) => {
    const spies = makeSpies();
    render(<ShortcutHarness {...spies} />);
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: true });

    press(textarea, init);

    expect(monacoListener).toHaveBeenCalledTimes(1);
    expectOnlyAction(spies, null, label);
  });

  it.each<[string, KeyboardEventInit, ActionName]>([
    ['F5', { key: 'F5' }, 'onTogglePlay'],
    ['Ctrl+S', { key: 's', ctrlKey: true }, 'onSave'],
  ])('TC-19: %s still passes through the editor and then runs once', (label, init, action) => {
    const spies = makeSpies();
    render(<ShortcutHarness {...spies} />);
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });

    const { event } = press(textarea, init);

    expect(monacoListener).toHaveBeenCalledTimes(1);
    expectOnlyAction(spies, action, label);
    expect(event.defaultPrevented).toBe(true);
  });

  it.each(TAKEN_KEYS)(
    'TC-20: %s does nothing, not even in the editor, while a dialog is open',
    (label, init) => {
      const spies = makeSpies();
      render(<ShortcutHarness {...spies} />);
      const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });
      appendModalDialog();

      const { event } = press(textarea, init);

      expectOnlyAction(spies, null, label);
      expect(monacoListener).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
    },
  );

  const OUTSIDE_KEYS: ReadonlyArray<[string, KeyboardEventInit, ActionName]> = [
    ...TAKEN_KEYS,
    ['Ctrl+/', { key: '/', ctrlKey: true }, 'onOpenShortcuts'],
    ['Meta+/', { key: '/', metaKey: true }, 'onOpenShortcuts'],
    ['Ctrl+F4', { key: 'F4', ctrlKey: true }, 'onCloseTab'],
  ];

  it.each(OUTSIDE_KEYS)(
    'TC-20: %s in an ordinary input reaches the input and runs its action once',
    (label, init, action) => {
      const spies = makeSpies();
      render(<ShortcutHarness {...spies} />);
      const { monacoListener } = mountFakeMonaco({ handlesKey: false });
      const input = document.createElement('input');
      document.body.appendChild(input);
      containers.push(input);
      const inputListener = vi.fn<MonacoListener>();
      input.addEventListener('keydown', inputListener);
      input.focus();
      expect(document.activeElement).toBe(input);

      const { event } = press(input, init);

      expect(inputListener).toHaveBeenCalledTimes(1);
      expect(monacoListener).not.toHaveBeenCalled();
      expectOnlyAction(spies, action, label);
      expect(event.defaultPrevented).toBe(true);
    },
  );

  it.each(OUTSIDE_KEYS)(
    'TC-20: %s with nothing focused runs its action once',
    (label, init, action) => {
      const spies = makeSpies();
      render(<ShortcutHarness {...spies} />);
      const { textarea } = mountFakeMonaco({ handlesKey: false });
      textarea.blur();
      expect(document.activeElement).toBe(document.body);

      const { event } = press(document.body, init);

      expectOnlyAction(spies, action, label);
      expect(event.defaultPrevented).toBe(true);
    },
  );

  const ALL_KEYS = [...OUTSIDE_KEYS, ['Ctrl+S', { key: 's', ctrlKey: true }, 'onSave']] as const;

  it('TC-20: after unmount every key goes to the editor and no action runs', () => {
    const spies = makeSpies();
    const { unmount } = render(<ShortcutHarness {...spies} />);
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });
    unmount();

    for (const [label, init] of ALL_KEYS) {
      monacoListener.mockClear();
      const { event } = press(textarea, init);
      expect(monacoListener, label).toHaveBeenCalledTimes(1);
      expectOnlyAction(spies, null, label);
      expect(event.defaultPrevented, label).toBe(false);
    }
  });

  it('TC-20: with enabled false every key goes to the editor and no action runs', () => {
    const spies = makeSpies();
    const { rerender } = render(<ShortcutHarness {...spies} />);
    rerender(<ShortcutHarness {...spies} enabled={false} />);
    const { textarea, monacoListener } = mountFakeMonaco({ handlesKey: false });

    for (const [label, init] of ALL_KEYS) {
      monacoListener.mockClear();
      const { event } = press(textarea, init);
      expect(monacoListener, label).toHaveBeenCalledTimes(1);
      expectOnlyAction(spies, null, label);
      expect(event.defaultPrevented, label).toBe(false);
    }
  });

  it('TC-20: every window keydown listener, capture ones included, is removed on unmount', () => {
    interface Registration {
      listener: unknown;
      capture: boolean;
    }
    const isCapture = (options: boolean | EventListenerOptions | undefined): boolean =>
      typeof options === 'boolean' ? options : (options?.capture ?? false);
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const keydownCalls = (spy: typeof addSpy | typeof removeSpy): Registration[] =>
      spy.mock.calls
        .filter(([type]) => type === 'keydown')
        .map(([, listener, options]) => ({ listener, capture: isCapture(options) }));

    const { rerender, unmount } = render(<ShortcutHarness {...makeSpies()} />);
    rerender(<ShortcutHarness {...makeSpies()} />);
    expect(keydownCalls(addSpy).some(r => r.capture)).toBe(true);
    expect(keydownCalls(addSpy).some(r => !r.capture)).toBe(true);
    unmount();

    const added = keydownCalls(addSpy);
    const removed = keydownCalls(removeSpy);
    expect(removed).toHaveLength(added.length);
    for (const { listener, capture } of added) {
      expect(removed.some(r => r.listener === listener && r.capture === capture)).toBe(true);
    }
  });
});
