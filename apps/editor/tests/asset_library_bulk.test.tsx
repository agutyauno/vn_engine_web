// @vitest-environment jsdom
// apps/editor/tests/asset_library_bulk.test.tsx
// TASK-asset-identity Pha D2a - TC-34, TC-34b (AC-30): chọn nhiều trong thư viện asset.
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type {
  AssetCategory,
  AssetRef,
  Project,
  ProjectTitleSettings,
} from '@vn-engine/shared-types';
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
  lib('btn_start', 'ui'),
  lib('theme_opening', 'bgm', 'mp3'),
  lib('click', 'sfx', 'wav'),
];

function makeProject(
  assets: AssetRef[] = libraryAssets,
  titleSettings?: ProjectTitleSettings,
): Project {
  return {
    id: 'proj-bulk-ui',
    title: 'Bulk Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [{ id: 'f1', name: 'main.vns', order: 0, version: 1, content: '"Hello"\n' }],
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
    ...(titleSettings ? { titleSettings } : {}),
  };
}

function ref(assetId: string, line: number): AssetReference {
  return { assetId, kind: 'background', loc: { fileId: 'f1', line, col: 1 } };
}

/** bg_school có 2 tham chiếu, alice.happy có 1 (khoá theo resolvedById). */
function makeUsage(): AssetUsageIndex {
  const resolvedById = new Map<string, AssetReference[]>([
    ['bg_school', [ref('bg_school', 1), ref('bg_school', 4)]],
    [
      'alice.happy',
      [{ assetId: 'alice.happy', kind: 'sprite', loc: { fileId: 'f1', line: 2, col: 6 } }],
    ],
  ]);
  return {
    exactById: new Map(resolvedById),
    resolvedById,
    bySprite: new Map(),
    unused: new Set(
      libraryAssets.map(a => a.id).filter(id => !resolvedById.has(id) && id !== 'btn_start'),
    ),
  };
}

interface PaneOptions {
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
  onDeleteAssets?: (ids: string[]) => void | Promise<void>;
  onChangeAssetsCategory?: (ids: string[], category: AssetCategory) => void | Promise<void>;
}

function buildPane(options: PaneOptions = {}) {
  const assetUsage = 'assetUsage' in options ? options.assetUsage : makeUsage();
  return (
    <AssetLibraryPane
      project={options.project ?? makeProject()}
      assetUsage={assetUsage}
      assetUsageStale={false}
      onAddAsset={vi.fn()}
      onUpdateAsset={vi.fn()}
      onDeleteAsset={vi.fn()}
      onDeleteSprite={vi.fn()}
      onDeleteAssets={options.onDeleteAssets ?? vi.fn()}
      onChangeAssetsCategory={options.onChangeAssetsCategory ?? vi.fn()}
    />
  );
}

function renderPane(options: PaneOptions = {}) {
  return render(buildPane(options));
}

function enterSelectMode(scope: HTMLElement = document.body): void {
  const btn = within(scope).getByTestId('btn-select-assets');
  expect(btn).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(btn);
  expect(btn).toHaveAttribute('aria-pressed', 'true');
}

function checkbox(name: string, scope: HTMLElement = document.body): HTMLElement {
  return within(scope).getByRole('checkbox', { name });
}

function toggle(name: string, scope: HTMLElement = document.body): void {
  fireEvent.click(checkbox(name, scope));
}

function bulkBar(scope: HTMLElement = document.body): HTMLElement {
  return within(scope).getByTestId('asset-bulk-bar');
}

function isChecked(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement) return el.checked;
  return el.getAttribute('aria-checked') === 'true';
}

function isMixed(el: HTMLElement): boolean {
  if (el.getAttribute('aria-checked') === 'mixed') return true;
  return el instanceof HTMLInputElement && el.indeterminate;
}

function openGallery(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Expand asset gallery' }));
  return screen.getByRole('dialog', { name: 'Expanded Asset Studio' });
}

beforeEach(() => {
  useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
});

