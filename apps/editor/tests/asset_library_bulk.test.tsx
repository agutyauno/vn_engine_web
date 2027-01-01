// @vitest-environment jsdom
// apps/editor/tests/asset_library_bulk.test.tsx
// TASK-asset-identity Pha D2a - TC-34, TC-34b (AC-30): chọn nhiều trong thư viện asset.
// TASK-safe-asset-delete Pha 2 - TC-12, TC-13 (AC-08, AC-09): hộp xoá liệt kê mọi asset sắp xoá;
// TC-15, TC-16 (AC-11): chỉ mục đã cũ.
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
  assetUsageStale?: boolean;
  onDeleteAssets?: (ids: string[]) => void | Promise<void>;
  onChangeAssetsCategory?: (ids: string[], category: AssetCategory) => void | Promise<void>;
}

function buildPane(options: PaneOptions = {}) {
  const assetUsage = 'assetUsage' in options ? options.assetUsage : makeUsage();
  return (
    <AssetLibraryPane
      project={options.project ?? makeProject()}
      assetUsage={assetUsage}
      assetUsageStale={options.assetUsageStale ?? false}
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

const GROUP_HEADING = /^(In use|Not in use|Selected) \(\d+\)$/;

interface DialogGroup {
  heading: string;
  ids: string[];
}

/** Các nhóm trong hộp xoá theo thứ tự hiển thị; id thuộc về tiêu đề gần nhất đứng trước nó. */
function dialogGroups(dialog: HTMLElement): DialogGroup[] {
  const headings = within(dialog).queryAllByText(GROUP_HEADING);
  const groups = headings.map(el => ({
    heading: el.textContent?.trim() ?? '',
    ids: [] as string[],
  }));
  for (const { id } of libraryAssets) {
    for (const row of within(dialog).queryAllByText(id, { exact: true })) {
      const index = headings.filter(
        h => h.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).length;
      const group = groups[index - 1];
      if (!group) throw new Error(`"${id}" is listed outside of any group`);
      group.ids.push(id);
    }
  }
  return groups.map(g => ({ heading: g.heading, ids: g.ids.sort() }));
}

/** Dòng của asset nằm trong một danh sách cuộn có giới hạn chiều cao, bên trong hộp. */
function expectInScrollList(dialog: HTMLElement, id: string): void {
  const list = within(dialog).getByText(id, { exact: true }).closest('.overflow-y-auto');
  expect(list).not.toBeNull();
  expect(dialog).toContainElement(list as HTMLElement);
  expect(list?.className).toMatch(/(^|\s)max-h-\S+/);
}

function openDeleteDialog(ids: readonly string[]): HTMLElement {
  enterSelectMode();
  ids.forEach(id => toggle(`Select ${id}`));
  fireEvent.click(screen.getByTestId('btn-bulk-delete'));
  return screen.getByRole('dialog', { name: `Delete ${ids.length} assets` });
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

// ==========================================================================
// TC-12 (TASK-safe-asset-delete): liệt kê cả asset đang bị ô tìm che.
// ==========================================================================
describe('TC-12: bulk delete lists every selected asset (AC-08)', () => {
  it('TC-12: assets hidden by the search are still listed, split by use, and deleted on confirm', () => {
    const onDeleteAssets = vi.fn();
    renderPane({ onDeleteAssets });
    enterSelectMode();
    // Chọn asset không dùng trước, để thứ tự nhóm không đến từ thứ tự chọn.
    toggle('Select bg_park');
    toggle('Select click');
    toggle('Select bg_school');

    fireEvent.change(screen.getByTestId('input-asset-search'), { target: { value: 'bg_school' } });
    expect(checkbox('Select bg_school')).toBeInTheDocument();
    for (const hidden of ['bg_park', 'click']) {
      expect(screen.queryByRole('checkbox', { name: `Select ${hidden}` })).not.toBeInTheDocument();
      expect(screen.queryByText(hidden, { exact: true })).not.toBeInTheDocument();
    }
    expect(bulkBar()).toHaveTextContent('3 selected');

    fireEvent.click(screen.getByTestId('btn-bulk-delete'));
    const dialog = screen.getByRole('dialog', { name: 'Delete 3 assets' });
    expect(dialogGroups(dialog)).toEqual([
      { heading: 'In use (1)', ids: ['bg_school'] },
      { heading: 'Not in use (2)', ids: ['bg_park', 'click'] },
    ]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 3 assets' }));
    expect(onDeleteAssets).toHaveBeenCalledTimes(1);
    const ids: string[] = onDeleteAssets.mock.calls[0]?.[0] ?? [];
    expect([...ids].sort()).toEqual(['bg_park', 'bg_school', 'click']);
  });

  it('TC-12: an asset used only on the title screen is listed under "In use"', () => {
    renderPane({ project: makeProject(libraryAssets, { logoAssetId: 'btn_start' }) });
    const dialog = openDeleteDialog(['bg_park', 'btn_start']);

    expect(dialogGroups(dialog)).toEqual([
      { heading: 'In use (1)', ids: ['btn_start'] },
      { heading: 'Not in use (1)', ids: ['bg_park'] },
    ]);
  });
});

// ==========================================================================
// TC-13 (TASK-safe-asset-delete): chỉ một nhóm, và khi chưa kiểm tra xong script.
// ==========================================================================
describe('TC-13: bulk delete groups at the edges (AC-08, AC-09)', () => {
  it('TC-13: shows only "In use" when every selected asset is in use', () => {
    renderPane();
    const dialog = openDeleteDialog(['bg_school', 'alice.happy']);

    expect(dialogGroups(dialog)).toEqual([
      { heading: 'In use (2)', ids: ['alice.happy', 'bg_school'] },
    ]);
    expect(dialog).not.toHaveTextContent(/not in use/i);
  });

  it('TC-13: shows only "Not in use", in a scrolling list, when no selected asset is in use', () => {
    renderPane();
    const selected = ['alice.sad', 'bg_park', 'click'];
    const dialog = openDeleteDialog(selected);

    expect(dialogGroups(dialog)).toEqual([{ heading: 'Not in use (3)', ids: selected }]);
    selected.forEach(id => expectInScrollList(dialog, id));
  });

  // jsdom không tính layout nên chỉ kiểm class; chiều cao thật được đo trên trình duyệt.
  it('TC-13: the body scrolls in a short window so the buttons stay reachable', () => {
    renderPane();
    const dialog = openDeleteDialog(['bg_school', 'bg_park']);

    const panel = within(dialog).getByText('In use (1)').closest('.overflow-hidden');
    expect(panel).toHaveClass('max-h-full');
    const body = within(dialog).getByText('In use (1)').closest('.overflow-y-auto');
    expect(body).toHaveClass('min-h-0');
    expect(body).toContainElement(within(dialog).getByText('Not in use (1)'));
    for (const name of ['Cancel', 'Delete 2 assets', 'Close delete confirmation']) {
      const button = within(dialog).getByRole('button', { name });
      expect(body).not.toContainElement(button);
      expect(button.parentElement).toHaveClass('shrink-0');
    }
  });

  it('TC-13: without a usage index lists every id under "Selected", in a scrolling list, and says nothing about use', () => {
    renderPane({
      assetUsage: null,
      project: makeProject(libraryAssets, { logoAssetId: 'btn_start' }),
    });
    const selected = ['bg_park', 'bg_school', 'btn_start'];
    const dialog = openDeleteDialog(selected);

    expect(
      within(dialog).getByText(
        'Waiting for the script check to finish; references are not listed.',
      ),
    ).toBeInTheDocument();
    expect(dialogGroups(dialog)).toEqual([{ heading: 'Selected (3)', ids: selected }]);
    selected.forEach(id => expectInScrollList(dialog, id));
    expect(dialog).not.toHaveTextContent(/in use/i);
    expect(dialog).not.toHaveTextContent(/\d+ references?/);
    expect(dialog).not.toHaveTextContent(/title screen/i);
  });
});

// ==========================================================================
// TC-15, TC-16 (TASK-safe-asset-delete): chỉ mục asset đã cũ.
// ==========================================================================
describe('TC-15, TC-16: delete dialogs with a stale usage index (AC-11)', () => {
  const BULK_WAITING = 'Waiting for the script check to finish; references are not listed.';
  const WAITING = 'Waiting for the script check to finish.';

  /** Chỉ mục mới: bg_park và bob.happy, trước đó không dùng, nay có một tham chiếu. */
  function makeFreshUsage(): AssetUsageIndex {
    const usage = makeUsage();
    const resolvedById = new Map(usage.resolvedById);
    resolvedById.set('bg_park', [ref('bg_park', 7)]);
    resolvedById.set('bob.happy', [
      { assetId: 'bob.happy', kind: 'sprite', loc: { fileId: 'f1', line: 8, col: 6 } },
    ]);
    const unused = new Set([...usage.unused].filter(id => !resolvedById.has(id)));
    return { ...usage, exactById: new Map(resolvedById), resolvedById, unused };
  }

  function openAssetDialog(): HTMLElement {
    const card = screen.getByTestId('asset-item-bg_park');
    fireEvent.click(within(card).getByRole('button', { name: 'Asset actions for bg_park' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    return screen.getByRole('dialog', { name: 'Delete Asset' });
  }

  function openSpriteDialog(): HTMLElement {
    const card = screen.getByRole('group', { name: 'Sprite bob' });
    fireEvent.click(within(card).getByRole('button', { name: 'Sprite actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Sprite…' }));
    return screen.getByRole('dialog', { name: 'Delete sprite bob' });
  }

  it('TC-15, TC-16: bulk delete waits while stale, then lists the new use', () => {
    const utils = renderPane({ assetUsageStale: true });
    const dialog = openDeleteDialog(['bg_park', 'click']);

    expect(within(dialog).getByText(BULK_WAITING)).toBeInTheDocument();
    expect(dialogGroups(dialog)).toEqual([{ heading: 'Selected (2)', ids: ['bg_park', 'click'] }]);
    expect(dialog).not.toHaveTextContent(/in use|\d+ references?|None of the selected/i);

    utils.rerender(buildPane({ assetUsage: makeFreshUsage() }));
    expect(dialog).toBeInTheDocument();
    expect(dialogGroups(dialog)).toEqual([
      { heading: 'In use (1)', ids: ['bg_park'] },
      { heading: 'Not in use (1)', ids: ['click'] },
    ]);
    expect(within(dialog).queryByText(BULK_WAITING)).not.toBeInTheDocument();
  });

  it('TC-15, TC-16: deleting one asset waits while stale, then shows the new reference', () => {
    const utils = renderPane({ assetUsageStale: true });
    const dialog = openAssetDialog();

    expect(within(dialog).getByText(WAITING)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/reference/i);
    expect(within(dialog).getByRole('button', { name: 'Delete Anyway' })).toBeInTheDocument();

    utils.rerender(buildPane({ assetUsage: makeFreshUsage() }));
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('Script references (1)')).toBeInTheDocument();
    expect(within(dialog).queryByText(WAITING)).not.toBeInTheDocument();
  });

  it('TC-15, TC-16: deleting a sprite waits while stale, then shows the new count', () => {
    const utils = renderPane({ assetUsageStale: true });
    const dialog = openSpriteDialog();

    expect(within(dialog).getByText(WAITING)).toBeInTheDocument();
    expect(within(dialog).getByText('bob.happy', { exact: true })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/reference/i);
    expect(within(dialog).getByRole('button', { name: 'Delete Anyway' })).toBeInTheDocument();

    utils.rerender(buildPane({ assetUsage: makeFreshUsage() }));
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText('1 reference')).toBeInTheDocument();
    expect(within(dialog).queryByText(WAITING)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete Sprite' })).toBeInTheDocument();
  });
});
