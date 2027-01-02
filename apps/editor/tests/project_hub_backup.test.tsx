// @vitest-environment jsdom
// TASK-BACKUP B3: sao lưu từ thẻ project và nhập file sao lưu ở Hub.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import 'fake-indexeddb/auto';
import type { AssetRef } from '@vn-engine/shared-types';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { Blob as NodeBlob } from 'node:buffer';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import { openCardMenu } from './hubTestHelpers';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  buildProjectBackup,
} from '../src/core/services/projectBackup';

const displaySettings = {
  width: 1920,
  height: 1080,
  orientation: 'landscape' as const,
  lockAspectRatio: true,
};

describe('TC-11: Project Hub backup and import', () => {
  let repo: IndexedDBProjectRepository;
  let downloads: Array<{ name: string; blob: Blob | undefined }>;

  beforeEach(() => {
    // fake-indexeddb dùng structuredClone của Node: Blob của jsdom bị chép thành object rỗng,
    // nên test này dùng Blob của Node (trình duyệt thật lưu Blob bình thường).
    vi.stubGlobal('Blob', NodeBlob);
    repo = new IndexedDBProjectRepository(`hub-backup-${Date.now()}-${Math.random()}`);
    downloads = [];
    const blobs = new Map<string, Blob>();
    // jsdom không có URL.createObjectURL/revokeObjectURL
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => {
        const url = `blob:hub-${Math.random()}`;
        blobs.set(url, blob);
        return url;
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push({ name: this.download, blob: blobs.get(this.href) });
    });
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await repo.close();
  });

  const makeProject = async (title: string) => {
    const project = await repo.createProject({ title, displaySettings });
    const asset: AssetRef = {
      id: 'bg_room',
      category: 'background',
      ext: 'png',
      storageUrl: '',
      sizeBytes: 3,
    };
    await repo.updateProject({ ...project, assets: [asset] });
    await repo.saveAssetBlob(project.id, 'bg_room', new Blob(['ABC'], { type: 'image/png' }));
    return project;
  };

  const backupFile = async (title: string, name = 'story_backup.zip') => {
    const project = await makeProject(title);
    const stored = await repo.getProject(project.id);
    if (!stored) throw new Error('missing project');
    const { zip } = await buildProjectBackup({
      project: stored,
      getAssetBlob: id => repo.getAssetBlob(project.id, id),
    });
    return new File([new Uint8Array(zip)], name, { type: 'application/zip' });
  };

  const renderHub = () => render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

  // TC-28 (AC-19): "Back up project" moved into the card's "More actions" menu.
  const openBackupItem = async (projectId: string, title: string) => {
    await screen.findByTestId(`card-project-${projectId}`);
    const menu = openCardMenu(title);
    return within(menu).getByRole('menuitem', { name: 'Back up project' });
  };

  const chooseFile = (file: File) => {
    fireEvent.change(screen.getByTestId('input-import-project'), { target: { files: [file] } });
  };

  it('downloads a backup ZIP from the project card', async () => {
    const project = await makeProject('My Story');
    renderHub();

    const button = await openBackupItem(project.id, 'My Story');
    expect(button).toHaveAccessibleName('Back up project');
    fireEvent.click(button);

    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]?.name).toBe('my_story_backup.zip');
    const blob = downloads[0]?.blob;
    if (!blob) throw new Error('missing blob');
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['manifest.json', 'project.json']));
    expect(Object.keys(entries).some(k => k.startsWith('assets/'))).toBe(true);
  });

  describe('accented project titles (TASK-beginner-usability)', () => {
    it.each(['NFC', 'NFD'] as const)(
      'TC-17: the Hub backup of "Chuyến tàu cuối" (%s) is chuyen_tau_cuoi_backup.zip',
      async form => {
        const title = 'Chuyến tàu cuối'.normalize(form);
        const project = await makeProject(title);
        renderHub();

        fireEvent.click(await openBackupItem(project.id, title));

        await waitFor(() => expect(downloads).toHaveLength(1));
        expect(downloads[0]?.name).toBe('chuyen_tau_cuoi_backup.zip');
      },
    );
  });

  it('imports a backup as a new project and refreshes the list', async () => {
    const file = await backupFile('Imported Story');
    renderHub();
    await screen.findByTestId('projects-grid');
    // TC-28 (AC-18): button label is "Import (.zip)"
    expect(screen.getByTestId('btn-import-project')).toHaveTextContent('Import (.zip)');

    chooseFile(file);

    await screen.findByText('Imported Story (imported)');
    const all = await repo.listProjects();
    expect(all).toHaveLength(2);
    const imported = all.find(p => p.title === 'Imported Story (imported)');
    const blob = await repo.getAssetBlob(imported?.id ?? '', 'bg_room');
    expect(await blob?.text()).toBe('ABC');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/imported/i);
  });

  it('shows an error and changes nothing for an invalid file', async () => {
    await makeProject('Existing');
    renderHub();
    await screen.findByTestId('projects-grid');

    chooseFile(new File(['not a zip'], 'broken.zip', { type: 'application/zip' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/not a valid TaleForge backup/i);
    expect(await repo.listProjects()).toHaveLength(1);
  });

  it('shows an error when the browser storage rejects the import', async () => {
    const file = await backupFile('Quota Story');
    vi.spyOn(repo, 'createProjectWithAssets').mockRejectedValue(new Error('Quota exceeded'));
    renderHub();
    await screen.findByTestId('projects-grid');

    chooseFile(file);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Quota exceeded/);
    expect(await repo.listProjects()).toHaveLength(1);
  });

  it('TC-37: rejects a backup with legacy assets, shows the legacy message and creates nothing', async () => {
    await makeProject('Existing');
    // Bản sao lưu hợp lệ về cấu trúc nhưng asset theo kiểu cũ (name/type, thiếu category và ext)
    const manifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: 1000,
      assets: [],
    };
    const legacyProject = {
      id: 'old-project',
      title: 'Legacy Story',
      version: 1,
      ownerId: 'local-author',
      defaultLanguage: 'en',
      updatedAt: 1000,
      files: [{ id: 'f1', name: 'main.vns', content: 'scene start {}', order: 0, version: 1 }],
      variables: [],
      assets: [{ id: 'bg_room', name: 'room.png', type: 'image', storageUrl: '', sizeBytes: 3 }],
      uiScreens: [],
      customScripts: [],
    };
    const zip = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'project.json': strToU8(JSON.stringify(legacyProject)),
    });
    renderHub();
    await screen.findByTestId('projects-grid');

    chooseFile(new File([new Uint8Array(zip)], 'legacy_backup.zip', { type: 'application/zip' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('outdated asset format');
    const all = await repo.listProjects();
    expect(all).toHaveLength(1);
    expect(all.some(p => p.title.startsWith('Legacy Story'))).toBe(false);
  });

  it('TC-15: downloads nothing from the card when the backup could not be restored', async () => {
    const project = await makeProject('Will be blank');
    const stored = await repo.getProject(project.id);
    if (!stored) throw new Error('missing project');
    await repo.updateProject({ ...stored, title: '' });
    renderHub();

    // Title was blanked in storage; the card's "More actions" label uses the stored title.
    fireEvent.click(await openBackupItem(project.id, ''));

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be restored/i);
    expect(downloads).toHaveLength(0);
  });
});
