// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import {
  FileExplorerPane,
  cleanChapterName,
  normalizeScriptName,
  validateFileName,
  generateDefaultScriptName,
} from '../src/components/studio/FileExplorerPane';
import { StudioSidetab } from '../src/components/studio/StudioSidetab';
import { StudioHeader } from '../src/components/studio/StudioHeader';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { useEditorUIStore } from '../src/core/stores/uiStore';

// TC-28 (Pha 5, AC-08): rename/delete moved from loose row buttons into the per-row
// "Script actions" menu, and the open file is marked with aria-current="true" instead of a
// text-white class. These helpers open the menu and return it.
// TC-28 (Pha 6b, AC-08): FileExplorerPane takes `entryFileId` (from resolveEntryFileId in
// StudioWorkspacePage) instead of `entrySceneName`.
function openScriptActions(fileId: string): HTMLElement {
  const row = screen.getByTestId(`file-item-${fileId}`);
  const btn = within(row)
    .queryAllByRole('button')
    .find(
      b =>
        b.getAttribute('title') === 'Script actions' ||
        b.getAttribute('aria-label') === 'Script actions',
    );
  if (!btn) throw new Error(`no "Script actions" button in row ${fileId}`);
  fireEvent.click(btn);
  const menus = screen.getAllByRole('menu');
  return menus[menus.length - 1] as HTMLElement;
}

function isMenuItemDisabled(el: HTMLElement): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

