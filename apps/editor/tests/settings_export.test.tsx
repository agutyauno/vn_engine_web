// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { ProjectSettingsModal } from '../src/components/studio/ProjectSettingsModal';
import { ExportWizardModal } from '../src/components/studio/ExportWizardModal';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { CompilerService } from '../src/core/services/compilerService';

const sampleProject: Project = {
  id: 'proj-settings-test',
  title: 'Settings & Export Project',
  version: 1,
  ownerId: 'user-1',
  defaultLanguage: 'vi',
  updatedAt: 1700000000000,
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
  files: [
    {
      id: 'file-1',
      name: 'main.vns',
      content: 'scene "bg_classroom.png"\n"Teacher" "Hello!"\n',
      order: 0,
      version: 1,
    },
  ],
};

describe('Milestone 9: Project Settings & Export Wizard', () => {
  // ========================================================================
  // 1. ProjectSettingsModal Unit Tests
  // ========================================================================
  describe('ProjectSettingsModal Component', () => {
    it('renders 4 tabs: General, Display, Editor, Gameplay', () => {
      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />,
      );

      expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();
      expect(screen.getByTestId('tab-settings-general')).toBeInTheDocument();
      expect(screen.getByTestId('tab-settings-display')).toBeInTheDocument();
      expect(screen.getByTestId('tab-settings-editor')).toBeInTheDocument();
      expect(screen.getByTestId('tab-settings-gameplay')).toBeInTheDocument();
    });

    it('TC-14: refuses to save a blank project title and explains why', () => {
      const handleSave = vi.fn();
      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={handleSave}
        />,
      );
      const titleInput = screen.getByTestId('input-settings-title');
      const saveButton = screen.getByTestId('btn-save-settings');

      for (const blank of ['', '   ']) {
        fireEvent.change(titleInput, { target: { value: blank } });
        expect(saveButton).toBeDisabled();
        expect(screen.getByRole('alert')).toHaveTextContent(/title is required/i);
        expect(titleInput).toHaveAttribute('aria-invalid', 'true');
        fireEvent.click(saveButton);
      }
      expect(handleSave).not.toHaveBeenCalled();

      fireEvent.change(titleInput, { target: { value: 'Back again' } });
      expect(saveButton).not.toBeDisabled();
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(saveButton);
      expect(handleSave).toHaveBeenCalledTimes(1);
    });

    it('modifies General tab inputs and updates title', () => {
      const handleSave = vi.fn();

      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={handleSave}
        />,
      );

      const titleInput = screen.getByTestId('input-settings-title');
      expect(titleInput).toHaveValue('Settings & Export Project');

      fireEvent.change(titleInput, { target: { value: 'Updated Novel Title' } });
      fireEvent.click(screen.getByTestId('btn-save-settings'));

      expect(handleSave).toHaveBeenCalledTimes(1);
      expect(handleSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Updated Novel Title',
        }),
      );
    });

    it('switches to Display tab and selects Portrait 1080x1920 preset', () => {
      const handleSave = vi.fn();

      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={handleSave}
        />,
      );

      // Switch to display tab
      fireEvent.click(screen.getByTestId('tab-settings-display'));

      // Click portrait 9:16 preset button
      const portraitPresetBtn = screen.getByTestId('preset-portrait-mobile');
      fireEvent.click(portraitPresetBtn);

      fireEvent.click(screen.getByTestId('btn-save-settings'));

      expect(handleSave).toHaveBeenCalledWith(
        expect.objectContaining({
          displaySettings: expect.objectContaining({
            width: 1080,
            height: 1920,
            orientation: 'portrait',
          }),
        }),
      );
    });

    it('switches to Editor tab and toggles auto-save debounce time', () => {
      const handleSave = vi.fn();

      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={handleSave}
        />,
      );

      fireEvent.click(screen.getByTestId('tab-settings-editor'));

      const debounceInput = screen.getByTestId('input-settings-autosave-debounce');
      fireEvent.change(debounceInput, { target: { value: '2500' } });

      fireEvent.click(screen.getByTestId('btn-save-settings'));

      expect(handleSave).toHaveBeenCalledWith(
        expect.objectContaining({
          editorSettings: expect.objectContaining({
            autoSaveDebounceMs: 2500,
          }),
        }),
      );
    });

    it('switches to Gameplay tab and adjusts functional gameplay settings', () => {
      const handleSave = vi.fn();

      render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={handleSave}
        />,
      );

      fireEvent.click(screen.getByTestId('tab-settings-gameplay'));

      const speedSlider = screen.getByTestId('slider-settings-text-speed');
      fireEvent.change(speedSlider, { target: { value: '45' } });

      const delaySlider = screen.getByTestId('slider-settings-autoforward-delay');
      fireEvent.change(delaySlider, { target: { value: '4' } });

      const choiceSelect = screen.getByTestId('select-settings-unmet-choice');
      fireEvent.change(choiceSelect, { target: { value: 'disabled' } });

      fireEvent.click(screen.getByTestId('btn-save-settings'));

      expect(handleSave).toHaveBeenCalledWith(
        expect.objectContaining({
          gameplaySettings: expect.objectContaining({
            textSpeed: 45,
            // TASK-APPLY-SETTINGS AC-05: slider hiển thị giây nhưng lưu ms.
            autoForwardDelay: 4000,
            unmetChoiceDisplay: 'disabled',
          }),
        }),
      );
    });

    it('strictly satisfies Rule 8: zero colored OS emojis in DOM', () => {
      const { container } = render(
        <ProjectSettingsModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />,
      );

      const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
      expect(container.innerHTML).not.toMatch(emojiRegex);
    });
  });

  // ========================================================================
  // 2. ExportWizardModal Unit Tests
  // ========================================================================
  describe('ExportWizardModal Component', () => {
    it('renders export targets: Web ZIP, Desktop Electron, Project Backup', () => {
      render(
        <ExportWizardModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onExport={vi.fn()}
        />,
      );

      expect(screen.getByTestId('modal-export-wizard')).toBeInTheDocument();
      expect(screen.getByTestId('export-target-web')).toBeInTheDocument();
      expect(screen.getByTestId('export-target-desktop')).toBeInTheDocument();
      expect(screen.getByTestId('export-target-backup')).toBeInTheDocument();
    });

    it('triggers onExport with selected target format', () => {
      const handleExport = vi.fn();

      render(
        <ExportWizardModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onExport={handleExport}
        />,
      );

      // Select Backup target
      fireEvent.click(screen.getByTestId('export-target-backup'));

      // Click download button
      fireEvent.click(screen.getByTestId('btn-export-download'));

      expect(handleExport).toHaveBeenCalledTimes(1);
      expect(handleExport).toHaveBeenCalledWith('backup');
    });

    describe('Runnable web package copy and notices (TASK-EXP-WEBZIP W4)', () => {
      it('describes the web target as a self-contained package', () => {
        render(
          <ExportWizardModal
            isOpen={true}
            project={sampleProject}
            onClose={vi.fn()}
            onExport={vi.fn()}
          />,
        );
        const card = screen.getByTestId('export-target-web');
        expect(card).toHaveTextContent(/game-assets\//);
        expect(card).toHaveTextContent(/itch\.io/i);
        expect(card).not.toHaveTextContent(/next to a runtime player build/i);
      });

      it('shows a non-error notice with role status when noticeMessage is set', () => {
        render(
          <ExportWizardModal
            isOpen={true}
            project={sampleProject}
            noticeMessage="Runtime not bundled."
            onClose={vi.fn()}
            onExport={vi.fn()}
          />,
        );
        const notice = screen.getByTestId('export-notice');
        expect(notice).toHaveAttribute('role', 'status');
        expect(notice).toHaveTextContent('Runtime not bundled.');
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('renders no notice by default', () => {
        render(
          <ExportWizardModal
            isOpen={true}
            project={sampleProject}
            onClose={vi.fn()}
            onExport={vi.fn()}
          />,
        );
        expect(screen.queryByTestId('export-notice')).toBeNull();
      });
    });

    describe('Desktop target is not available yet (TASK-EXP-DESKTOP)', () => {
      const renderWizard = (onExport = vi.fn()) => {
        render(
          <ExportWizardModal
            isOpen={true}
            project={sampleProject}
            onClose={vi.fn()}
            onExport={onExport}
          />,
        );
        return onExport;
      };

      it('marks the desktop card as disabled with a Coming soon label and explanation', () => {
        renderWizard();
        const card = screen.getByTestId('export-target-desktop');
        expect(card).toHaveAttribute('aria-disabled', 'true');
        expect(card).toHaveTextContent(/coming soon/i);
        expect(card).toHaveTextContent(/not available yet/i);
        const radio = card.querySelector('input[type="radio"]');
        expect(radio).not.toBeNull();
        expect(radio).toBeDisabled();
      });

      it('keeps the web target selected when the desktop card is clicked', () => {
        const onExport = renderWizard();
        fireEvent.click(screen.getByTestId('export-target-desktop'));
        const radio = screen.getByTestId('export-target-desktop').querySelector('input');
        if (radio) fireEvent.click(radio);
        fireEvent.click(screen.getByTestId('btn-export-download'));
        expect(onExport).toHaveBeenCalledTimes(1);
        expect(onExport).toHaveBeenCalledWith('web');
      });

      it('lets the user move from desktop click to backup normally', () => {
        const onExport = renderWizard();
        fireEvent.click(screen.getByTestId('export-target-desktop'));
        fireEvent.click(screen.getByTestId('export-target-backup'));
        fireEvent.click(screen.getByTestId('btn-export-download'));
        expect(onExport).toHaveBeenCalledWith('backup');
      });
    });

    it('strictly satisfies Rule 8: zero colored OS emojis in DOM', () => {
      const { container } = render(
        <ExportWizardModal
          isOpen={true}
          project={sampleProject}
          onClose={vi.fn()}
          onExport={vi.fn()}
        />,
      );

      const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
      expect(container.innerHTML).not.toMatch(emojiRegex);
    });
  });

  // ========================================================================
  // 3. StudioWorkspacePage Integration with Modals
  // ========================================================================
  describe('StudioWorkspacePage Integration with Settings & Export Modals', () => {
    let repo: IndexedDBProjectRepository;

    beforeEach(async () => {
      repo = new IndexedDBProjectRepository(`studio_m9_${Date.now()}_${Math.random()}`);
      await repo.updateProject(sampleProject);
    });

    it('opens ProjectSettingsModal from header button and persists updates', async () => {
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={sampleProject}
        />,
      );

      // TC-28 (Pha 3): Settings moved from the removed ActivityBar to the header (AC-05).
      const settingsBtn = screen.getByTestId('btn-header-settings');
      fireEvent.click(settingsBtn);

      expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();

      // Change title
      const titleInput = screen.getByTestId('input-settings-title');
      fireEvent.change(titleInput, { target: { value: 'Brand New Title' } });

      fireEvent.click(screen.getByTestId('btn-save-settings'));

      // Modal closes and header displays new title
      await waitFor(() => {
        expect(screen.queryByTestId('modal-project-settings')).not.toBeInTheDocument();
        expect(screen.getByTestId('header-project-title')).toHaveTextContent('Brand New Title');
      });

      // Verify persisted to IndexedDB repository
      const loaded = await repo.getProject(sampleProject.id);
      expect(loaded?.title).toBe('Brand New Title');
    });

    it('verifies StudioHeader pruned export button per Phase 4 spec', async () => {
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={sampleProject}
        />,
      );

      expect(screen.queryByTestId('btn-export-project')).not.toBeInTheDocument();
    });
  });

  // ========================================================================
  // 4. Web export with explicit scene endings (docs/tasks/TASK-scene-endings.md, Phase 3)
  // ========================================================================
  describe('Web export with requireExplicitSceneEndings (TASK-scene-endings)', () => {
    let downloads: string[] = [];

    beforeEach(() => {
      downloads = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('not found', { status: 404 })),
      );
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: vi.fn(() => 'blob:test-download'),
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: vi.fn(),
      });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        downloads.push(this.download);
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    /** Opens the project in Studio, exports it for the web, returns the options of that compile. */
    async function exportWeb(
      requireExplicitSceneEndings: boolean,
      content = 'scene start {\n  "Hello!"\n}\n',
    ) {
      const project: Project = {
        ...sampleProject,
        id: `proj-export-endings-${requireExplicitSceneEndings}`,
        editorSettings: { autoSave: false, autoSaveDebounceMs: 1000, requireExplicitSceneEndings },
        files: [
          {
            id: 'file-1',
            name: 'main.vns',
            content,
            order: 0,
            version: 1,
          },
        ],
      };
      const repo = new IndexedDBProjectRepository(`studio_endings_${Date.now()}_${Math.random()}`);
      await repo.updateProject(project);
      const compile = vi.spyOn(CompilerService.prototype, 'compile');
      render(
        <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />,
      );

      fireEvent.click(screen.getByTestId('btn-header-export'));
      fireEvent.click(screen.getByTestId('export-target-web'));
      fireEvent.click(screen.getByTestId('btn-export-download'));

      // Only the export compiles with forceSync.
      const exportCompiles = () =>
        compile.mock.calls.map(([, options]) => options).filter(o => o?.forceSync === true);
      await waitFor(() => expect(exportCompiles()).toHaveLength(1));
      return exportCompiles()[0];
    }

    it('TC-27: on - the export compiles with the option, is blocked and makes no ZIP', async () => {
      const options = await exportWeb(true);
      expect(options?.requireExplicitSceneEndings).toBe(true);

      const wizard = screen.getByTestId('modal-export-wizard');
      expect(await within(wizard).findByRole('alert')).toHaveTextContent(
        "Scene 'start' can finish without an ending.",
      );
      expect(downloads).toEqual([]);
    });

    it('TC-27: off - the same project exports a web ZIP', async () => {
      const options = await exportWeb(false);
      expect(options?.requireExplicitSceneEndings).not.toBe(true);

      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(downloads[0]).toMatch(/_web\.zip$/);
    });

    describe('Unreachable scene warnings (TASK-unreachable-scene-warning)', () => {
      it('TC-09: a project whose only problem is an unreachable scene exports a web ZIP', async () => {
        await exportWeb(false, 'scene start {\n  end\n}\nscene attic {\n  end\n}\n');

        // The compile made by the export did report the scene.
        const { calls, results } = vi.mocked(CompilerService.prototype.compile).mock;
        const output = await results[calls.findIndex(([, o]) => o?.forceSync === true)]?.value;
        expect(output?.diagnostics).toEqual([
          expect.objectContaining({ code: 'W_SCENE_UNREACHABLE', severity: 'warning', line: 4 }),
        ]);

        await waitFor(() => expect(downloads).toHaveLength(1));
        expect(downloads[0]).toMatch(/_web\.zip$/);
        expect(screen.queryByTestId('btn-export-anyway')).not.toBeInTheDocument();
      });
    });
  });
});
