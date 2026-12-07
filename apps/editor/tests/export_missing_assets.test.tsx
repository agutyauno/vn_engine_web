// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { CompilerService } from '../src/core/services/compilerService';

interface CapturedDownload {
  href: string;
  download: string;
  blob?: Blob;
}

const asset = (id: string, category: AssetRef['category']): AssetRef => ({
  id,
  category,
  ext: 'png',
  storageUrl: '',
  sizeBytes: 10,
});

// Dòng 2: background bg_missing; dòng 3: show alice.happy; dòng 5: background bg_missing (dùng lại).
const MISSING_SCRIPT = [
  'scene start {',
  '  background bg_missing',
  '  show alice.happy',
  '  "Narrator" "Hello."',
  '  background bg_missing',
  '}',
  '',
].join('\n');

const makeProject = (content: string, assets: AssetRef[]): Project => ({
  id: 'proj-export-missing-test',
  title: 'Missing Asset Novel',
  version: 1,
  ownerId: 'user-export-missing',
  defaultLanguage: 'vi',
  updatedAt: 1715000000000,
  assets,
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
      content,
      order: 0,
      version: 1,
    },
  ],
});

const SLUG = 'missing_asset_novel';

describe('TC-42: export warns about missing assets before generating the web package', () => {
  let capturedDownloads: CapturedDownload[] = [];
  let blobStorage: Map<string, Blob> = new Map();
  let repo: IndexedDBProjectRepository;
  let fetchMock: ReturnType<typeof vi.fn<(input: RequestInfo | URL) => Promise<Response>>>;

  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

  const runtimeFetches = () =>
    fetchMock.mock.calls.filter(([input]) => urlOf(input).includes('/runtime/'));

  const renderPage = async (project: Project) => {
    await repo.updateProject(project);
    render(
      <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />,
    );
  };

  const clickGenerateWeb = () => {
    fireEvent.click(screen.getByTestId('btn-header-export'));
    fireEvent.click(screen.getByTestId('export-target-web'));
    fireEvent.click(screen.getByTestId('btn-export-download'));
  };

  /** Số lần compile cho export (export luôn gọi với forceSync: true). */
  const exportCompileCount = (spy: { mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> } }) =>
    spy.mock.calls.filter(call => {
      const options = call[1] as { forceSync?: boolean } | undefined;
      return options?.forceSync === true;
    }).length;

  beforeEach(async () => {
    fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    capturedDownloads = [];
    blobStorage = new Map();

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((obj: Blob | MediaSource) => {
        const mockUrl = `blob:test-download-${Math.random()}`;
        if (obj instanceof Blob) blobStorage.set(mockUrl, obj);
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
      capturedDownloads.push({
        href: this.href,
        download: this.download,
        blob: blobStorage.get(this.href),
      });
    });

    repo = new IndexedDBProjectRepository(`studio_export_missing_${Date.now()}_${Math.random()}`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('TC-42: shows the warning listing each use (id, file name, line) and exports nothing yet', async () => {
    await renderPage(makeProject(MISSING_SCRIPT, []));
    clickGenerateWeb();

    const warning = await screen.findByTestId('export-missing-assets');
    expect(warning).toHaveTextContent(/2 missing assets/i);

    const rows = within(warning).getAllByTestId('export-missing-asset-row');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toHaveTextContent('main.vns');
      expect(row).not.toHaveTextContent('f-main');
    }
    const rowTexts = rows.map(row => row.textContent ?? '');
    expect(rowTexts.some(t => t.includes('bg_missing') && /line 2\b/.test(t))).toBe(true);
    expect(rowTexts.some(t => t.includes('alice.happy') && /line 3\b/.test(t))).toBe(true);
    expect(rowTexts.some(t => t.includes('bg_missing') && /line 5\b/.test(t))).toBe(true);

    expect(screen.getByTestId('btn-export-missing-cancel')).toBeInTheDocument();
    expect(screen.getByTestId('btn-export-anyway')).toBeInTheDocument();
    expect(capturedDownloads).toHaveLength(0);
    expect(runtimeFetches()).toHaveLength(0);
  });

  it('TC-42: Cancel hides the warning, keeps the wizard open on the format step, downloads nothing', async () => {
    await renderPage(makeProject(MISSING_SCRIPT, []));
    clickGenerateWeb();

    await screen.findByTestId('export-missing-assets');
    fireEvent.click(screen.getByTestId('btn-export-missing-cancel'));

    await waitFor(() => {
      expect(screen.queryByTestId('export-missing-assets')).toBeNull();
    });
    expect(screen.getByTestId('modal-export-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('export-target-web')).toBeInTheDocument();
    expect(screen.getByTestId('btn-export-download')).toBeInTheDocument();
    expect(capturedDownloads).toHaveLength(0);
    expect(runtimeFetches()).toHaveLength(0);
  });

  it('TC-42: Export Anyway downloads exactly one web ZIP without compiling again', async () => {
    const compileSpy = vi.spyOn(CompilerService.prototype, 'compile');
    await renderPage(makeProject(MISSING_SCRIPT, []));
    clickGenerateWeb();

    await screen.findByTestId('export-missing-assets');
    const compilesBeforeConfirm = exportCompileCount(compileSpy);
    expect(compilesBeforeConfirm).toBe(1);

    fireEvent.click(screen.getByTestId('btn-export-anyway'));

    await waitFor(() => {
      expect(capturedDownloads).toHaveLength(1);
    });
    expect(capturedDownloads[0]?.download).toBe(`${SLUG}_web.zip`);
    expect(capturedDownloads[0]?.blob?.type).toBe('application/zip');
    expect(exportCompileCount(compileSpy)).toBe(compilesBeforeConfirm);
    expect(screen.queryByTestId('export-missing-assets')).toBeNull();
  });

  it('TC-42: exports right away without a warning when every asset exists', async () => {
    await renderPage(
      makeProject(MISSING_SCRIPT, [
        asset('bg_missing', 'background'),
        asset('alice.happy', 'sprite'),
      ]),
    );
    clickGenerateWeb();

    await waitFor(() => {
      expect(capturedDownloads).toHaveLength(1);
    });
    expect(capturedDownloads[0]?.download).toBe(`${SLUG}_web.zip`);
    expect(screen.queryByTestId('export-missing-assets')).toBeNull();
  });

  it('TC-42: E_ASSET_WRONG_CATEGORY still blocks export with an error and no warning', async () => {
    const script = ['scene start {', '  background alice', '  "Narrator" "Hello."', '}', ''].join(
      '\n',
    );
    await renderPage(makeProject(script, [asset('alice', 'sprite')]));
    clickGenerateWeb();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('alice');
    expect(screen.queryByTestId('export-missing-assets')).toBeNull();
    expect(capturedDownloads).toHaveLength(0);
    expect(runtimeFetches()).toHaveLength(0);
  });

  it('TC-42: closing the wizard on the warning clears it when the wizard is reopened', async () => {
    await renderPage(makeProject(MISSING_SCRIPT, []));
    clickGenerateWeb();

    await screen.findByTestId('export-missing-assets');
    fireEvent.click(screen.getByTestId('btn-close-export'));
    await waitFor(() => {
      expect(screen.queryByTestId('modal-export-wizard')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('btn-header-export'));
    expect(screen.getByTestId('modal-export-wizard')).toBeInTheDocument();
    expect(screen.queryByTestId('export-missing-assets')).toBeNull();
    expect(screen.getByTestId('export-target-web')).toBeInTheDocument();
    expect(capturedDownloads).toHaveLength(0);
  });
});
