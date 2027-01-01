// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioSidetab } from '../src/components/studio/StudioSidetab';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-editor-ui-redesign.md, Pha 3 - AC-06 (TC-05), 4.5 (localStorage).

const STORAGE_KEY = 'vn_editor_layout_dims';
const EDITOR_ROOT = resolve(__dirname, '..');

function readLayout(): Record<string, unknown> {
  const raw = localStorage.getItem(STORAGE_KEY);
  expect(raw, 'layout should be persisted').not.toBeNull();
  return JSON.parse(raw as string) as Record<string, unknown>;
}

/** Fresh copy of the uiStore module, so its initial state is read from localStorage again. */
async function loadFreshStore(): Promise<typeof useEditorUIStore> {
  vi.resetModules();
  const mod = await import('../src/core/stores/uiStore');
  return mod.useEditorUIStore;
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TC-05: StudioSidetab component (AC-06)', () => {
  function renderSidetab(activeTab: 'scripts' | 'assets' | null) {
    const onSelectTab = vi.fn();
    const onToggleCollapsed = vi.fn();
    const view = render(
      <StudioSidetab
        activeTab={activeTab}
        scriptCount={3}
        assetCount={5}
        onSelectTab={onSelectTab}
        onToggleCollapsed={onToggleCollapsed}
      >
        <div data-testid="sidetab-child">content</div>
      </StudioSidetab>,
    );
    return { ...view, onSelectTab, onToggleCollapsed };
  }

  it('TC-05: expanded sidetab has a tablist with two counted tabs and the right one selected', () => {
    renderSidetab('scripts');

    const tablist = screen.getByRole('tablist');
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs).toHaveLength(2);

    const scripts = screen.getByRole('tab', { name: 'Scripts (3)' });
    const assets = screen.getByRole('tab', { name: 'Assets (5)' });
    expect(scripts).toHaveAttribute('aria-selected', 'true');
    expect(assets).toHaveAttribute('aria-selected', 'false');

    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
    expect(screen.getByTestId('sidetab-child')).toBeInTheDocument();
    expect(screen.queryByTestId('studio-sidetab-rail')).toBeNull();
  });

  it('TC-06: tab labels can be truncated at narrow widths, so each tab carries its full label as title', () => {
    renderSidetab('scripts');
    expect(screen.getByRole('tab', { name: 'Scripts (3)' })).toHaveAttribute(
      'title',
      'Scripts (3)',
    );
    expect(screen.getByRole('tab', { name: 'Assets (5)' })).toHaveAttribute('title', 'Assets (5)');
  });

  it('TC-05: aria-selected follows activeTab="assets"', () => {
    renderSidetab('assets');
    expect(screen.getByRole('tab', { name: 'Assets (5)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Scripts (3)' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('TC-05: clicking a tab only switches content and never collapses', () => {
    const { onSelectTab, onToggleCollapsed } = renderSidetab('scripts');

    fireEvent.click(screen.getByRole('tab', { name: 'Assets (5)' }));
    expect(onSelectTab).toHaveBeenCalledWith('assets');

    // Clicking the already active tab must not collapse (old activity-bar behaviour is gone).
    fireEvent.click(screen.getByRole('tab', { name: 'Scripts (3)' }));
    expect(onSelectTab).not.toHaveBeenCalledWith(null);
    expect(onToggleCollapsed).not.toHaveBeenCalled();
  });

  it('TC-05: Collapse sidebar calls onToggleCollapsed', () => {
    const { onSelectTab, onToggleCollapsed } = renderSidetab('assets');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  it('TC-05: collapsed sidetab renders only the rail with three buttons', () => {
    const { onSelectTab, onToggleCollapsed } = renderSidetab(null);

    const rail = screen.getByTestId('studio-sidetab-rail');
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByTestId('sidetab-child')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Collapse sidebar' })).toBeNull();

    fireEvent.click(within(rail).getByRole('button', { name: 'Open Assets sidebar' }));
    expect(onSelectTab).toHaveBeenLastCalledWith('assets');

    fireEvent.click(within(rail).getByRole('button', { name: 'Open Scripts sidebar' }));
    expect(onSelectTab).toHaveBeenLastCalledWith('scripts');
    expect(onToggleCollapsed).not.toHaveBeenCalled();

    fireEvent.click(within(rail).getByRole('button', { name: 'Expand sidebar' }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onSelectTab).toHaveBeenCalledTimes(2);
  });
});

describe('TC-05: uiStore sidebar state and persistence (AC-06, 4.5)', () => {
  it('TC-05: toggleSidebar collapses and reopens the last tab', async () => {
    const store = await loadFreshStore();
    expect(store.getState().activeTab).toBe('scripts');
    expect(store.getState().lastSidebarTab).toBe('scripts');

    store.getState().setActiveTab('assets');
    expect(store.getState().lastSidebarTab).toBe('assets');

    store.getState().toggleSidebar();
    expect(store.getState().activeTab).toBeNull();
    expect(store.getState().lastSidebarTab).toBe('assets');

    store.getState().toggleSidebar();
    expect(store.getState().activeTab).toBe('assets');
  });

  it('TC-05: setActiveTab(null) keeps lastSidebarTab; setActiveTab(tab) updates it', async () => {
    const store = await loadFreshStore();
    store.getState().setActiveTab('assets');
    store.getState().setActiveTab(null);
    expect(store.getState().lastSidebarTab).toBe('assets');

    store.getState().setActiveTab('scripts');
    expect(store.getState().lastSidebarTab).toBe('scripts');
  });

  it('TC-05: collapsed state and last tab are written into the shared layout key', async () => {
    const store = await loadFreshStore();
    store.getState().setNavWidth(333);
    store.getState().setActiveTab('assets');
    store.getState().toggleSidebar();

    let saved = readLayout();
    expect(saved.sidebarCollapsed).toBe(true);
    expect(saved.lastSidebarTab).toBe('assets');
    expect(saved.navWidth).toBe(333);

    // Writing a width afterwards must not drop the sidebar fields.
    store.getState().setDrawerHeight(300);
    saved = readLayout();
    expect(saved.sidebarCollapsed).toBe(true);
    expect(saved.lastSidebarTab).toBe('assets');
    expect(saved.drawerHeight).toBe(300);

    store.getState().toggleSidebar();
    saved = readLayout();
    expect(saved.sidebarCollapsed).toBe(false);
    expect(saved.lastSidebarTab).toBe('assets');
  });

  it('TC-05: reloading the store keeps collapsed state, last tab and width', async () => {
    const first = await loadFreshStore();
    first.getState().setNavWidth(333);
    first.getState().setActiveTab('assets');
    first.getState().toggleSidebar();

    const reloaded = await loadFreshStore();
    expect(reloaded).not.toBe(first);
    expect(reloaded.getState().activeTab).toBeNull();
    expect(reloaded.getState().lastSidebarTab).toBe('assets');
    expect(reloaded.getState().navWidth).toBe(333);

    reloaded.getState().toggleSidebar();
    expect(reloaded.getState().activeTab).toBe('assets');
  });

  it('TC-05: reloading an expanded store reopens the last tab', async () => {
    const first = await loadFreshStore();
    first.getState().setActiveTab('assets');

    const reloaded = await loadFreshStore();
    expect(reloaded.getState().activeTab).toBe('assets');
    expect(reloaded.getState().lastSidebarTab).toBe('assets');
  });

  it('TC-05: an old layout value without sidebar fields opens Scripts and keeps widths', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ navWidth: 300, previewWidth: 440, drawerHeight: 200 }),
    );
    const store = await loadFreshStore();
    expect(store.getState().activeTab).toBe('scripts');
    expect(store.getState().lastSidebarTab).toBe('scripts');
    expect(store.getState().navWidth).toBe(300);
  });

  it('TC-05: sidebar fields of the wrong type fall back to open + Scripts', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        navWidth: 300,
        previewWidth: 440,
        drawerHeight: 200,
        sidebarCollapsed: 'yes',
        lastSidebarTab: 'characters',
      }),
    );
    const store = await loadFreshStore();
    expect(store.getState().activeTab).toBe('scripts');
    expect(store.getState().lastSidebarTab).toBe('scripts');
  });

  it('TC-05: corrupt JSON falls back to open + Scripts and default widths', async () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    const store = await loadFreshStore();
    expect(store.getState().activeTab).toBe('scripts');
    expect(store.getState().lastSidebarTab).toBe('scripts');
    expect(store.getState().navWidth).toBe(260);
  });
});