// ==========================================================================
// TC-34: Delete selected liệt kê asset đang dùng; Change category chỉ trong cùng nhóm.
// ==========================================================================
describe('TC-34: multi-select bulk actions (AC-30)', () => {
  it('TC-34: the Select toggle shows the bulk bar with the selected count', () => {
    renderPane();

    expect(screen.queryByTestId('asset-bulk-bar')).not.toBeInTheDocument();
    enterSelectMode();
    expect(bulkBar()).toHaveTextContent('0 selected');

    toggle('Select bg_school');
    toggle('Select btn_start');
    toggle('Select alice.happy');

    expect(bulkBar()).toHaveTextContent('3 selected');
    expect(within(bulkBar()).getByTestId('btn-bulk-delete')).toBeEnabled();
    expect(within(bulkBar()).getByTestId('btn-bulk-category')).toBeEnabled();
  });

  it('TC-34: Delete selected lists the assets in use with reference counts and title screen roles', () => {
    renderPane({ project: makeProject(libraryAssets, { logoAssetId: 'btn_start' }) });
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select bg_park');
    toggle('Select btn_start');
    toggle('Select alice.happy');

    fireEvent.click(screen.getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 4 assets' });

    expect(within(dialog).getByText(/In use \(3\)/)).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/bg_school[\s\S]*2 references/);
    expect(dialog).toHaveTextContent(/alice\.happy[\s\S]*1 reference/);
    expect(dialog).toHaveTextContent(/btn_start[\s\S]*Title screen: Logo/);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete 4 assets' })).toBeInTheDocument();
  });

  it('TC-34: Cancel closes the delete dialog without deleting anything', () => {
    const onDeleteAssets = vi.fn();
    renderPane({ onDeleteAssets });
    enterSelectMode();
    toggle('Select bg_school');

    fireEvent.click(screen.getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 1 asset' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(onDeleteAssets).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Delete 1 asset' })).not.toBeInTheDocument();
    expect(bulkBar()).toHaveTextContent('1 selected');
  });

  it('TC-34: confirming calls onDeleteAssets once with the selected ids and clears the selection', () => {
    const onDeleteAssets = vi.fn();
    renderPane({ onDeleteAssets });
    enterSelectMode();
    toggle('Select bg_park');
    toggle('Select click');

    fireEvent.click(screen.getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 2 assets' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2 assets' }));

    expect(onDeleteAssets).toHaveBeenCalledTimes(1);
    const firstCall = onDeleteAssets.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect([...(firstCall![0] as string[])].sort()).toEqual(['bg_park', 'click']);
    expect(screen.queryByRole('dialog', { name: 'Delete 2 assets' })).not.toBeInTheDocument();
    // Vẫn ở chế độ chọn, lựa chọn đã xoá.
    expect(screen.getByTestId('btn-select-assets')).toHaveAttribute('aria-pressed', 'true');
    expect(bulkBar()).toHaveTextContent('0 selected');
  });

  it('TC-34: Change category offers only image categories for an image selection and applies the choice', () => {
    const onChangeAssetsCategory = vi.fn();
    renderPane({ onChangeAssetsCategory });
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select btn_start');

    fireEvent.click(screen.getByTestId('btn-bulk-category'));
    const dialog = screen.getByRole('dialog', { name: 'Change category' });
    const select = within(dialog).getByRole('combobox');
    const options = within(select)
      .getAllByRole('option')
      .map(o => o.textContent?.trim());
    expect(options).toEqual(expect.arrayContaining(['Background', 'Sprite', 'UI']));
    expect(options).not.toContain('BGM');
    expect(options).not.toContain('SFX');
    expect(options).not.toContain('Voice');
    expect(options).not.toContain('Other');

    fireEvent.change(select, { target: { value: 'ui' } });
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);

    expect(onChangeAssetsCategory).toHaveBeenCalledTimes(1);
    const firstCall = onChangeAssetsCategory.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect([...(firstCall![0] as string[])].sort()).toEqual(['bg_school', 'btn_start']);
    expect(firstCall![1]).toBe('ui');
    expect(screen.queryByRole('dialog', { name: 'Change category' })).not.toBeInTheDocument();
    expect(bulkBar()).toHaveTextContent('0 selected');
  });

  it('TC-34: Change category offers only audio categories for an audio selection', () => {
    renderPane();
    enterSelectMode();
    toggle('Select theme_opening');
    toggle('Select click');

    fireEvent.click(screen.getByTestId('btn-bulk-category'));
    const dialog = screen.getByRole('dialog', { name: 'Change category' });
    const options = within(within(dialog).getByRole('combobox'))
      .getAllByRole('option')
      .map(o => o.textContent?.trim());
    expect(options).toEqual(expect.arrayContaining(['BGM', 'SFX', 'Voice']));
    expect(options).not.toContain('Background');
    expect(options).not.toContain('Sprite');
    expect(options).not.toContain('UI');
  });
});

