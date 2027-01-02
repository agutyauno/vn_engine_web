// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { unzipSync, strFromU8 } from 'fflate';
import type { Project } from '@vn-engine/shared-types';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';

interface CapturedDownload {
  href: string;
  download: string;
  blob?: Blob;
}

const sampleProject: Project = {
  id: 'proj-export-flow-test',
  title: 'Export Flow Novel',
  version: 1,
  ownerId: 'user-export-flow',
  defaultLanguage: 'vi',
  updatedAt: 1715000000000,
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
      id: 'f-main',
      name: 'main.vns',
      content: 'scene start {\n  "Narrator" "Game has begun."\n}\n',
      order: 0,
      version: 1,
    },
  ],
};

describe('L3 Integration Tests: StudioWorkspacePage Export Flow', () => {
  let capturedDownloads: CapturedDownload[] = [];
  let blobStorage: Map<string, Blob> = new Map();
  let repo: IndexedDBProjectRepository;
  let fetchMock: ReturnType<typeof vi.fn<(input: RequestInfo | URL) => Promise<Response>>>;

  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

  /** Giả lập public/runtime/ của editor: manifest + các file của runtime player. */
  const serveRuntime = (manifest: unknown, files: Record<string, string>) => {
    fetchMock.mockImplementation(async input => {
      const url = urlOf(input);
      if (url.endsWith('/runtime/manifest.json')) {
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      for (const [path, body] of Object.entries(files)) {
        if (url.endsWith(`/runtime/${path}`)) return new Response(body, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
  };

  const exportWeb = () => {
    render(
      <StudioWorkspacePage
        projectId={sampleProject.id}
        repository={repo}
        initialProject={sampleProject}
      />,
    );
    fireEvent.click(screen.getByTestId('btn-header-export'));
    fireEvent.click(screen.getByTestId('export-target-web'));
    fireEvent.click(screen.getByTestId('btn-export-download'));
  };

  beforeEach(async () => {
    fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    capturedDownloads = [];
    blobStorage = new Map();

    // jsdom không có URL.createObjectURL/revokeObjectURL, nên gán trực tiếp thay vì spyOn.
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((obj: Blob | MediaSource) => {
        const mockUrl = `blob:test-download-${Math.random()}`;
        if (obj instanceof Blob) {
          blobStorage.set(mockUrl, obj);
        }
        return mockUrl;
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
      const matchingBlob = blobStorage.get(this.href);
      capturedDownloads.push({
        href: this.href,
        download: this.download,
        blob: matchingBlob,
      });
    });

    repo = new IndexedDBProjectRepository(`studio_export_zip_${Date.now()}_${Math.random()}`);
    await repo.updateProject(sampleProject);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('downloads a ZIP package ending with _web.zip with type application/zip when target is web', async () => {
    render(
      <StudioWorkspacePage
        projectId={sampleProject.id}
        repository={repo}
        initialProject={sampleProject}
      />,
    );

    // 1. Open Export Wizard modal from StudioHeader
    const exportBtn = screen.getByTestId('btn-header-export');
    fireEvent.click(exportBtn);

    expect(screen.getByTestId('modal-export-wizard')).toBeInTheDocument();

    // 2. Select Web target (default or explicit click)
    const webTargetOption = screen.getByTestId('export-target-web');
    fireEvent.click(webTargetOption);

    // 3. Trigger Download
    const downloadBtn = screen.getByTestId('btn-export-download');
    fireEvent.click(downloadBtn);

    // 4. Await download completion and assert file extension & mime type
    await waitFor(() => {
      expect(capturedDownloads.length).toBeGreaterThan(0);
    });

    const downloadEntry = capturedDownloads[capturedDownloads.length - 1];
    expect(downloadEntry).toBeDefined();
    if (!downloadEntry) throw new Error('Download entry missing');

    expect(downloadEntry.download.endsWith('_web.zip')).toBe(true);
    expect(downloadEntry.blob).toBeDefined();
    expect(downloadEntry.blob?.type).toBe('application/zip');
  });

  it('TC-12: downloads a _backup.zip with the project and no stale JSON backup', async () => {
    render(
      <StudioWorkspacePage
        projectId={sampleProject.id}
        repository={repo}
        initialProject={sampleProject}
      />,
    );

    fireEvent.click(screen.getByTestId('btn-header-export'));
    const card = screen.getByTestId('export-target-backup');
    expect(card).toHaveTextContent(/Project Backup \(\.zip\)/);
    fireEvent.click(card);
    fireEvent.click(screen.getByTestId('btn-export-download'));

    await waitFor(() => {
      expect(capturedDownloads.length).toBeGreaterThan(0);
    });

    const entry = capturedDownloads[capturedDownloads.length - 1];
    expect(entry?.download.endsWith('_backup.zip')).toBe(true);
    expect(entry?.blob?.type).toBe('application/zip');
    if (!entry?.blob) throw new Error('ZIP blob missing');
    const unzipped = unzipSync(new Uint8Array(await entry.blob.arrayBuffer()));
    const project = JSON.parse(strFromU8(unzipped['project.json'] ?? new Uint8Array())) as Project;
    expect(project.id).toBe(sampleProject.id);
    expect(project.files[0]?.content).toBe(sampleProject.files[0]?.content);
    expect(unzipped['manifest.json']).toBeDefined();
  });

  it('never downloads a _desktop.json file when the desktop card is clicked (TASK-EXP-DESKTOP)', async () => {
    render(
      <StudioWorkspacePage
        projectId={sampleProject.id}
        repository={repo}
        initialProject={sampleProject}
      />,
    );

    fireEvent.click(screen.getByTestId('btn-header-export'));
    fireEvent.click(screen.getByTestId('export-target-desktop'));
    fireEvent.click(screen.getByTestId('btn-export-download'));

    await waitFor(() => {
      expect(capturedDownloads.length).toBeGreaterThan(0);
    });

    expect(capturedDownloads.some(d => d.download.endsWith('_desktop.json'))).toBe(false);
    expect(capturedDownloads[capturedDownloads.length - 1]?.download.endsWith('_web.zip')).toBe(
      true,
    );
  });
  describe('runnable web package (TASK-EXP-WEBZIP W4)', () => {
    it('bundles the runtime player with the published marker and closes the wizard', async () => {
      serveRuntime(
        { formatVersion: 1, files: ['index.html', 'assets/index-abc.js'] },
        {
          'index.html': '<!DOCTYPE html><html><head><title>Player</title></head></html>',
          'assets/index-abc.js': 'console.log("player")',
        },
      );

      exportWeb();

      await waitFor(() => {
        expect(capturedDownloads.length).toBeGreaterThan(0);
      });
      const blob = capturedDownloads[capturedDownloads.length - 1]?.blob;
      if (!blob) throw new Error('ZIP blob missing');
      const unzipped = unzipSync(new Uint8Array(await blob.arrayBuffer()));
      expect(Object.keys(unzipped)).toEqual(
        expect.arrayContaining(['index.html', 'assets/index-abc.js', 'project.json', 'README.txt']),
      );
      expect(strFromU8(unzipped['index.html'] ?? new Uint8Array())).toContain(
        '<meta name="taleforge-mode" content="published">',
      );
      await waitFor(() => {
        expect(screen.queryByTestId('modal-export-wizard')).toBeNull();
      });
    });

    it('still downloads a game-only ZIP and explains it when no runtime is bundled', async () => {
      exportWeb();

      await waitFor(() => {
        expect(capturedDownloads.length).toBeGreaterThan(0);
      });
      const blob = capturedDownloads[capturedDownloads.length - 1]?.blob;
      if (!blob) throw new Error('ZIP blob missing');
      expect(Object.keys(unzipSync(new Uint8Array(await blob.arrayBuffer())))).toEqual([
        'project.json',
      ]);
      const notice = await screen.findByTestId('export-notice');
      expect(notice).toHaveTextContent(/runtime not bundled/i);
      expect(notice).toHaveTextContent(/pnpm build/);
    });

    it('shows an error and downloads nothing when the runtime manifest is unsafe', async () => {
      serveRuntime({ formatVersion: 1, files: ['index.html', '../evil.js'] }, {});

      exportWeb();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/runtime/i);
      expect(capturedDownloads).toHaveLength(0);
    });
  });

  describe('accented project titles (TASK-beginner-usability)', () => {
    const exportTitled = async (title: string, target: 'web' | 'backup') => {
      const project: Project = { ...sampleProject, title };
      await repo.updateProject(project);
      render(
        <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />,
      );
      fireEvent.click(screen.getByTestId('btn-header-export'));
      fireEvent.click(screen.getByTestId(`export-target-${target}`));
      fireEvent.click(screen.getByTestId('btn-export-download'));
      await waitFor(() => expect(capturedDownloads).toHaveLength(1));
      return capturedDownloads[0]?.download;
    };

    it.each(['NFC', 'NFD'] as const)(
      'TC-17: the web package of "Chuyến tàu cuối" (%s) is chuyen_tau_cuoi_web.zip',
      async form => {
        expect(await exportTitled('Chuyến tàu cuối'.normalize(form), 'web')).toBe(
          'chuyen_tau_cuoi_web.zip',
        );
      },
    );

    it.each(['NFC', 'NFD'] as const)(
      'TC-17: the Studio backup of "Chuyến tàu cuối" (%s) is chuyen_tau_cuoi_backup.zip',
      async form => {
        expect(await exportTitled('Chuyến tàu cuối'.normalize(form), 'backup')).toBe(
          'chuyen_tau_cuoi_backup.zip',
        );
      },
    );
  });

  describe('TC-15: export problems are shown to the author', () => {
    const missingAssetProject: Project = {
      ...sampleProject,
      assets: [
        {
          id: 'bg_lost',
          ext: 'png',
          category: 'background',
          storageUrl: '',
          sizeBytes: 10,
        },
      ],
    };

    it('keeps the wizard open and names assets left out of the web package', async () => {
      serveRuntime(
        { formatVersion: 1, files: ['index.html'] },
        { 'index.html': '<!DOCTYPE html><html><head></head></html>' },
      );
      await repo.updateProject(missingAssetProject);
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={missingAssetProject}
        />,
      );

      fireEvent.click(screen.getByTestId('btn-header-export'));
      fireEvent.click(screen.getByTestId('export-target-web'));
      fireEvent.click(screen.getByTestId('btn-export-download'));

      const notice = await screen.findByTestId('export-notice');
      expect(notice).toHaveTextContent('bg_lost');
      expect(notice).toHaveTextContent(/omitted/i);
      expect(screen.getByTestId('modal-export-wizard')).toBeInTheDocument();
      expect(capturedDownloads).toHaveLength(1);
    });

    it('shows an error and downloads nothing when the backup could not be restored', async () => {
      const untitled: Project = { ...sampleProject, title: '' };
      await repo.updateProject(untitled);
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={untitled}
        />,
      );

      fireEvent.click(screen.getByTestId('btn-header-export'));
      fireEvent.click(screen.getByTestId('export-target-backup'));
      fireEvent.click(screen.getByTestId('btn-export-download'));

      expect(await screen.findByRole('alert')).toHaveTextContent(/could not be restored/i);
      expect(capturedDownloads).toHaveLength(0);
    });
  });
});