describe('Studio Shell & Navigation (Milestone 3 TDD)', () => {
  const mockFiles: ScriptFile[] = [
    { id: 'f-1', name: 'main.vns', content: 'scene start {\n  "Welcome"\n}', order: 0, version: 1 },
    {
      id: 'f-2',
      name: 'chapter_1.vns',
      content: 'scene chapter_1 {\n  "Chapter 1"\n}',
      order: 1,
      version: 1,
    },
    {
      id: 'f-3',
      name: 'ending.vns',
      content: 'scene ending {\n  "Ending"\n}',
      order: 2,
      version: 1,
    },
  ];

  const mockProject: Project = {
    id: 'proj-123',
    title: 'Echoes of the Sea',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'vi',
    updatedAt: Date.now(),
    files: mockFiles,
    assets: [],
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
  };

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('FileExplorerPane & UT-EDT-07 Clean Naming', () => {
    it('renders script files stripping the .vns extension for clean display', () => {
      const handleSelect = vi.fn();
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="f-1"
          entryFileId="f-1"
          onSelectFile={handleSelect}
          onCreateFile={vi.fn()}
          onRenameFile={vi.fn()}
          onDeleteFile={vi.fn()}
        />,
      );

      // Should display clean chapter names without .vns
      expect(screen.getByText('main')).toBeInTheDocument();
      expect(screen.getByText('chapter_1')).toBeInTheDocument();
      expect(screen.getByText('ending')).toBeInTheDocument();

      // Entry badge should be visible on main.vns
      expect(screen.getByTestId('badge-entry-f-1')).toBeInTheDocument();
      expect(screen.queryByTestId('badge-entry-f-2')).not.toBeInTheDocument();

      // Active file row is marked with aria-current (TC-28 Pha 5)
      const activeItem = screen.getByTestId('file-item-f-1');
      expect(activeItem).toBeInTheDocument();
      expect(activeItem.querySelector('[aria-current="true"]')).not.toBeNull();
    });

    it('creates a new script file with valid name and normalizes .vns extension', () => {
      const handleCreate = vi.fn();
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="f-1"
          entryFileId="f-1"
          onSelectFile={vi.fn()}
          onCreateFile={handleCreate}
          onRenameFile={vi.fn()}
          onDeleteFile={vi.fn()}
        />,
      );

      const createBtn = screen.getByTestId('btn-new-script');
      fireEvent.click(createBtn);

      const nameInput = screen.getByTestId('input-new-script-name');
      fireEvent.change(nameInput, { target: { value: 'prologue' } });
      fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });

      expect(handleCreate).toHaveBeenCalledWith('prologue.vns');
    });

    it('validates file creation: rejects forbidden characters and duplicate names', () => {
      const handleCreate = vi.fn();
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="f-1"
          entryFileId="f-1"
          onSelectFile={vi.fn()}
          onCreateFile={handleCreate}
          onRenameFile={vi.fn()}
          onDeleteFile={vi.fn()}
        />,
      );

      // 1. Forbidden character test
      fireEvent.click(screen.getByTestId('btn-new-script'));
      const nameInput = screen.getByTestId('input-new-script-name');
      fireEvent.change(nameInput, { target: { value: 'bad/chapter' } });
      fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });

      expect(handleCreate).not.toHaveBeenCalled();
      expect(screen.getByTestId('file-validation-error')).toHaveTextContent(
        'File name cannot contain characters: \\ / : * ? " < > |',
      );

      // 2. Duplicate name test (case-insensitive)
      fireEvent.change(nameInput, { target: { value: 'CHAPTER_1' } });
      fireEvent.keyDown(nameInput, { key: 'Enter', code: 'Enter' });

      expect(handleCreate).not.toHaveBeenCalled();
      expect(screen.getByTestId('file-validation-error')).toHaveTextContent(
        'File "CHAPTER_1.vns" already exists!',
      );
    });

    it('UT-EDT-07: prevents deleting the entry scene script main.vns', () => {
      const handleDelete = vi.fn();
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="f-1"
          entryFileId="f-1"
          onSelectFile={vi.fn()}
          onCreateFile={vi.fn()}
          onRenameFile={vi.fn()}
          onDeleteFile={handleDelete}
        />,
      );

      // Entry file delete item should be disabled
      const entryDeleteBtn = within(openScriptActions('f-1')).getByRole('menuitem', {
        name: 'Delete Script',
      });
      expect(isMenuItemDisabled(entryDeleteBtn)).toBe(true);

      // Non-entry file delete item should be enabled
      const chapterDeleteBtn = within(openScriptActions('f-2')).getByRole('menuitem', {
        name: 'Delete Script',
      });
      expect(isMenuItemDisabled(chapterDeleteBtn)).toBe(false);
      fireEvent.click(chapterDeleteBtn);
      expect(handleDelete).toHaveBeenCalledWith('f-2');
    });

    it('prevents deleting the only remaining script in the project', () => {
      const handleDelete = vi.fn();
      const singleFile: ScriptFile[] = [
        { id: 'f-only', name: 'solo.vns', content: 'say "Only"', order: 0, version: 1 },
      ];

      render(
        <FileExplorerPane
          files={singleFile}
          activeFileId="f-only"
          entryFileId={null}
          onSelectFile={vi.fn()}
          onCreateFile={vi.fn()}
          onRenameFile={vi.fn()}
          onDeleteFile={handleDelete}
        />,
      );

      const deleteBtn = within(openScriptActions('f-only')).getByRole('menuitem', {
        name: 'Delete Script',
      });
      expect(isMenuItemDisabled(deleteBtn)).toBe(true);
      fireEvent.click(deleteBtn);
      expect(handleDelete).not.toHaveBeenCalled();
    });

    it('renames a script file cleanly with validation and .vns normalization', () => {
      const handleRename = vi.fn();
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="f-2"
          entryFileId="f-1"
          onSelectFile={vi.fn()}
          onCreateFile={vi.fn()}
          onRenameFile={handleRename}
          onDeleteFile={vi.fn()}
        />,
      );

      // Trigger rename on chapter_1
      const renameBtn = within(openScriptActions('f-2')).getByRole('menuitem', {
        name: 'Rename Script',
      });
      fireEvent.click(renameBtn);

      const renameInput = screen.getByTestId('input-rename-file-f-2');
      expect(renameInput).toHaveValue('chapter_1');

      // Attempt invalid rename to duplicate name
      fireEvent.change(renameInput, { target: { value: 'ending' } });
      fireEvent.keyDown(renameInput, { key: 'Enter', code: 'Enter' });
      expect(handleRename).not.toHaveBeenCalled();
      expect(screen.getByTestId('rename-error-f-2')).toHaveTextContent(
        'File "ending.vns" already exists!',
      );

      // Valid rename
      fireEvent.change(renameInput, { target: { value: 'chapter_one' } });
      fireEvent.keyDown(renameInput, { key: 'Enter', code: 'Enter' });
      expect(handleRename).toHaveBeenCalledWith('f-2', 'chapter_one.vns');
    });

    it('utility helpers validateFileName and generateDefaultScriptName work accurately', () => {
      // Clean and normalize
      expect(cleanChapterName('Chapter_01.vns')).toBe('Chapter_01');
      expect(cleanChapterName('prologue.VNS')).toBe('prologue');
      expect(normalizeScriptName('intro')).toBe('intro.vns');
      expect(normalizeScriptName('intro.vns')).toBe('intro.vns');

      // Sequential naming
      expect(generateDefaultScriptName(['main.vns'])).toBe('New Script.vns');
      expect(generateDefaultScriptName(['main.vns', 'New Script.vns'])).toBe('New Script (2).vns');
      expect(generateDefaultScriptName(['main.vns', 'New Script.vns', 'New Script (2).vns'])).toBe(
        'New Script (3).vns',
      );

      // Forbidden characters
      const forbidden = [
        'bad/1',
        'bad\\2',
        'bad:3',
        'bad*4',
        'bad?5',
        'bad"6',
        'bad<7',
        'bad>8',
        'bad|9',
      ];
      for (const f of forbidden) {
        const res = validateFileName(f, ['main.vns']);
        expect(res.valid).toBe(false);
      }
    });
  });

  // TC-28 (Pha 3): ActivityBar is deleted (AC-06). Its tab tests now target StudioSidetab, and the
  // settings button test targets the header, where Settings moved (AC-05).
  describe('StudioSidetab (replaces ActivityBar)', () => {
    const sidetabProps = { scriptCount: 3, assetCount: 0, onToggleCollapsed: vi.fn() };

    it('TC-SPRITE-ED-05: renders only 2 tabs (Scripts and Assets) and does NOT render Characters tab', () => {
      const handleTabChange = vi.fn();
      const { rerender } = render(
        <StudioSidetab {...sidetabProps} activeTab="scripts" onSelectTab={handleTabChange} />,
      );

      // Only Scripts and Assets
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(2);
      expect(screen.getByRole('tab', { name: /^Scripts/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /^Assets/ })).toBeInTheDocument();

      // Characters tab must NOT exist in the DOM
      expect(screen.queryByRole('tab', { name: /Characters/ })).toBeNull();
      expect(screen.queryByTestId('tab-characters')).toBeNull();

      // Click Assets tab
      fireEvent.click(screen.getByRole('tab', { name: /^Assets/ }));
      expect(handleTabChange).toHaveBeenCalledWith('assets');

      // Update controlled prop to activeTab="assets"
      rerender(
        <StudioSidetab {...sidetabProps} activeTab="assets" onSelectTab={handleTabChange} />,
      );

      // Click Scripts tab
      fireEvent.click(screen.getByRole('tab', { name: /^Scripts/ }));
      expect(handleTabChange).toHaveBeenCalledWith('scripts');
    });

    it('TC-SPRITE-ED-05 (uiStore): uiStore activeTab accepts scripts, assets, or null, and characterViewMode is removed', () => {
      const store = useEditorUIStore.getState();
      expect(store.activeTab).toBeDefined();
      // @ts-expect-error characterViewMode should not exist on state
      expect(store.characterViewMode).toBeUndefined();
      // @ts-expect-error setCharacterViewMode should not exist on state
      expect(store.setCharacterViewMode).toBeUndefined();
    });

    it('strictly complies with Rule 8: zero colored OS emojis in the DOM', () => {
      const emojiRegex =
        /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

      const expanded = render(
        <StudioSidetab {...sidetabProps} activeTab="scripts" onSelectTab={vi.fn()} />,
      );
      expect(emojiRegex.test(expanded.container.textContent || '')).toBe(false);
      expanded.unmount();

      // The collapsed rail is icon-only: its three buttons are pure vector SVGs.
      const { container } = render(
        <StudioSidetab {...sidetabProps} activeTab={null} onSelectTab={vi.fn()} />,
      );
      expect(emojiRegex.test(container.textContent || '')).toBe(false);
      const svgs = container.querySelectorAll('svg');
      expect(svgs.length).toBeGreaterThanOrEqual(3);
    });

    it('renders the settings button in the header when onOpenSettings is provided', () => {
      const handleSettings = vi.fn();
      render(<StudioHeader projectTitle="My Project" onOpenSettings={handleSettings} />);

      const settingsBtn = screen.getByTestId('btn-header-settings');
      expect(settingsBtn).toBeInTheDocument();
      fireEvent.click(settingsBtn);
      expect(handleSettings).toHaveBeenCalledTimes(1);
    });
  });

  describe('StudioHeader', () => {
    it('renders project title and action buttons', () => {
      const handleBack = vi.fn();
      const handleSave = vi.fn();

      render(
        <StudioHeader
          projectTitle="My Visual Novel"
          onBack={handleBack}
          onSave={handleSave}
          isDirty={true}
        />,
      );

      expect(screen.getByText('My Visual Novel')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('btn-back-hub'));
      expect(handleBack).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByTestId('btn-manual-save'));
      expect(handleSave).toHaveBeenCalledTimes(1);
    });

    it('supports inline click-to-edit project title on Enter and blur', () => {
      const handleTitleChange = vi.fn();
      render(
        <StudioHeader
          projectTitle="Original Title"
          onBack={vi.fn()}
          onTitleChange={handleTitleChange}
        />,
      );

      const titleElement = screen.getByTestId('header-project-title');
      fireEvent.click(titleElement);

      const titleInput = screen.getByTestId('input-header-title');
      expect(titleInput).toBeInTheDocument();
      expect(titleInput).toHaveValue('Original Title');

      fireEvent.change(titleInput, { target: { value: 'Renamed Story' } });
      fireEvent.keyDown(titleInput, { key: 'Enter', code: 'Enter' });

      expect(handleTitleChange).toHaveBeenCalledWith('Renamed Story');
    });

    it('renders dirty dot indicator ● when isDirty is true', () => {
      const { rerender } = render(
        <StudioHeader projectTitle="My Project" isDirty={false} onBack={vi.fn()} />,
      );

      expect(screen.queryByTestId('header-dirty-dot')).not.toBeInTheDocument();

      rerender(<StudioHeader projectTitle="My Project" isDirty={true} onBack={vi.fn()} />);

      expect(screen.getByTestId('header-dirty-dot')).toBeInTheDocument();
      expect(screen.getByTestId('header-dirty-dot')).toHaveTextContent('●');
    });

    it('does not render header-save-status badge and reflects unsaved state via dirty dot', () => {
      const { rerender } = render(
        <StudioHeader
          projectTitle="My Project"
          isDirty={false}
          isSaving={false}
          onBack={vi.fn()}
        />,
      );

      expect(screen.queryByTestId('header-save-status')).not.toBeInTheDocument();
      expect(screen.queryByTestId('header-dirty-dot')).not.toBeInTheDocument();

      rerender(
        <StudioHeader projectTitle="My Project" isDirty={true} isSaving={false} onBack={vi.fn()} />,
      );

      expect(screen.queryByTestId('header-save-status')).not.toBeInTheDocument();
      expect(screen.getByTestId('header-dirty-dot')).toBeInTheDocument();
    });
  });

  describe('StudioWorkspacePage (3-Column Director Layout)', () => {
    let mockRepo: ProjectRepository;

    beforeEach(() => {
      mockRepo = {
        listProjects: vi.fn().mockResolvedValue([]),
        getProject: vi.fn().mockResolvedValue(mockProject),
        createProject: vi.fn(),
        updateProject: vi.fn().mockResolvedValue(undefined),
        deleteProject: vi.fn().mockResolvedValue(undefined),
        duplicateProject: vi.fn(),
        getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 100, quotaBytes: 1000 }),
        getAssetBlob: vi.fn().mockResolvedValue(null),
        saveAssetBlob: vi.fn().mockResolvedValue(undefined),
        saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
        createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
        saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
      };
    });

    it('renders the 3-column director layout and components simultaneously', async () => {
      render(
        <StudioWorkspacePage
          projectId="proj-123"
          repository={mockRepo}
          initialProject={mockProject}
        />,
      );

      expect(screen.getByTestId('studio-workspace-page')).toBeInTheDocument();
      expect(screen.getByTestId('col-navigation')).toBeInTheDocument();
      expect(screen.getByTestId('col-workspace')).toBeInTheDocument();
      expect(screen.queryByTestId('col-preview-dock')).not.toBeInTheDocument();
      expect(screen.queryByTestId('preview-dock-container')).not.toBeInTheDocument();
    });

    it('loads project from repository on mount when initialProject is not supplied', async () => {
      render(<StudioWorkspacePage projectId="proj-123" repository={mockRepo} />);

      expect(screen.getByTestId('studio-loading-state')).toBeInTheDocument();

      await waitFor(() => {
        expect(screen.getByText('Echoes of the Sea')).toBeInTheDocument();
      });

      expect(mockRepo.getProject).toHaveBeenCalledWith('proj-123');
      expect(screen.getByTestId('pane-file-explorer')).toBeInTheDocument();
    });

    // TC-28 (Pha 3): tabs live in the sidetab tablist now, not in the ActivityBar.
    it('switches navigation panes in Column 1 when sidetab tabs are clicked', () => {
      render(
        <StudioWorkspacePage
          projectId="proj-123"
          repository={mockRepo}
          initialProject={mockProject}
        />,
      );

      // Default tab is scripts
      expect(screen.getByTestId('pane-file-explorer')).toBeInTheDocument();

      // Switch to assets
      fireEvent.click(screen.getByRole('tab', { name: /^Assets/ }));
      expect(screen.getByTestId('pane-assets-placeholder')).toBeInTheDocument();

      // Switch back to scripts
      fireEvent.click(screen.getByRole('tab', { name: /^Scripts/ }));
      expect(screen.getByTestId('pane-file-explorer')).toBeInTheDocument();
    });

    it('persists project title updates to the repository', async () => {
      render(
        <StudioWorkspacePage
          projectId="proj-123"
          repository={mockRepo}
          initialProject={mockProject}
        />,
      );

      const titleHeader = screen.getByTestId('header-project-title');
      fireEvent.click(titleHeader);

      const titleInput = screen.getByTestId('input-header-title');
      fireEvent.change(titleInput, { target: { value: 'New World Novel' } });
      fireEvent.keyDown(titleInput, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(mockRepo.updateProject).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'New World Novel',
          }),
        );
      });
    });

    it('persists file additions, renames, and deletions with active file fallback', async () => {
      render(
        <StudioWorkspacePage
          projectId="proj-123"
          repository={mockRepo}
          initialProject={mockProject}
        />,
      );

      // 1. Add file
      fireEvent.click(screen.getByTestId('btn-new-script'));
      const addInput = screen.getByTestId('input-new-script-name');
      fireEvent.change(addInput, { target: { value: 'interlude' } });
      fireEvent.keyDown(addInput, { key: 'Enter', code: 'Enter' });

      await waitFor(() => {
        expect(mockRepo.updateProject).toHaveBeenCalledWith(
          expect.objectContaining({
            files: expect.arrayContaining([expect.objectContaining({ name: 'interlude.vns' })]),
          }),
        );
      });

      // 2. Delete non-entry file
      const deleteBtn = within(openScriptActions('f-2')).getByRole('menuitem', {
        name: 'Delete Script',
      });
      fireEvent.click(deleteBtn);

      // TC-28 (Pha 6b, AC-13): Delete Script opens the Safe Delete modal; confirm once the
      // script check is ready (mock files use valid VNS so the scene index becomes ready).
      const confirm = await screen.findByRole('button', { name: 'Delete Script' });
      await waitFor(() => {
        expect(confirm).not.toBeDisabled();
      });
      fireEvent.click(confirm);

      await waitFor(() => {
        expect(mockRepo.updateProject).toHaveBeenCalledWith(
          expect.objectContaining({
            files: expect.not.arrayContaining([expect.objectContaining({ id: 'f-2' })]),
          }),
        );
      });
    });
  });
});
