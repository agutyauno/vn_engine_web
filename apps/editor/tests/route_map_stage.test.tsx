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
// ============================================================================
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-route-map-stage';
const STORAGE_KEY = 'vn_editor_layout_dims';

function makeProject(): Project {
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
    assets: [],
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
    deleteAssetBlob: vi.fn().mockResolvedValue(undefined),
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
