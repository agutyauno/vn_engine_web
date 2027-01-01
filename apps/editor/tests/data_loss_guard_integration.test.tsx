// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import { useProjectStore } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-data-loss-guard.md (AC-01, AC-08, AC-09; TC-13..TC-18)

const sampleFiles: ScriptFile[] = [
  {
    id: 'file-1',
    name: 'chapter1.vns',
    order: 0,
    version: 1,
    content: 'scene school:\n"Alice" "Hello from Chapter 1!"\n',
  },
];

const sampleProject: Project = {
  id: 'proj-data-loss-guard',
  title: 'Data Loss Guard Project',
  version: 1,
  ownerId: 'author-tdd',
  defaultLanguage: 'en',
  updatedAt: Date.now(),
  variables: [],
  uiScreens: [],
  customScripts: [],
  displaySettings: {
    width: 1920,
    height: 1080,
    orientation: 'landscape',
    lockAspectRatio: true,
  },
  files: sampleFiles,
  assets: [],
};

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject));
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi.fn().mockImplementation(async (id: string) => (id === proj.id ? proj : null)),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated));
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

interface StorageStub {
  persisted?: ReturnType<typeof vi.fn>;
  persist?: ReturnType<typeof vi.fn>;
  estimate?: ReturnType<typeof vi.fn>;
}

let originalStorage: PropertyDescriptor | undefined;
let storageStubbed = false;

function stubNavigatorStorage(value: StorageStub | undefined): void {
  if (!storageStubbed) {
    originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    storageStubbed = true;
  }
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

function restoreNavigatorStorage(): void {
  if (storageStubbed) {
    if (originalStorage) {
      Object.defineProperty(navigator, 'storage', originalStorage);
    } else {
      delete (navigator as unknown as Record<string, unknown>).storage;
    }
  }
  originalStorage = undefined;
  storageStubbed = false;
}

function dispatchBeforeUnload(): { defaultPrevented: boolean; returnValue: unknown } {
  const event = new Event('beforeunload', { cancelable: true });
  Object.defineProperty(event, 'returnValue', {
    value: undefined,
    writable: true,
    configurable: true,
  });
  window.dispatchEvent(event);
  return {
    defaultPrevented: event.defaultPrevented,
    returnValue: (event as unknown as { returnValue: unknown }).returnValue,
  };
}

/** Lets pending microtasks/effects settle so a late or duplicate call would be observed. */
async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });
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
  cleanup();
  restoreNavigatorStorage();
  setupTestStore();
  vi.restoreAllMocks();
});

describe('Data loss guard: Studio integration', () => {
  it('TC-13: requests persistent storage exactly once after the project loads', async () => {
    const storage: StorageStub = {
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
    };
    stubNavigatorStorage(storage);
    const repo = createMockRepository(sampleProject);

    render(<StudioWorkspacePage projectId={sampleProject.id} repository={repo} />);

    // Sanity: the Studio actually rendered the loaded project (not a crash/error state).
    await waitFor(() => {
      expect(screen.getByTestId('header-project-title')).toHaveTextContent(
        'Data Loss Guard Project',
      );
    });

    await waitFor(() => {
      expect(storage.persist).toHaveBeenCalledTimes(1);
    });
    await flushAsync();
    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(storage.persisted).toHaveBeenCalled();
  });

  it('TC-14: does not request persistent storage when the project does not exist', async () => {
    const storage: StorageStub = {
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
    };
    stubNavigatorStorage(storage);
    const repo = createMockRepository(sampleProject);

    render(<StudioWorkspacePage projectId="proj-missing" repository={repo} />);

    await waitFor(() => {
      expect(screen.getByTestId('studio-error-state')).toBeInTheDocument();
    });
    await flushAsync();
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('TC-15: cancels beforeunload on window while the Studio has unsaved changes', async () => {
    stubNavigatorStorage({
      persisted: vi.fn().mockResolvedValue(true),
      persist: vi.fn().mockResolvedValue(true),
    });
    const repo = createMockRepository(sampleProject);

    render(<StudioWorkspacePage projectId={sampleProject.id} repository={repo} />);

    await waitFor(() => {
      expect(screen.getByTestId('header-project-title')).toBeInTheDocument();
    });

    // Clean store: closing the tab is allowed.
    act(() => {
      useProjectStore.setState({ isDirty: false, isSaving: false });
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    act(() => {
      useProjectStore.setState({ isDirty: true });
    });
    const result = dispatchBeforeUnload();
    expect(result.defaultPrevented).toBe(true);
    expect(result.returnValue).toBe('');
  });
});

describe('Data loss guard: Hub persistence status', () => {
  // TC-28 (AC-18): the quota badge became a storage meter (role="progressbar") + pill in the
  // summary strip, and the persistence status is a separate line below the strip (no longer
  // inside the badge).
  it('TC-16: shows "Persistent storage: on" below the storage summary when persisted', async () => {
    const storage: StorageStub = {
      persisted: vi.fn().mockResolvedValue(true),
      persist: vi.fn().mockResolvedValue(true),
      estimate: vi.fn().mockResolvedValue({ usage: 1024, quota: 1000000 }),
    };
    stubNavigatorStorage(storage);
    const repo = createMockRepository(sampleProject);

    render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

    // Sanity: the Hub and its storage meter rendered.
    const meter = await screen.findByRole('progressbar');

    const status = await screen.findByTestId('hub-persistence-status');
    expect(meter).not.toContainElement(status);
    expect(status).toHaveAttribute('data-persistence', 'persisted');
    expect(status).toHaveTextContent('Persistent storage: on');
    expect(status.getAttribute('title')).toBeTruthy();
    // The Hub must only read the status, never prompt for permission.
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('TC-17: shows "Persistent storage: off" with a backup hint when not persisted', async () => {
    const storage: StorageStub = {
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
      estimate: vi.fn().mockResolvedValue({ usage: 1024, quota: 1000000 }),
    };
    stubNavigatorStorage(storage);
    const repo = createMockRepository(sampleProject);

    render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

    const meter = await screen.findByRole('progressbar');

    const status = await screen.findByTestId('hub-persistence-status');
    expect(meter).not.toContainElement(status);
    expect(status).toHaveAttribute('data-persistence', 'denied');
    expect(status).toHaveTextContent('Persistent storage: off');
    const title = status.getAttribute('title') ?? '';
    expect(title).not.toBe('');
    expect(title).toMatch(/ZIP|backup/i);
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('TC-18: omits the persistence status when navigator.storage.persisted is unavailable', async () => {
    stubNavigatorStorage({
      estimate: vi.fn().mockResolvedValue({ usage: 1024, quota: 1000000 }),
    });
    const repo = createMockRepository(sampleProject);

    render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

    // The storage meter itself still renders.
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    await flushAsync();
    expect(screen.queryByTestId('hub-persistence-status')).not.toBeInTheDocument();
  });
});
