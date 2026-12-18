// @vitest-environment jsdom
// apps/editor/tests/asset_cleanup_unused.test.tsx
// TASK-asset-identity Pha D2b - TC-35 (AC-31, AC-12): dọn asset Unused.
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';

const DEFAULT_FILTER = {
  query: '',
  category: 'all',
  unusedOnly: false,
  sort: 'name_asc',
} as const;

const DIALOG_NAME = 'Clean up unused assets';
const STALE_TITLE = 'Fix syntax errors to refresh asset usage';

function lib(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 10_000 };
}

const libraryAssets: AssetRef[] = [
  lib('bg_school', 'background'),
  lib('bg_park', 'background'),
  lib('alice', 'sprite'),
  lib('alice.happy', 'sprite'),
  lib('alice.sad', 'sprite'),
  lib('bob.happy', 'sprite'),
  lib('logo_main', 'ui'),
  lib('theme_opening', 'bgm', 'mp3'),
  lib('click', 'sfx', 'wav'),
];

/** Theo id tăng dần; `ghost` không có trong project nên không được tính. */
const UNUSED_IN_PROJECT = ['alice.sad', 'bg_park', 'bob.happy', 'theme_opening'];

function makeProject(assets: AssetRef[] = libraryAssets): Project {
  return {
    id: 'proj-cleanup-ui',
    title: 'Cleanup Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [{ id: 'f1', name: 'main.vns', order: 0, version: 1, content: '"Hello"\n' }],
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
    // logo_main chỉ dùng ở màn tiêu đề nên không thuộc Unused (AC-12).
    titleSettings: { logoAssetId: 'logo_main' },
  };
}

function ref(assetId: string, kind: AssetReference['kind'], line: number): AssetReference {
  return { assetId, kind, loc: { fileId: 'f1', line, col: 1 } };
}

function makeUsage(unused: string[] = [...UNUSED_IN_PROJECT, 'ghost']): AssetUsageIndex {
  const resolvedById = new Map<string, AssetReference[]>([
    ['bg_school', [ref('bg_school', 'background', 1)]],
    ['alice', [ref('alice', 'sprite', 2)]],
    ['alice.happy', [ref('alice.happy', 'sprite', 3)]],
    ['click', [ref('click', 'play-sound', 4)]],
  ]);
  return {
    exactById: new Map(resolvedById),
    resolvedById,
    bySprite: new Map(),
    unused: new Set(unused),
  };
}

interface PaneOptions {
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  onDeleteAssets?: (ids: string[]) => void | Promise<void>;
}

function renderPane(options: PaneOptions = {}) {
  const assetUsage = 'assetUsage' in options ? options.assetUsage : makeUsage();
  return render(
    <AssetLibraryPane
      project={options.project ?? makeProject()}
      assetUsage={assetUsage}
      assetUsageStale={options.assetUsageStale ?? false}
      onAddAsset={vi.fn()}
      onUpdateAsset={vi.fn()}
      onDeleteAsset={vi.fn()}
      onDeleteSprite={vi.fn()}
      onDeleteAssets={options.onDeleteAssets ?? vi.fn()}
      onChangeAssetsCategory={vi.fn()}
    />,
  );
}

function enableUnusedFilter(): void {
  useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER, unusedOnly: true } });
}

function openCleanupDialog(scope: HTMLElement = document.body): HTMLElement {
  const btn = within(scope).getByTestId('btn-cleanup-unused');
  expect(btn).toBeEnabled();
  fireEvent.click(btn);
  return screen.getByRole('dialog', { name: DIALOG_NAME });
}

function openGallery(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Expand asset gallery' }));
  return screen.getByRole('dialog', { name: 'Expanded Asset Studio' });
}

beforeEach(() => {
  useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
});

