// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioHeader, type StudioHeaderProps } from '../src/components/studio/StudioHeader';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { usePreviewStore } from '../src/core/stores/livePreviewStore';
import { setupTestStore } from './testStoreHelpers';

// Spec: docs/tasks/TASK-editor-ui-redesign.md, Pha 3 - AC-05 (TC-04).

type Callbacks = Required<
  Pick<
    StudioHeaderProps,
    | 'onBack'
    | 'onTitleChange'
    | 'onTogglePreviewStartMode'
    | 'onQuickPlay'
    | 'onRunFromCursor'
    | 'onSave'
    | 'onExport'
    | 'onOpenSettings'
    | 'onOpenShortcuts'
  >
>;

function makeCallbacks(): Callbacks {
  return {
    onBack: vi.fn(),
    onTitleChange: vi.fn(),
    onTogglePreviewStartMode: vi.fn(),
    onQuickPlay: vi.fn(),
    onRunFromCursor: vi.fn(),
    onSave: vi.fn(),
    onExport: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenShortcuts: vi.fn(),
  };
}

function renderHeader(overrides: Partial<StudioHeaderProps> = {}) {
  const callbacks = makeCallbacks();
  const view = render(
    <StudioHeader
      projectTitle="Original Title"
      isDirty={true}
      connectionStatus="connected"
      previewStartMode="scene"
      {...callbacks}
      {...overrides}
    />,
  );
  return { ...view, callbacks };
}