describe('TC-05: sidetab inside StudioWorkspacePage (AC-06)', () => {
  function makeProject(id: string, assetCount: number): Project {
    return {
      id,
      title: `Sidetab Project ${id}`,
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
      files: [{ id: `${id}-file`, name: 'main.vns', order: 0, version: 1, content: 'scene a:\n' }],
      assets: Array.from({ length: assetCount }, (_, i) => ({
        id: `bg_${i}`,
        category: 'background' as const,
        ext: 'png',
        storageUrl: `/mock/bg_${i}.png`,
        sizeBytes: 1000,
      })),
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

  function renderStudio(project: Project) {
    return render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={createRepo(project)}
        initialProject={project}
      />,
    );
  }

  // The dock also has a tablist (Problems/Watch/Console), so find the sidetab one by its tabs.
  function sidetabTablist(): HTMLElement | null {
    return (
      screen
        .queryAllByRole('tablist')
        .find(list => within(list).queryByRole('tab', { name: /^Scripts \(/ }) !== null) ?? null
    );
  }

  function expectExpandedOn(tab: 'Scripts' | 'Assets') {
    const list = sidetabTablist();
    expect(list).not.toBeNull();
    const selected = within(list as HTMLElement)
      .getAllByRole('tab')
      .find(el => el.getAttribute('aria-selected') === 'true');
    expect(selected?.textContent ?? '').toMatch(new RegExp(`^${tab}`));
    expect(screen.queryByTestId('studio-sidetab-rail')).toBeNull();
    if (tab === 'Scripts') {
      expect(screen.getByTestId('pane-file-explorer')).toBeInTheDocument();
    } else {
      expect(screen.getByTestId('pane-assets-placeholder')).toBeInTheDocument();
    }
  }

  function expectCollapsed() {
    expect(screen.getByTestId('studio-sidetab-rail')).toBeInTheDocument();
    expect(sidetabTablist()).toBeNull();
    expect(screen.queryByTestId('pane-file-explorer')).toBeNull();
    expect(screen.queryByTestId('pane-assets-placeholder')).toBeNull();
    // The nav splitter is hidden with the sidetab (same rule as TC-SIDEBAR-04).
    const navSplitter = screen.queryByTestId('column-splitter-nav');
    if (navSplitter) expect(navSplitter.className).toMatch(/hidden/);
  }

  beforeEach(() => {
    setupTestStore();
  });

  it('TC-05: tablist shows the script and asset counts of the open project', () => {
    renderStudio(makeProject('proj-sidetab-a', 2));

    expect(sidetabTablist()).not.toBeNull();
    expect(screen.getByRole('tab', { name: 'Scripts (1)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Assets (2)' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('TC-05: tab switches content; Collapse shows the rail; rail opens the chosen tab; Expand reopens the last tab', () => {
    renderStudio(makeProject('proj-sidetab-a', 2));

    fireEvent.click(screen.getByRole('tab', { name: 'Assets (2)' }));
    expectExpandedOn('Assets');
    expect(useEditorUIStore.getState().activeTab).toBe('assets');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expectCollapsed();
    expect(useEditorUIStore.getState().activeTab).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expectExpandedOn('Assets');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Scripts sidebar' }));
    expectExpandedOn('Scripts');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Assets sidebar' }));
    expectExpandedOn('Assets');
  });

  it('TC-05: Ctrl+B collapses and reopens the last tab, and persists the collapsed flag', () => {
    renderStudio(makeProject('proj-sidetab-a', 2));
    fireEvent.click(screen.getByRole('tab', { name: 'Assets (2)' }));

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expectCollapsed();
    expect(readLayout().sidebarCollapsed).toBe(true);
    expect(readLayout().lastSidebarTab).toBe('assets');

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expectExpandedOn('Assets');
    expect(readLayout().sidebarCollapsed).toBe(false);
  });

  // goldfish-diff Pha 3 F1: the clicked button is unmounted, focus must move to the other tree.
  it('TC-05: keyboard focus moves between Collapse and the rail instead of dropping to body', () => {
    renderStudio(makeProject('proj-sidetab-a', 2));

    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' });
    collapse.focus();
    fireEvent.click(collapse);
    expectCollapsed();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Expand sidebar' }));

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expectExpandedOn('Scripts');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Collapse sidebar' }));

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    const openAssets = screen.getByRole('button', { name: 'Open Assets sidebar' });
    openAssets.focus();
    fireEvent.click(openAssets);
    expectExpandedOn('Assets');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Assets (2)' }));
  });

  it('TC-05: Ctrl+B from the editor does not steal focus into the sidetab', () => {
    renderStudio(makeProject('proj-sidetab-a', 2));
    const outside = screen.getByTestId('btn-header-play');
    outside.focus();
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expectCollapsed();
    expect(document.activeElement).toBe(outside);
  });

  it('TC-05: opening another project keeps the Assets tab (no reset to Scripts)', () => {
    const projectA = makeProject('proj-sidetab-a', 2);
    const projectB = makeProject('proj-sidetab-b', 3);
    const { rerender } = renderStudio(projectA);

    fireEvent.click(screen.getByRole('tab', { name: 'Assets (2)' }));
    expectExpandedOn('Assets');

    rerender(
      <StudioWorkspacePage
        projectId={projectB.id}
        repository={createRepo(projectB)}
        initialProject={projectB}
      />,
    );

    expect(useEditorUIStore.getState().activeTab).toBe('assets');
    expect(screen.getByRole('tab', { name: 'Assets (3)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expectExpandedOn('Assets');
  });

  it('TC-05: opening another project keeps the sidebar collapsed', () => {
    const projectA = makeProject('proj-sidetab-c', 0);
    const projectB = makeProject('proj-sidetab-d', 0);
    const { rerender } = renderStudio(projectA);

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expectCollapsed();

    rerender(
      <StudioWorkspacePage
        projectId={projectB.id}
        repository={createRepo(projectB)}
        initialProject={projectB}
      />,
    );
    expectCollapsed();
  });

  it('TC-05: the activity bar is gone', () => {
    renderStudio(makeProject('proj-sidetab-a', 0));

    expect(screen.queryByTestId('activity-bar')).toBeNull();
    expect(screen.queryByTestId('activity-bar-btn-settings')).toBeNull();
    expect(screen.queryByTestId('activity-bar-btn-shortcuts')).toBeNull();

    expect(existsSync(resolve(EDITOR_ROOT, 'src/components/studio/ActivityBar.tsx'))).toBe(false);
    const pageSource = readFileSync(
      resolve(EDITOR_ROOT, 'src/components/studio/StudioWorkspacePage.tsx'),
      'utf8',
    );
    expect(pageSource).not.toMatch(/ActivityBar/);
  });
});
