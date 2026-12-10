// @vitest-environment jsdom
// apps/editor/tests/project_hub_redesign.test.tsx
// TASK-editor-ui-redesign Pha 9 - TC-19 (AC-18, Hub) and TC-20 (AC-19, project card + cover image,
// 4.4 "Ảnh bìa", ProjectSummary.coverAssetId).
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { BACKUP_LIMITS } from '../src/core/services/projectBackup';
import {
  createFakeHubRepository,
  makeHubProject,
  openCardMenu,
  stubObjectUrls,
  type FakeHubRepository,
} from './hubTestHelpers';

let originalStorage: PropertyDescriptor | undefined;
let storageStubbed = false;

function stubNavigatorStorage(value: unknown): void {
  if (!storageStubbed) {
    originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    storageStubbed = true;
  }
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

function restoreNavigatorStorage(): void {
  if (storageStubbed) {
    if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage);
    else delete (navigator as unknown as Record<string, unknown>).storage;
  }
  originalStorage = undefined;
  storageStubbed = false;
}

function renderHub(repo: FakeHubRepository, onOpenProject = vi.fn()) {
  return render(<ProjectHubView repository={repo} onOpenProject={onOpenProject} />);
}

function threeProjects(): Project[] {
  // Deliberately shuffled by updatedAt.
  return [
    makeHubProject({ id: 'p-old', title: 'Moon Story', updatedAt: 1000 }),
    makeHubProject({ id: 'p-new', title: 'Sun Valley', updatedAt: 3000 }),
    makeHubProject({ id: 'p-mid', title: 'Moon River', updatedAt: 2000 }),
  ];
}

function cardIds(): string[] {
  return screen
    .getAllByTestId(/^card-project-/)
    .map(el => el.getAttribute('data-testid')!.replace('card-project-', ''));
}

let urls: ReturnType<typeof stubObjectUrls>;

beforeEach(() => {
  urls = stubObjectUrls();
});

