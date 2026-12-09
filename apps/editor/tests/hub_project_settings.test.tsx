// @vitest-environment jsdom
// apps/editor/tests/hub_project_settings.test.tsx
// TASK-editor-ui-redesign Pha 9 - TC-16 (AC-15, AC-T02, 4.4 "Hub Settings").
// Hub with an in-memory repository, rendered together with <ToastHost />.
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import { ToastHost } from '../src/components/common/ToastHost';
import { useToastStore } from '../src/core/stores/toastStore';
import {
  chooseCardMenuItem,
  createFakeHubRepository,
  makeHubProject,
  openCardMenu,
  stubObjectUrls,
  type FakeHubRepository,
} from './hubTestHelpers';

const SAVED = 'Project settings saved';
const LOAD_FAILED = 'Failed to load project settings.';
const SAVE_FAILED = 'Failed to save project settings.';

function projectWithAssets(): Project {
  return makeHubProject({
    assets: [
      {
        id: 'bg_room',
        category: 'background',
        ext: 'png',
        storageUrl: 'blob:loaded-bg',
        sizeBytes: 3,
      },
      { id: 'ui_btn', category: 'ui', ext: 'png', storageUrl: 'blob:loaded-ui', sizeBytes: 3 },
      {
        id: 'remote',
        category: 'sprite',
        ext: 'png',
        storageUrl: 'https://cdn.example/x.png',
        sizeBytes: 3,
      },
    ],
  });
}

async function renderHub(project: Project = makeHubProject()): Promise<FakeHubRepository> {
  const repo = createFakeHubRepository([project]);
  render(
    <>
      <ProjectHubView repository={repo} onOpenProject={vi.fn()} />
      <ToastHost />
    </>,
  );
  await screen.findByText(project.title);
  return repo;
}

function toastMessages(): string[] {
  return useToastStore.getState().toasts.map(t => t.message);
}

function settingsDialog(): HTMLElement {
  return screen.getByTestId('modal-project-settings');
}

let urls: ReturnType<typeof stubObjectUrls>;

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  urls = stubObjectUrls();
});

afterEach(() => {
  cleanup();
  useToastStore.setState({ toasts: [] });
  vi.restoreAllMocks();
});

