// apps/editor/tests/sidebar_collapsible.test.tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { FileExplorerPane } from '../src/components/studio/FileExplorerPane';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { ProjectRepository } from '../src/core/contracts/repository';
import type { Project } from '@vn-engine/shared-types';

function createMockRepo(initialProject: Project): ProjectRepository {
  let proj = { ...initialProject };
  return {
    getProject: vi.fn(async () => proj),
    updateProject: vi.fn(async (p: Project) => {
      proj = { ...p };
      return proj;
    }),
    saveAssetFile: vi.fn(async () => '/mock-storage-url'),
    deleteAssetFile: vi.fn(async () => {}),
  } as unknown as ProjectRepository;
}

const mockProject: Project = {
  id: 'test-project-sidebar',
  title: 'Test Sidebar Project',
  version: 1,
  ownerId: 'owner-test',
  defaultLanguage: 'vi',
  files: [
    {
      id: 'file-main',
      name: 'main.vns',
      content: 'scene start {\n  alice: "Hello"\n}',
      order: 0,
      version: 1,
    },
  ],
  assets: [],
  variables: [],
  uiScreens: [],
  customScripts: [],
};

describe('Collapsible & Fluid Resizable Navigation Sidebar', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    useEditorUIStore.setState({
      activeTab: 'scripts',
      navWidth: 260,
      previewWidth: 440,
      drawerHeight: 200,
      isDrawerOpen: false,
    });
  });

  // TC-28 (Pha 3): the unit test "clicking the active ActivityBar tab calls onSelectTab(null)" was
  // removed: ActivityBar is deleted and AC-06 says clicking a sidetab tab only switches content.
  // Collapsing now goes through the "Collapse sidebar" button and Ctrl+B (covered by TC-05).

  // TC-28 (Pha 3): was "clicking active tab collapses nav column to 48px"; collapse is now the
  // sidetab "Collapse sidebar" button, which swaps the nav column for the rail.
  it('TC-SIDEBAR-01 (Integration): Collapse sidebar button collapses the navigation sidebar to the rail', () => {
    const repo = createMockRepo(mockProject);
    render(
      <StudioWorkspacePage
        projectId="test-project-sidebar"
        repository={repo}
        initialProject={mockProject}
      />,
    );

    expect(screen.getByTestId('col-navigation')).toHaveStyle({ width: '260px' });

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

    expect(screen.getByTestId('studio-sidetab-rail')).toBeInTheDocument();
    expect(screen.queryByTestId('pane-file-explorer')).toBeNull();
    expect(useEditorUIStore.getState().activeTab).toBeNull();
  });

  // TC-SIDEBAR-02: Nhấp vào tab bất kỳ khi sidebar đang đóng sẽ mở lại sidebar với navWidth đã lưu
  // TC-28 (Pha 3): the collapsed sidebar is the rail; its "Open Scripts sidebar" button expands it.
  it('TC-SIDEBAR-02: should expand sidebar back to stored navWidth when clicking a rail tab while collapsed', () => {
    useEditorUIStore.setState({ activeTab: null, navWidth: 320 });
    const repo = createMockRepo(mockProject);

    render(
      <StudioWorkspacePage
        projectId="test-project-sidebar"
        repository={repo}
        initialProject={mockProject}
      />,
    );

    expect(screen.getByTestId('studio-sidetab-rail')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open Scripts sidebar' }));

    expect(screen.getByTestId('col-navigation')).toHaveStyle({ width: '320px' });
    expect(screen.queryByTestId('studio-sidetab-rail')).toBeNull();
    expect(useEditorUIStore.getState().activeTab).toBe('scripts');
  });

  // TC-SIDEBAR-03: Nhấn phím tắt Ctrl+B toggle đóng/mở sidebar navigation
  // TC-28 (Pha 3): collapsed state is checked through the rail instead of a 48px nav column.
  it('TC-SIDEBAR-03: should toggle sidebar collapse and expand when pressing Ctrl+B or Cmd+B', () => {
    const repo = createMockRepo(mockProject);
    render(
      <StudioWorkspacePage
        projectId="test-project-sidebar"
        repository={repo}
        initialProject={mockProject}
      />,
    );

    expect(screen.getByTestId('col-navigation')).toHaveStyle({ width: '260px' });

    // 1st Ctrl+B: Collapses sidebar
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(screen.getByTestId('studio-sidetab-rail')).toBeInTheDocument();
    expect(useEditorUIStore.getState().activeTab).toBeNull();

    // 2nd Ctrl+B: Re-expands sidebar
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(screen.queryByTestId('studio-sidetab-rail')).toBeNull();
    expect(screen.getByTestId('col-navigation')).toHaveStyle({ width: '260px' });
    expect(useEditorUIStore.getState().activeTab).toBe('scripts');
  });

  // TC-SIDEBAR-04: Khi sidebar đóng (collapsed), thanh kéo splitter nav không hiển thị hoặc bị ẩn
  it('TC-SIDEBAR-04: should hide or not render the navigation ColumnSplitter when sidebar is collapsed', () => {
    useEditorUIStore.setState({ activeTab: null, navWidth: 260 });
    const repo = createMockRepo(mockProject);

    render(
      <StudioWorkspacePage
        projectId="test-project-sidebar"
        repository={repo}
        initialProject={mockProject}
      />,
    );

    const navSplitter = document.querySelector('[data-testid="column-splitter-nav"]');
    if (navSplitter) {
      expect(navSplitter.className).toMatch(/hidden/);
    } else {
      expect(navSplitter).toBeNull();
    }
  });

  // TC-SIDEBAR-05: FileExplorerPane và AssetLibraryPane sử dụng class co giãn flex-1 min-w-0
  it('TC-SIDEBAR-05: FileExplorerPane should have fluid class flex-1 min-w-0 and no hardcoded w-64', () => {
    render(
      <FileExplorerPane
        files={mockProject.files}
        activeFileId="file-main"
        onSelectFile={() => {}}
        onCreateFile={() => {}}
        onRenameFile={() => {}}
        onDeleteFile={() => {}}
      />,
    );

    const explorerPane = screen.getByTestId('pane-file-explorer');
    expect(explorerPane.className).toContain('flex-1');
    expect(explorerPane.className).toContain('min-w-0');
    expect(explorerPane.className).not.toContain('w-64');
  });

  it('TC-SIDEBAR-05: Asset placeholder in StudioWorkspacePage should have flex-1 min-w-0 and no hardcoded w-72', () => {
    useEditorUIStore.setState({ activeTab: 'assets', navWidth: 350 });
    const repo = createMockRepo(mockProject);

    render(
      <StudioWorkspacePage
        projectId="test-project-sidebar"
        repository={repo}
        initialProject={mockProject}
      />,
    );

    const assetPlaceholder = screen.getByTestId('pane-assets-placeholder');
    expect(assetPlaceholder.className).toContain('flex-1');
    expect(assetPlaceholder.className).toContain('min-w-0');
    expect(assetPlaceholder.className).not.toContain('w-72');
  });
});