afterEach(() => {
  cleanup();
  restoreNavigatorStorage();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// TC-19: Hub (AC-18)
// ---------------------------------------------------------------------------

describe('TC-19: Hub header, summary strip and states (AC-18)', () => {
  it('TC-19: header has the TaleForge brand, "Search projects...", "Import (.zip)" and "+ New Project"', async () => {
    renderHub(createFakeHubRepository(threeProjects()));
    await screen.findByText('Moon Story');

    const header = screen.getByRole('banner');
    expect(header.className).toMatch(/\bbg-tf-header\b/);
    expect(within(header).getByText('TaleForge')).toBeInTheDocument();
    expect(within(header).getByPlaceholderText('Search projects...')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Import (.zip)' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: '+ New Project' })).toBeInTheDocument();
  });

  it('TC-19: summary strip shows "Projects", "Showing 2 of 3 projects" when filtered, a progressbar and the "· Local" pill', async () => {
    const repo = createFakeHubRepository(threeProjects());
    vi.mocked(repo.getStorageUsage).mockResolvedValue({
      usedBytes: 80 * 1024 * 1024,
      quotaBytes: 100 * 1024 * 1024,
    });
    renderHub(repo);
    await screen.findByText('Moon Story');

    expect(screen.getByText('Projects')).toBeInTheDocument();
    expect(screen.getByText('Showing 3 of 3 projects')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search projects...'), {
      target: { value: 'moon' },
    });
    expect(screen.getByText('Showing 2 of 3 projects')).toBeInTheDocument();
    expect(cardIds()).toHaveLength(2);

    const meter = await screen.findByRole('progressbar');
    expect(Number(meter.getAttribute('aria-valuenow'))).toBeCloseTo(80, 0);
    expect(screen.getByText('80.0 MB / 100.0 MB · Local')).toBeInTheDocument();
  });

  it('TC-19: cards are sorted by updatedAt, newest first, even when the repository returns them shuffled', async () => {
    renderHub(createFakeHubRepository(threeProjects()));
    await screen.findByText('Moon Story');

    expect(cardIds()).toEqual(['p-new', 'p-mid', 'p-old']);
  });

  it('TC-19: shows "Loading projects..." while the list is loading', async () => {
    const repo = createFakeHubRepository([]);
    vi.mocked(repo.listProjects).mockReturnValue(new Promise(() => {}));
    renderHub(repo);

    expect(screen.getByText('Loading projects...')).toBeInTheDocument();
  });

  it('TC-19: empty Hub offers "+ Create First Project", which opens New Project', async () => {
    renderHub(createFakeHubRepository([]));

    expect(await screen.findByText('No projects found')).toBeInTheDocument();
    expect(
      screen.getByText('Get started by creating your very first visual novel project.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ Create First Project' }));

    expect(screen.getByTestId('modal-new-project')).toBeInTheDocument();
  });

  it('TC-19: no search match offers "Clear search", which empties the box and shows the cards again', async () => {
    renderHub(createFakeHubRepository(threeProjects()));
    await screen.findByText('Moon Story');
    const search = screen.getByPlaceholderText('Search projects...');

    fireEvent.change(search, { target: { value: 'zzz-nothing' } });

    expect(screen.getByText('No projects found')).toBeInTheDocument();
    expect(
      screen.getByText('No projects match your current search query. Try typing something else.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Create First Project' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

    expect(search).toHaveValue('');
    expect(cardIds()).toHaveLength(3);
    expect(screen.getByText('Showing 3 of 3 projects')).toBeInTheDocument();
  });

  it('TC-19: the import result banner has a "Dismiss" button that removes it', async () => {
    renderHub(createFakeHubRepository(threeProjects()));
    await screen.findByText('Moon Story');

    const tooLarge = new File(['x'], 'huge.zip', { type: 'application/zip' });
    Object.defineProperty(tooLarge, 'size', { value: BACKUP_LIMITS.maxArchiveBytes + 1 });
    fireEvent.change(screen.getByTestId('input-import-project'), {
      target: { files: [tooLarge] },
    });

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('The backup file is too large.');

    fireEvent.click(within(banner).getByRole('button', { name: /Dismiss/ }));

    expect(screen.queryByText('The backup file is too large.')).toBeNull();
  });

  it('TC-19: the persistent storage status line is still shown', async () => {
    stubNavigatorStorage({
      persisted: vi.fn().mockResolvedValue(false),
      persist: vi.fn().mockResolvedValue(true),
      estimate: vi.fn().mockResolvedValue({ usage: 1024, quota: 1000000 }),
    });
    renderHub(createFakeHubRepository(threeProjects()));

    const status = await screen.findByTestId('hub-persistence-status');
    expect(status).toHaveTextContent('Persistent storage: off');
  });
});

// ---------------------------------------------------------------------------
// TC-20: project card (AC-19)
// ---------------------------------------------------------------------------

describe('TC-20: project card menu and cover image (AC-19)', () => {
  it('TC-20: card menu lists the 4 items in order with a separator before the danger "Delete Project"', async () => {
    renderHub(createFakeHubRepository([makeHubProject()]));
    await screen.findByText('Alpha');

    const menu = openCardMenu('Alpha');
    const entries = Array.from(
      menu.querySelectorAll('[role="menuitem"], [role="separator"], hr'),
    ).map(el => (el.getAttribute('role') === 'menuitem' ? (el.textContent ?? '').trim() : '---'));
    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatch(/^Project Settings/);
    expect(entries.slice(1)).toEqual([
      'Duplicate Project',
      'Back up project',
      '---',
      'Delete Project',
    ]);

    const deleteItem = within(menu)
      .getAllByRole('menuitem')
      .find(el => (el.textContent ?? '').trim() === 'Delete Project')!;
    expect(deleteItem.className).toMatch(/danger/);
  });

  it('TC-20: coverAssetId with a readable blob renders an <img> with the object URL', async () => {
    const repo = createFakeHubRepository([makeHubProject()], { 'proj-alpha': 'bg_title' });
    vi.mocked(repo.getAssetBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    renderHub(repo);
    const card = await screen.findByTestId('card-project-proj-alpha');

    await waitFor(() => {
      expect(card.querySelector('img')).not.toBeNull();
    });
    expect(repo.getAssetBlob).toHaveBeenCalledWith('proj-alpha', 'bg_title');
    expect(urls.createObjectURL).toHaveBeenCalledTimes(1);
    expect(card.querySelector('img')).toHaveAttribute('src', 'blob:cover-1');
  });

  it('TC-20: a null blob shows the placeholder instead of an image', async () => {
    const repo = createFakeHubRepository([makeHubProject()], { 'proj-alpha': 'bg_title' });
    vi.mocked(repo.getAssetBlob).mockResolvedValue(null);
    renderHub(repo);
    const card = await screen.findByTestId('card-project-proj-alpha');

    await waitFor(() => expect(repo.getAssetBlob).toHaveBeenCalledWith('proj-alpha', 'bg_title'));
    await new Promise(r => setTimeout(r, 20));
    expect(card.querySelector('img')).toBeNull();
    const placeholder = within(card).getByTestId('project-cover-placeholder');
    expect(placeholder.className).toContain('bg-tf-sidetab');
    expect(placeholder.getAttribute('style')).toBeNull();
    expect(urls.createObjectURL).not.toHaveBeenCalled();
  });

  it('TC-20: no coverAssetId shows the placeholder and reads no blob', async () => {
    const repo = createFakeHubRepository([makeHubProject()]);
    renderHub(repo);
    const card = await screen.findByTestId('card-project-proj-alpha');

    await new Promise(r => setTimeout(r, 20));
    expect(card.querySelector('img')).toBeNull();
    const placeholder = within(card).getByTestId('project-cover-placeholder');
    expect(placeholder.className).toContain('bg-tf-sidetab');
    expect(placeholder.getAttribute('style')).toBeNull();
    expect(repo.getAssetBlob).not.toHaveBeenCalled();
  });

  it('TC-20: unmounting the Hub revokes the cover object URL', async () => {
    const repo = createFakeHubRepository([makeHubProject()], { 'proj-alpha': 'bg_title' });
    vi.mocked(repo.getAssetBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const { unmount } = renderHub(repo);
    const card = await screen.findByTestId('card-project-proj-alpha');
    await waitFor(() => expect(card.querySelector('img')).not.toBeNull());
    expect(urls.revokeObjectURL).not.toHaveBeenCalledWith('blob:cover-1');

    unmount();

    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:cover-1');
  });
});

describe('TC-20: IndexedDBProjectRepository.listProjects fills coverAssetId (AC-19, 4.4)', () => {
  let repo: IndexedDBProjectRepository;

  beforeEach(() => {
    repo = new IndexedDBProjectRepository(`hub-cover-${Date.now()}-${Math.random()}`);
  });

  afterEach(async () => {
    await repo.close();
  });

  const displaySettings = {
    width: 1920,
    height: 1080,
    orientation: 'landscape' as const,
    lockAspectRatio: true,
  };

  const assets: AssetRef[] = [
    { id: 'bg_title', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 3 },
    { id: 'ui_frame', category: 'ui', ext: 'png', storageUrl: '', sizeBytes: 3 },
  ];

  async function makeStored(title: string, backgroundAssetId?: string): Promise<string> {
    const created = await repo.createProject({ title, displaySettings });
    await repo.updateProject({
      ...created,
      assets,
      ...(backgroundAssetId !== undefined ? { titleSettings: { backgroundAssetId } } : {}),
    });
    return created.id;
  }

  it('TC-20: sets coverAssetId when backgroundAssetId points at a background asset; not for ui, missing or unset', async () => {
    const bgId = await makeStored('Background Cover', 'bg_title');
    const uiId = await makeStored('UI Cover', 'ui_frame');
    const missingId = await makeStored('Missing Cover', 'no_such_asset');
    const unsetId = await makeStored('No Cover');

    const summaries = await repo.listProjects();
    const byId = new Map(summaries.map(s => [s.id, s]));

    expect(byId.get(bgId)?.coverAssetId).toBe('bg_title');
    expect(byId.get(uiId)?.coverAssetId).toBeUndefined();
    expect(byId.get(missingId)?.coverAssetId).toBeUndefined();
    expect(byId.get(unsetId)?.coverAssetId).toBeUndefined();
  });
});