describe('TC-16: Project Settings from a Hub card (AC-15, AC-T02)', () => {
  it('TC-16: "Project Settings" is the first item of the card menu', async () => {
    await renderHub();
    const menu = openCardMenu('Alpha');
    const items = within(menu).getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent(/^\s*Project Settings/);
  });

  it('TC-16: choosing it loads the project with getProject and opens Settings with its data', async () => {
    const repo = await renderHub();
    chooseCardMenuItem('Alpha', 'Project Settings');

    await waitFor(() => expect(repo.getProject).toHaveBeenCalledWith('proj-alpha'));
    const dialog = await screen.findByTestId('modal-project-settings');
    expect(within(dialog).getByTestId('input-settings-title')).toHaveValue('Alpha');
    expect(within(dialog).getByTestId('input-settings-description')).toHaveValue('First story');
  });

  it('TC-16: Save writes with updateProject, reloads the list, shows the new name and the toast', async () => {
    const repo = await renderHub();
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');
    const listCallsBefore = vi.mocked(repo.listProjects).mock.calls.length;

    fireEvent.change(within(dialog).getByTestId('input-settings-title'), {
      target: { value: 'Alpha Renamed' },
    });
    fireEvent.click(within(dialog).getByTestId('btn-save-settings'));

    await waitFor(() => expect(repo.updateProject).toHaveBeenCalledTimes(1));
    const written = vi.mocked(repo.updateProject).mock.calls[0]![0];
    expect(written.id).toBe('proj-alpha');
    expect(written.title).toBe('Alpha Renamed');
    expect(written.description).toBe('First story');
    expect(written.files).toEqual(makeHubProject().files);

    await waitFor(() =>
      expect(vi.mocked(repo.listProjects).mock.calls.length).toBeGreaterThan(listCallsBefore),
    );
    expect(await screen.findByText('Alpha Renamed')).toBeInTheDocument();
    expect(screen.queryByTestId('modal-project-settings')).toBeNull();
    expect(await screen.findByText(SAVED)).toBeInTheDocument();
    expect(toastMessages()).toEqual([SAVED]);
  });

  it('TC-16: Cancel without changes writes nothing and closes the modal', async () => {
    const repo = await renderHub();
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByTestId('modal-project-settings')).toBeNull());
    expect(repo.updateProject).not.toHaveBeenCalled();
    expect(toastMessages()).toEqual([]);
  });

  it('TC-16: getProject rejecting shows "Failed to load project settings." and opens no modal', async () => {
    const repo = await renderHub();
    vi.mocked(repo.getProject).mockRejectedValueOnce(new Error('db closed'));

    chooseCardMenuItem('Alpha', 'Project Settings');

    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_FAILED);
    expect(screen.queryByTestId('modal-project-settings')).toBeNull();
    expect(toastMessages()).toEqual([LOAD_FAILED]);
    expect(useToastStore.getState().toasts[0]?.variant).toBe('error');
  });

  it('TC-16: updateProject rejecting shows "Failed to save project settings." and keeps the edited modal', async () => {
    const repo = await renderHub();
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('quota exceeded'));

    fireEvent.change(within(dialog).getByTestId('input-settings-title'), {
      target: { value: 'Alpha Renamed' },
    });
    fireEvent.click(within(dialog).getByTestId('btn-save-settings'));

    expect(await screen.findByRole('alert')).toHaveTextContent(SAVE_FAILED);
    expect(useToastStore.getState().toasts.map(t => [t.variant, t.message])).toEqual([
      ['error', SAVE_FAILED],
    ]);
    expect(settingsDialog()).toBeInTheDocument();
    expect(within(settingsDialog()).getByTestId('input-settings-title')).toHaveValue(
      'Alpha Renamed',
    );
    // The list keeps the old name.
    expect(screen.getByTestId('card-project-proj-alpha')).toHaveTextContent('Alpha');
    expect(screen.getByTestId('card-project-proj-alpha')).not.toHaveTextContent('Alpha Renamed');
    expect(screen.queryByText(SAVED)).toBeNull();
  });

  it('TC-16: closing the modal (Cancel) revokes the blob: object URLs of the loaded project', async () => {
    await renderHub(projectWithAssets());
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');
    expect(urls.revokeObjectURL).not.toHaveBeenCalledWith('blob:loaded-bg');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-bg');
      expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-ui');
    });
    expect(urls.revokeObjectURL).not.toHaveBeenCalledWith('https://cdn.example/x.png');
  });

  it('TC-16: closing the modal after a successful Save also revokes the loaded blob: URLs', async () => {
    const repo = await renderHub(projectWithAssets());
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');

    fireEvent.click(within(dialog).getByTestId('btn-save-settings'));

    await waitFor(() => expect(repo.updateProject).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      expect(screen.queryByTestId('modal-project-settings')).toBeNull();
      expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-bg');
      expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-ui');
    });
  });
});