// ==========================================================================
// TC-34b: biên của chế độ chọn nhiều.
// ==========================================================================
describe('TC-34b: multi-select edge cases (AC-30)', () => {
  it('TC-34b: the sprite card checkbox selects and clears every variant, and shows mixed for a partial selection', () => {
    renderPane();
    enterSelectMode();

    const card = checkbox('Select sprite alice');
    expect(isChecked(card)).toBe(false);

    fireEvent.click(card);
    expect(isChecked(checkbox('Select sprite alice'))).toBe(true);
    expect(bulkBar()).toHaveTextContent('3 selected');

    fireEvent.click(checkbox('Select sprite alice'));
    expect(isChecked(checkbox('Select sprite alice'))).toBe(false);
    expect(isMixed(checkbox('Select sprite alice'))).toBe(false);
    expect(bulkBar()).toHaveTextContent('0 selected');

    toggle('Select alice.happy');
    expect(isMixed(checkbox('Select sprite alice'))).toBe(true);
    expect(bulkBar()).toHaveTextContent('1 selected');
    // Thẻ nhân vật khác không bị ảnh hưởng.
    expect(isChecked(checkbox('Select sprite bob'))).toBe(false);
    expect(isMixed(checkbox('Select sprite bob'))).toBe(false);
  });

  it('TC-34b: Done leaves select mode and clears the selection', () => {
    renderPane();
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select bg_park');
    expect(bulkBar()).toHaveTextContent('2 selected');

    fireEvent.click(screen.getByTestId('btn-bulk-done'));
    expect(screen.getByTestId('btn-select-assets')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('asset-bulk-bar')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Select bg_school' })).not.toBeInTheDocument();

    enterSelectMode();
    expect(bulkBar()).toHaveTextContent('0 selected');
    expect(within(bulkBar()).getByTestId('btn-bulk-delete')).toBeDisabled();
    expect(within(bulkBar()).getByTestId('btn-bulk-category')).toBeDisabled();
  });

  it('TC-34b: an asset removed from the project drops out of the selection', () => {
    const utils = renderPane();
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select bg_park');
    expect(bulkBar()).toHaveTextContent('2 selected');

    utils.rerender(
      buildPane({ project: makeProject(libraryAssets.filter(a => a.id !== 'bg_park')) }),
    );

    expect(bulkBar()).toHaveTextContent('1 selected');
    expect(screen.queryByRole('checkbox', { name: 'Select bg_park' })).not.toBeInTheDocument();
  });

  it('TC-34b: the gallery shares the selection and has its own Select button and bulk bar', () => {
    const onDeleteAssets = vi.fn();
    renderPane({ onDeleteAssets });
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select alice.happy');

    const gallery = openGallery();
    expect(within(gallery).getByTestId('btn-select-assets')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(bulkBar(gallery)).toHaveTextContent('2 selected');
    expect(isChecked(checkbox('Select bg_school', gallery))).toBe(true);
    expect(isChecked(checkbox('Select bg_park', gallery))).toBe(false);

    toggle('Select bg_park', gallery);
    expect(bulkBar(gallery)).toHaveTextContent('3 selected');

    fireEvent.click(within(bulkBar(gallery)).getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 3 assets' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 3 assets' }));
    expect(onDeleteAssets).toHaveBeenCalledTimes(1);
    expect([...(onDeleteAssets.mock.calls[0]![0] as string[])].sort()).toEqual([
      'alice.happy',
      'bg_park',
      'bg_school',
    ]);
  });

  it('TC-34b: the gallery Select button enters select mode when the sidetab is not selecting', () => {
    renderPane();
    const gallery = openGallery();

    enterSelectMode(gallery);
    expect(bulkBar(gallery)).toHaveTextContent('0 selected');
    toggle('Select btn_start', gallery);
    expect(bulkBar(gallery)).toHaveTextContent('1 selected');
  });

  it('TC-34b: Change category is disabled when the selection mixes images and audio', () => {
    renderPane();
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select theme_opening');

    const btn = screen.getByTestId('btn-bulk-category');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'Selected assets mix images and audio');
    expect(screen.getByTestId('btn-bulk-delete')).toBeEnabled();
  });

  it('TC-34b: an id that is invalid for the target category is listed and blocks Apply', () => {
    const onChangeAssetsCategory = vi.fn();
    renderPane({ onChangeAssetsCategory });
    enterSelectMode();
    toggle('Select alice.happy');
    toggle('Select btn_start');

    fireEvent.click(screen.getByTestId('btn-bulk-category'));
    const dialog = screen.getByRole('dialog', { name: 'Change category' });
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'background' } });

    expect(dialog).toHaveTextContent('alice.happy: Only sprites can have a variant.');
    expect(dialog).not.toHaveTextContent(/btn_start:/);
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
    expect(onChangeAssetsCategory).not.toHaveBeenCalled();
  });

  it('TC-34b: without a usage index the delete dialog says references are not listed', () => {
    renderPane({ assetUsage: null });
    enterSelectMode();
    toggle('Select bg_school');
    toggle('Select bg_park');

    fireEvent.click(screen.getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 2 assets' });

    expect(
      within(dialog).getByText(
        'Waiting for the script check to finish; references are not listed.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/In use \(/)).not.toBeInTheDocument();
  });
});
