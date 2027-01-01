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
