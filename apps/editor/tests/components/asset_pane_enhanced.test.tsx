// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../../src/components/studio/AssetLibraryPane';
import { useEditorUIStore } from '../../src/core/stores/uiStore';
import { setupTestStore } from '../testStoreHelpers';

/**
 * AssetRef mới (TASK-asset-identity) cộng `name`/`type` mà AssetLibraryPane hiện tại vẫn đọc để
 * hiển thị, lọc và sắp xếp (pane được làm lại ở Pha C1).
 */
type PaneAsset = AssetRef & { name: string; type: 'image' | 'audio' };

describe('Phase 3: AssetLibraryPane Enhanced (Grid/List, Filter/Sort & Sticky Audio Player)', () => {
  const mockAssets: PaneAsset[] = [
    {
      id: 'bg_forest',
      name: 'bg_forest.png',
      type: 'image',
      category: 'background',
      ext: 'png',
      storageUrl: 'https://cdn.example.com/bg_forest.png',
      sizeBytes: 5000,
    },
    {
      id: 'bg_town',
      name: 'bg_town.png',
      type: 'image',
      category: 'background',
      ext: 'png',
      storageUrl: 'https://cdn.example.com/bg_town.png',
      sizeBytes: 10000,
    },
    {
      id: 'char_alice_smile',
      name: 'char_alice_smile.png',
      type: 'image',
      category: 'sprite',
      ext: 'png',
      storageUrl: 'https://cdn.example.com/char_alice_smile.png',
      sizeBytes: 2000,
    },
    {
      id: 'theme_epic',
      name: 'theme_epic.mp3',
      type: 'audio',
      category: 'bgm',
      ext: 'mp3',
      storageUrl: 'https://cdn.example.com/theme_epic.mp3',
      sizeBytes: 20000,
    },
    {
      id: 'ui_click',
      name: 'ui_click.ogg',
      type: 'audio',
      category: 'sfx',
      ext: 'ogg',
      storageUrl: 'https://cdn.example.com/ui_click.ogg',
      sizeBytes: 1000,
    },
  ];

  // Project with a script referencing bg_forest and char_alice_smile
  // Unused assets: bg_town.png, theme_epic.mp3, ui_click.ogg
  const mockProject: Project = {
    id: 'proj-1',
    title: 'Test Visual Novel',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    assets: mockAssets,
    variables: [],
    uiScreens: [],
    customScripts: [],
    files: [
      {
        id: 'main-vns',
        name: 'main.vns',
        content: 'background bg_forest\nshow char_alice_smile\n"Hello world"',
        order: 0,
        version: 1,
      },
    ],
  };

  const defaultProps = {
    project: mockProject,
    onAddAsset: vi.fn(),
    onUpdateAsset: vi.fn(),
    onReplaceAsset: vi.fn(),
    onDeleteAsset: vi.fn(),
    onInsertSnippet: vi.fn(),
  };

  beforeEach(() => {
    localStorage.clear();
    setupTestStore();
    vi.useFakeTimers();

    // Mock HTMLMediaElement play and pause
    window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    window.HTMLMediaElement.prototype.pause = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('TC-ASSET-VIEW-01: toggles between list view and grid view', () => {
    render(<AssetLibraryPane {...defaultProps} />);

    // Default view mode is 'list'
    const btnGrid = screen.getByRole('button', { name: /grid view/i });
    const btnList = screen.getByRole('button', { name: /list view/i });
    expect(btnGrid).toBeInTheDocument();
    expect(btnList).toBeInTheDocument();

    const assetContainer = screen.getByTestId('asset-list-container');
    expect(assetContainer).toHaveAttribute('data-view-mode', 'list');

    // Toggle to grid view
    fireEvent.click(btnGrid);
    expect(useEditorUIStore.getState().assetViewMode).toBe('grid');
    expect(assetContainer).toHaveAttribute('data-view-mode', 'grid');

    // Toggle back to list view
    fireEvent.click(btnList);
    expect(useEditorUIStore.getState().assetViewMode).toBe('list');
    expect(assetContainer).toHaveAttribute('data-view-mode', 'list');
  });

  it('TC-ASSET-FILTER-01: filters assets by status (all, in_use, unused)', () => {
    render(<AssetLibraryPane {...defaultProps} />);

    const filterSelect = screen.getByTestId('select-status-filter') as HTMLSelectElement;
    expect(filterSelect.value).toBe('all');

    // In 'all', all 5 assets are present
    expect(screen.getByTestId('asset-item-bg_forest')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-bg_town')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-char_alice_smile')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-theme_epic')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-ui_click')).toBeInTheDocument();

    // Filter by 'in_use': only bg_forest and char_alice_smile are in use
    fireEvent.change(filterSelect, { target: { value: 'in_use' } });
    expect(screen.getByTestId('asset-item-bg_forest')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-char_alice_smile')).toBeInTheDocument();
    expect(screen.queryByTestId('asset-item-bg_town')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-item-theme_epic')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-item-ui_click')).not.toBeInTheDocument();

    // Filter by 'unused': bg_town, theme_epic, ui_click are unused
    fireEvent.change(filterSelect, { target: { value: 'unused' } });
    expect(screen.queryByTestId('asset-item-bg_forest')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-item-char_alice_smile')).not.toBeInTheDocument();
    expect(screen.getByTestId('asset-item-bg_town')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-theme_epic')).toBeInTheDocument();
    expect(screen.getByTestId('asset-item-ui_click')).toBeInTheDocument();
  });

  it('TC-ASSET-SORT-01: sorts assets by name and sizeBytes', () => {
    render(<AssetLibraryPane {...defaultProps} />);

    const sortSelect = screen.getByTestId('select-sort-by') as HTMLSelectElement;
    expect(sortSelect.value).toBe('name_asc');

    // Sort by size_desc (largest first)
    fireEvent.change(sortSelect, { target: { value: 'size_desc' } });
    let items = screen.getAllByTestId(/^asset-item-/);
    // theme_epic (20000) -> bg_town (10000) -> bg_forest (5000) -> char_alice_smile (2000) -> ui_click (1000)
    expect(items[0]).toHaveAttribute('data-testid', 'asset-item-theme_epic');
    expect(items[1]).toHaveAttribute('data-testid', 'asset-item-bg_town');
    expect(items[4]).toHaveAttribute('data-testid', 'asset-item-ui_click');

    // Sort by size_asc (smallest first)
    fireEvent.change(sortSelect, { target: { value: 'size_asc' } });
    items = screen.getAllByTestId(/^asset-item-/);
    expect(items[0]).toHaveAttribute('data-testid', 'asset-item-ui_click');
    expect(items[4]).toHaveAttribute('data-testid', 'asset-item-theme_epic');
  });

  it('TC-ASSET-PLAYER-01: auditions audio asset via sticky audio player and closes cleanly', () => {
    render(<AssetLibraryPane {...defaultProps} />);

    // Click audition button on theme_epic
    const btnAuditionTheme = screen.getByTestId('btn-audition-asset-theme_epic');
    fireEvent.click(btnAuditionTheme);

    // Sticky audio player appears at the bottom
    const player = screen.getByTestId('sticky-audio-player');
    expect(player).toBeInTheDocument();
    expect(screen.getByTestId('sticky-player-track-name')).toHaveTextContent('theme_epic.mp3');

    // Close audio player
    const btnClose = screen.getByTestId('btn-sticky-player-close');
    fireEvent.click(btnClose);
    expect(screen.queryByTestId('sticky-audio-player')).not.toBeInTheDocument();
  });

  it('TC-ASSET-DRAG-01: sets correct text/plain drag snippet for different asset categories', () => {
    render(<AssetLibraryPane {...defaultProps} />);

    // Drag background asset -> `background bg_forest\n`
    const bgForestItem = screen.getByTestId('asset-item-bg_forest');
    const bgDataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(bgForestItem, { dataTransfer: bgDataTransfer });
    expect(bgDataTransfer.setData).toHaveBeenCalledWith('text/plain', 'background bg_forest\n');

    // Drag sprite asset -> `show char_alice_smile\n`
    const spriteItem = screen.getByTestId('asset-item-char_alice_smile');
    const spriteDataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(spriteItem, { dataTransfer: spriteDataTransfer });
    expect(spriteDataTransfer.setData).toHaveBeenCalledWith(
      'text/plain',
      'show char_alice_smile\n',
    );

    // Drag bgm asset -> `play music theme_epic\n` (AC-13: theo id, không ngoặc kép)
    const bgmItem = screen.getByTestId('asset-item-theme_epic');
    const bgmDataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(bgmItem, { dataTransfer: bgmDataTransfer });
    expect(bgmDataTransfer.setData).toHaveBeenCalledWith('text/plain', 'play music theme_epic\n');
  });

  it('TC-ASSET-COPY-01: copies asset DSL snippet with in-place CheckIcon feedback for 1500ms', () => {
    const originalClipboard = navigator.clipboard;
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      writable: true,
      configurable: true,
    });

    render(<AssetLibraryPane {...defaultProps} />);

    const btnCopyBg = screen.getByTestId('btn-copy-asset-bg_forest');
    expect(btnCopyBg).toHaveAttribute('title', 'Copy DSL snippet');

    fireEvent.click(btnCopyBg);
    expect(writeTextMock).toHaveBeenCalledWith('background bg_forest');
    expect(btnCopyBg).toHaveAttribute('data-copied', 'true');

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(btnCopyBg).toHaveAttribute('data-copied', 'false');

    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      writable: true,
      configurable: true,
    });
  });

  it('TC-ASSET-INSERT-01: calls onInsertSnippet when insert button is clicked', () => {
    const onInsertSnippetMock = vi.fn();
    render(<AssetLibraryPane {...defaultProps} onInsertSnippet={onInsertSnippetMock} />);

    const btnInsertBg = screen.getByTestId('btn-insert-asset-bg_forest');
    fireEvent.click(btnInsertBg);
    expect(onInsertSnippetMock).toHaveBeenCalledWith('background bg_forest');

    const btnInsertBgm = screen.getByTestId('btn-insert-asset-theme_epic');
    fireEvent.click(btnInsertBgm);
    expect(onInsertSnippetMock).toHaveBeenCalledWith('play music theme_epic');
  });
});