/** True when `a` comes before `b` in document order (b follows or is nested after a). */
function precedes(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** A class token counts as the apricot CTA fill when its last variant segment is `bg-tf-apricot-header`. */
function hasApricotFill(el: Element): boolean {
  return (el.getAttribute('class') ?? '')
    .split(/\s+/)
    .some(token => token.split(':').pop() === 'bg-tf-apricot-header');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TC-04: StudioHeader layout (AC-05)', () => {
  it('TC-04: renders the controls left to right in the AC-05 order', () => {
    renderHeader();

    const ordered: Array<[string, Element]> = [
      ['Projects', screen.getByTestId('btn-back-hub')],
      ['project name', screen.getByTitle('Click to rename project')],
      ['dirty dot', screen.getByTestId('header-dirty-dot')],
      ['connection dot', screen.getByTestId('header-connection-dot')],
      ['Start mode', screen.getByTestId('btn-preview-start-mode')],
      ['Play', screen.getByTestId('btn-header-play')],
      ['Run from Cursor', screen.getByTitle('Run from Cursor (Alt+F5)')],
      ['Save', screen.getByTestId('btn-manual-save')],
      ['Export', screen.getByTestId('btn-header-export')],
      ['Keyboard Shortcuts', screen.getByTestId('btn-header-shortcuts')],
      ['Project Settings', screen.getByTestId('btn-header-settings')],
    ];

    for (let i = 0; i < ordered.length - 1; i++) {
      const [nameA, a] = ordered[i]!;
      const [nameB, b] = ordered[i + 1]!;
      expect(precedes(a, b), `${nameA} should come before ${nameB}`).toBe(true);
    }
  });

  it('TC-04: buttons carry the AC-05 labels and titles', () => {
    renderHeader();

    const back = screen.getByTestId('btn-back-hub');
    expect(back).toHaveTextContent('Projects');
    expect(back).toHaveAttribute('title', 'Back to Project Hub');

    expect(screen.getByTitle('Click to rename project')).toHaveTextContent('Original Title');

    expect(screen.getByTestId('btn-preview-start-mode')).toHaveTextContent('Start: Scene');

    const play = screen.getByTestId('btn-header-play');
    expect(play).toHaveTextContent('Play');
    expect(play).toHaveAttribute('title', 'Play (F5)');

    expect(screen.getByTitle('Run from Cursor (Alt+F5)')).toHaveTextContent('Run from Cursor');
    expect(screen.getByTestId('btn-manual-save')).toHaveTextContent('Save');
    expect(screen.getByTestId('btn-header-export')).toHaveTextContent('Export');

    const shortcuts = screen.getByTestId('btn-header-shortcuts');
    expect(shortcuts).toHaveAttribute('title', 'Keyboard Shortcuts (?)');
    expect(shortcuts).toHaveAttribute('aria-label', 'Keyboard Shortcuts');
    expect(shortcuts.tagName).toBe('BUTTON');

    const settings = screen.getByTestId('btn-header-settings');
    expect(settings).toHaveAttribute('title', 'Project Settings (Ctrl+,)');
    expect(settings).toHaveAttribute('aria-label', 'Project Settings');
    expect(settings.tagName).toBe('BUTTON');
  });

  it('TC-04: start mode button reads "Start: Title" in title mode', () => {
    renderHeader({ previewStartMode: 'title' });
    expect(screen.getByTestId('btn-preview-start-mode')).toHaveTextContent('Start: Title');
  });

  it('TC-04: connection dot is shown only when connectionStatus is "connected"', () => {
    const { rerender, callbacks } = renderHeader({ connectionStatus: 'connected' });

    const dot = screen.getByTestId('header-connection-dot');
    expect(dot).toHaveAttribute('aria-label', 'Pop-out preview connected');

    for (const status of ['standby', 'disconnected', undefined] as const) {
      rerender(
        <StudioHeader projectTitle="Original Title" connectionStatus={status} {...callbacks} />,
      );
      expect(screen.queryByTestId('header-connection-dot')).toBeNull();
    }
  });

  it('TC-04: Save title follows isDirty, dirty dot only when dirty', () => {
    const { rerender, callbacks } = renderHeader({ isDirty: true });
    expect(screen.getByTestId('btn-manual-save')).toHaveAttribute('title', 'Save project (Ctrl+S)');
    expect(screen.getByTestId('header-dirty-dot')).toBeInTheDocument();

    rerender(<StudioHeader projectTitle="Original Title" isDirty={false} {...callbacks} />);
    expect(screen.getByTestId('btn-manual-save')).toHaveAttribute('title', 'All changes saved');
    expect(screen.queryByTestId('header-dirty-dot')).toBeNull();
  });

  it('TC-04: Play is the only control with the apricot CTA fill (bg-tf-apricot-header)', () => {
    const { container } = renderHeader({ isDirty: true });

    const play = screen.getByTestId('btn-header-play');
    expect(hasApricotFill(play)).toBe(true);

    const others = Array.from(container.querySelectorAll('button, [role="button"]')).filter(
      el => el !== play,
    );
    expect(others.length).toBeGreaterThan(0);
    for (const el of others) {
      expect(hasApricotFill(el), `unexpected bg-tf-apricot-header on: ${el.outerHTML}`).toBe(false);
    }

    const titleBtn = screen.getByTitle('Click to rename project');
    const editSvg = titleBtn.querySelector('svg');
    expect(editSvg).not.toBeNull();
    expect(editSvg?.getAttribute('class') ?? '').not.toContain('opacity-0');
  });

  it('TC-04: Keyboard Shortcuts and Project Settings call their own callbacks', () => {
    const { callbacks } = renderHeader();

    fireEvent.click(screen.getByTestId('btn-header-shortcuts'));
    expect(callbacks.onOpenShortcuts).toHaveBeenCalledTimes(1);
    expect(callbacks.onOpenSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('btn-header-settings'));
    expect(callbacks.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(callbacks.onOpenShortcuts).toHaveBeenCalledTimes(1);
  });

  // goldfish-diff Pha 3 (ngoài phạm vi, nhận): a heading inside a <button> is presentational.
  it('TC-04: the rename button holds no heading element', () => {
    renderHeader();
    expect(screen.getByTitle('Click to rename project').querySelector('h1, h2, h3')).toBeNull();
  });

  describe('TC-04: rename behaviour is kept', () => {
    function startEditing(): HTMLElement {
      fireEvent.click(screen.getByTitle('Click to rename project'));
      return screen.getByTestId('input-header-title');
    }

    it('TC-04: Enter calls onTitleChange with the trimmed name', () => {
      const { callbacks } = renderHeader();
      const input = startEditing();
      fireEvent.change(input, { target: { value: '  Renamed Story  ' } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

      expect(callbacks.onTitleChange).toHaveBeenCalledTimes(1);
      expect(callbacks.onTitleChange).toHaveBeenCalledWith('Renamed Story');
    });

    it('TC-04: Escape cancels without calling onTitleChange and shows the old name', () => {
      const { callbacks } = renderHeader();
      const input = startEditing();
      fireEvent.change(input, { target: { value: 'Discarded' } });
      fireEvent.keyDown(input, { key: 'Escape', code: 'Escape' });

      expect(callbacks.onTitleChange).not.toHaveBeenCalled();
      expect(screen.queryByTestId('input-header-title')).toBeNull();
      expect(screen.getByTitle('Click to rename project')).toHaveTextContent('Original Title');
    });

    it('TC-04: an all-whitespace name is not saved and the old name comes back', () => {
      const { callbacks } = renderHeader();
      const input = startEditing();
      fireEvent.change(input, { target: { value: '    ' } });
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

      expect(callbacks.onTitleChange).not.toHaveBeenCalled();
      expect(screen.queryByTestId('input-header-title')).toBeNull();
      expect(screen.getByTitle('Click to rename project')).toHaveTextContent('Original Title');
    });
  });
});

describe('TC-04: StudioWorkspacePage wires the header (AC-05)', () => {
  const project: Project = {
    id: 'proj-header-layout',
    title: 'Header Layout Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    files: [{ id: 'file-1', name: 'main.vns', order: 0, version: 1, content: 'scene a:\n' }],
    assets: [],
  };

  function createRepo(): ProjectRepository {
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

  beforeEach(() => {
    localStorage.clear();
    setupTestStore();
  });

  it('TC-04: connection dot follows the preview store connectionStatus', () => {
    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={createRepo()}
        initialProject={project}
      />,
    );
    expect(screen.queryByTestId('header-connection-dot')).toBeNull();

    act(() => {
      usePreviewStore.getState().setConnectionStatus('connected');
    });
    expect(screen.getByTestId('header-connection-dot')).toHaveAttribute(
      'aria-label',
      'Pop-out preview connected',
    );

    act(() => {
      usePreviewStore.getState().setConnectionStatus('disconnected');
    });
    expect(screen.queryByTestId('header-connection-dot')).toBeNull();
  });

  it('TC-04: header Shortcuts and Settings buttons open their modals', () => {
    render(
      <StudioWorkspacePage
        projectId={project.id}
        repository={createRepo()}
        initialProject={project}
      />,
    );

    fireEvent.click(screen.getByTestId('btn-header-shortcuts'));
    expect(screen.getByTestId('modal-shortcuts-help')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-close-shortcuts'));

    fireEvent.click(screen.getByTestId('btn-header-settings'));
    expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();
  });
});