describe('TC-35: Clean up unused (AC-31)', () => {
  it('TC-35: the cleanup row is hidden while the Unused filter is off', () => {
    renderPane();

    expect(screen.queryByTestId('unused-cleanup-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('btn-cleanup-unused')).not.toBeInTheDocument();
  });

  it('TC-35: turning on the Unused filter in the filter menu shows "<N> unused" and the cleanup button', () => {
    renderPane();

    fireEvent.click(screen.getByTestId('select-asset-category-filter'));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Unused only' }));

    const row = screen.getByTestId('unused-cleanup-row');
    // N chỉ đếm asset có trong project (không đếm `ghost`).
    expect(row).toHaveTextContent('4 unused');
    const btn = within(row).getByTestId('btn-cleanup-unused');
    expect(btn).toHaveTextContent(/Clean up unused/);
    expect(btn).toBeEnabled();
  });

  it('TC-35: the cleanup row appears when the store filter already has unusedOnly', () => {
    enableUnusedFilter();
    renderPane();

    expect(screen.getByTestId('unused-cleanup-row')).toHaveTextContent('4 unused');
    expect(screen.getByTestId('btn-cleanup-unused')).toBeInTheDocument();
  });

  it('TC-35: a single unused asset reads "1 unused"', () => {
    enableUnusedFilter();
    renderPane({ assetUsage: makeUsage(['bg_park']) });

    expect(screen.getByTestId('unused-cleanup-row')).toHaveTextContent('1 unused');
  });

  it('TC-35: the dialog lists exactly the unused assets by ascending id, all checked, without the title screen asset', () => {
    enableUnusedFilter();
    renderPane();

    const dialog = openCleanupDialog();

    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes).toHaveLength(UNUSED_IN_PROJECT.length);
    expect(boxes).toEqual(
      UNUSED_IN_PROJECT.map(id => within(dialog).getByRole('checkbox', { name: id })),
    );
    for (const box of boxes) expect(box).toBeChecked();

    expect(within(dialog).queryByRole('checkbox', { name: 'logo_main' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'ghost' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'bg_school' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'alice.happy' })).not.toBeInTheDocument();

    expect(dialog).toHaveTextContent('4 of 4 selected');
    expect(within(dialog).getByRole('button', { name: 'Delete 4 assets' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('TC-35: unchecking an asset updates the count and confirm deletes only the checked ids, then closes', () => {
    const onDeleteAssets = vi.fn();
    enableUnusedFilter();
    renderPane({ onDeleteAssets });

    const dialog = openCleanupDialog();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'bg_park' }));

    expect(within(dialog).getByRole('checkbox', { name: 'bg_park' })).not.toBeChecked();
    expect(dialog).toHaveTextContent('3 of 4 selected');
    expect(
      within(dialog).queryByRole('button', { name: 'Delete 4 assets' }),
    ).not.toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Delete 3 assets' });
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);

    expect(onDeleteAssets).toHaveBeenCalledTimes(1);
    const firstCall = onDeleteAssets.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect([...(firstCall![0] as string[])].sort()).toEqual([
      'alice.sad',
      'bob.happy',
      'theme_opening',
    ]);
    expect(screen.queryByRole('dialog', { name: DIALOG_NAME })).not.toBeInTheDocument();
  });

  it('TC-35: leaving one asset checked uses the singular "Delete 1 asset"', () => {
    enableUnusedFilter();
    renderPane();

    const dialog = openCleanupDialog();
    for (const id of ['alice.sad', 'bg_park', 'bob.happy']) {
      fireEvent.click(within(dialog).getByRole('checkbox', { name: id }));
    }

    expect(dialog).toHaveTextContent('1 of 4 selected');
    expect(within(dialog).getByRole('button', { name: 'Delete 1 asset' })).toBeEnabled();
  });

  it('TC-35: unchecking every asset disables the delete button', () => {
    const onDeleteAssets = vi.fn();
    enableUnusedFilter();
    renderPane({ onDeleteAssets });

    const dialog = openCleanupDialog();
    for (const id of UNUSED_IN_PROJECT) {
      fireEvent.click(within(dialog).getByRole('checkbox', { name: id }));
    }

    expect(dialog).toHaveTextContent('0 of 4 selected');
    const confirm = within(dialog).getByRole('button', { name: /^Delete 0 assets?$/ });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(onDeleteAssets).not.toHaveBeenCalled();
  });

  it('TC-35: Cancel closes the dialog without deleting anything', () => {
    const onDeleteAssets = vi.fn();
    enableUnusedFilter();
    renderPane({ onDeleteAssets });

    const dialog = openCleanupDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(onDeleteAssets).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: DIALOG_NAME })).not.toBeInTheDocument();
  });

  it('TC-35: the cleanup button is disabled while the usage index is stale', () => {
    const onDeleteAssets = vi.fn();
    enableUnusedFilter();
    renderPane({ assetUsageStale: true, onDeleteAssets });

    const btn = screen.getByTestId('btn-cleanup-unused');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', STALE_TITLE);
    fireEvent.click(btn);
    expect(screen.queryByRole('dialog', { name: DIALOG_NAME })).not.toBeInTheDocument();
    expect(onDeleteAssets).not.toHaveBeenCalled();
  });

  it('TC-35: the cleanup button is disabled with "No unused assets" when nothing is unused', () => {
    enableUnusedFilter();
    renderPane({ assetUsage: makeUsage([]) });

    expect(screen.getByTestId('unused-cleanup-row')).toHaveTextContent('0 unused');
    const btn = screen.getByTestId('btn-cleanup-unused');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'No unused assets');
  });

  it('TC-35: the gallery has its own cleanup button; Escape closes the dialog but keeps the gallery open', () => {
    const onDeleteAssets = vi.fn();
    enableUnusedFilter();
    renderPane({ onDeleteAssets });

    const gallery = openGallery();
    const dialog = openCleanupDialog(gallery);
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(UNUSED_IN_PROJECT.length);

    // Sự kiện bắt đầu trong dialog và nổi lên như khi người dùng gõ phím thật.
    fireEvent.keyDown(within(dialog).getByRole('checkbox', { name: 'bg_park' }), {
      key: 'Escape',
    });

    expect(screen.queryByRole('dialog', { name: DIALOG_NAME })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Expanded Asset Studio' })).toBeInTheDocument();
    expect(onDeleteAssets).not.toHaveBeenCalled();
  });

  it('TC-35: the gallery cleanup button is disabled while the usage index is stale', () => {
    enableUnusedFilter();
    renderPane({ assetUsageStale: true });

    const gallery = openGallery();
    const btn = within(gallery).getByTestId('btn-cleanup-unused');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', STALE_TITLE);
  });
});