// Pha 9 goldfish-diff F1: a successful write must not be reported as failed when the list
// refresh that follows it fails.
describe('TC-16/TC-31: list refresh failing after a successful write (goldfish F1)', () => {
  it('TC-16: Save Settings succeeds but listProjects rejects → "Project settings saved", no save error', async () => {
    const repo = await renderHub();
    chooseCardMenuItem('Alpha', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');
    vi.mocked(repo.listProjects).mockRejectedValueOnce(new Error('idb closed'));
    fireEvent.change(within(dialog).getByTestId('input-settings-title'), {
      target: { value: 'Alpha Prime' },
    });
    fireEvent.click(within(dialog).getByTestId('btn-save-settings'));

    await waitFor(() => expect(toastMessages()).toContain(SAVED));
    expect(toastMessages()).not.toContain(SAVE_FAILED);
    expect(repo.updateProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('modal-project-settings')).toBeNull();
  });

  it('TC-31: Duplicate succeeds but listProjects rejects → "Duplicated \'Alpha\'", no duplicate error', async () => {
    const repo = await renderHub();
    vi.mocked(repo.listProjects).mockRejectedValueOnce(new Error('idb closed'));
    chooseCardMenuItem('Alpha', 'Duplicate Project');

    await waitFor(() => expect(toastMessages()).toContain("Duplicated 'Alpha'"));
    expect(toastMessages()).not.toContain('Failed to duplicate project.');
    expect(repo.duplicateProject).toHaveBeenCalledTimes(1);
  });

  it('TC-31: Delete succeeds but listProjects rejects → "Deleted project \'Alpha\'"', async () => {
    const repo = await renderHub();
    vi.mocked(repo.listProjects).mockRejectedValueOnce(new Error('idb closed'));
    chooseCardMenuItem('Alpha', 'Delete Project');
    fireEvent.change(screen.getByTestId('confirm-delete-title-input'), {
      target: { value: 'Alpha' },
    });
    fireEvent.click(screen.getByTestId('btn-confirm-delete-project'));

    await waitFor(() => expect(toastMessages()).toContain("Deleted project 'Alpha'"));
    expect(toastMessages()).not.toContain('Failed to delete project.');
    expect(repo.deleteProject).toHaveBeenCalledTimes(1);
  });
});

// Pha 9 goldfish-diff F2: a getProject result that arrives late must not be adopted.
describe('TC-16: late getProject results (goldfish F2)', () => {
  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => {
      resolve = r;
    });
    return { promise, resolve };
  }

  it('TC-16: Hub unmounts before getProject resolves → loaded blob: URLs are revoked, nothing opens', async () => {
    const project = projectWithAssets();
    const repo = createFakeHubRepository([project]);
    const pending = deferred<Project | null>();
    vi.mocked(repo.getProject).mockReturnValueOnce(pending.promise);
    const view = render(
      <>
        <ProjectHubView repository={repo} onOpenProject={vi.fn()} />
        <ToastHost />
      </>,
    );
    await screen.findByText('Alpha');
    chooseCardMenuItem('Alpha', 'Project Settings');
    view.unmount();

    pending.resolve(structuredClone(project));
    await waitFor(() => expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-bg'));
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-ui');
    expect(urls.revokeObjectURL).not.toHaveBeenCalledWith('https://cdn.example/x.png');
  });

  it("TC-16: Settings for A then B, A resolves last → modal shows B; A's blob: URLs are revoked", async () => {
    const alpha = projectWithAssets();
    const beta = makeHubProject({ id: 'proj-beta', title: 'Beta', updatedAt: 2000 });
    const repo = createFakeHubRepository([alpha, beta]);
    const pendingAlpha = deferred<Project | null>();
    vi.mocked(repo.getProject).mockImplementation(async (id: string) =>
      id === 'proj-alpha' ? pendingAlpha.promise : structuredClone(beta),
    );
    render(
      <>
        <ProjectHubView repository={repo} onOpenProject={vi.fn()} />
        <ToastHost />
      </>,
    );
    await screen.findByText('Beta');
    chooseCardMenuItem('Alpha', 'Project Settings');
    chooseCardMenuItem('Beta', 'Project Settings');
    const dialog = await screen.findByTestId('modal-project-settings');
    expect(within(dialog).getByTestId('input-settings-title')).toHaveValue('Beta');

    pendingAlpha.resolve(structuredClone(alpha));
    await waitFor(() => expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-bg'));
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:loaded-ui');
    expect(within(settingsDialog()).getByTestId('input-settings-title')).toHaveValue('Beta');
  });
});
