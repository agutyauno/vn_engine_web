// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import type { RenameAssetResult } from '../src/core/stores/projectStore';
import { parseAssetId } from '@vn-engine/dsl-compiler';

/**
 * AssetRef mới (TASK-asset-identity) cộng `name`/`type`. AssetLibraryPane và dịch vụ reconciliation
 * hiện tại vẫn đọc `name`/`type` (làm lại ở Pha C), nên fixture giữ hai trường này và giữ id cũ
 * mà các test reconciliation dùng.
 */
type PaneAsset = AssetRef & { name: string; type: 'image' | 'audio' };

describe('Milestone 5: Asset Library & Safe Delete', () => {
  const sampleAssets: PaneAsset[] = [
    {
      id: 'ast-bg-class',
      name: 'bg_classroom.png',
      type: 'image',
      category: 'background',
      ext: 'png',
      storageUrl: 'blob:bg-classroom',
      sizeBytes: 102400,
    },
    {
      id: 'ast-bg-school',
      name: 'bg_school.png',
      type: 'image',
      category: 'background',
      ext: 'png',
      storageUrl: 'blob:bg-school',
      sizeBytes: 204800,
    },
    {
      id: 'ast-audio-rain',
      name: 'bg_rain.mp3',
      type: 'audio',
      category: 'bgm',
      ext: 'mp3',
      storageUrl: 'blob:bg-rain',
      sizeBytes: 524288,
    },
    {
      id: 'ast-unused',
      name: 'unused_bg.png',
      type: 'image',
      category: 'background',
      ext: 'png',
      storageUrl: 'blob:unused',
      sizeBytes: 65536,
    },
  ];

  const sampleProject: Project = {
    id: 'proj-123',
    title: 'Test VN Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'vi',
    files: [
      {
        id: 'file-chap1',
        name: 'chapter1.vns',
        order: 0,
        version: 1,
        content: `
scene "bg_classroom.png"
show alice.happy
show bob.happy
play music "bg_rain.mp3"
"Alice" "Xin chào buổi sáng!"
`,
      },
      {
        id: 'file-chap2',
        name: 'chapter2.vns',
        order: 1,
        version: 1,
        content: `
scene "bg_school.png"
show alice.smile
play music "bg_rain.mp3"
"Alice" "Lại mưa rồi."
`,
      },
    ],
    variables: [],
    assets: sampleAssets,
    uiScreens: [],
    customScripts: [],
  };

  // ========================================================================
  // UT-EDT-06: Thay thế file nguồn Asset giữ nguyên ID (Replace File)
  // ========================================================================
  describe('UT-EDT-06: Replace file preserving asset ID in repository and UI', () => {
    let repo: IndexedDBProjectRepository;

    beforeEach(() => {
      repo = new IndexedDBProjectRepository(`test_db_${Date.now()}_${Math.random()}`);
    });

    it('replaces asset file blob in IndexedDB while preserving exact asset ID', async () => {
      const created = await repo.createProject({
        title: sampleProject.title,
        displaySettings: {
          width: 1920,
          height: 1080,
          orientation: 'landscape',
          lockAspectRatio: true,
        },
      });
      // Asset theo cấu trúc mới (TASK-asset-identity AC-32): getProject từ chối cấu trúc cũ.
      const storedAssets: AssetRef[] = [
        {
          id: 'bg_classroom',
          category: 'background',
          ext: 'png',
          storageUrl: 'blob:bg-classroom',
          sizeBytes: 102400,
        },
        {
          id: 'bg_rain',
          category: 'bgm',
          ext: 'mp3',
          storageUrl: 'blob:bg-rain',
          sizeBytes: 524288,
        },
      ];
      await repo.updateProject({
        ...created,
        assets: storedAssets,
      });

      const targetAsset = storedAssets.find(a => a.id === 'bg_rain')!;
      const originalId = targetAsset.id; // 'bg_rain'

      // Save initial blob
      const originalBlob = new Blob(['original-audio-content'], { type: 'audio/mp3' });
      await repo.saveAssetBlob(created.id, originalId, originalBlob);

      const fetchedBlobBefore = await repo.getAssetBlob(created.id, originalId);
      expect(fetchedBlobBefore).not.toBeNull();

      // Replace with new blob
      const newBlob = new Blob(['new-remastered-audio-content'], { type: 'audio/mp3' });
      await repo.saveAssetBlob(created.id, originalId, newBlob);

      // Verify blob content updated under the SAME asset ID
      const fetchedBlobAfter = await repo.getAssetBlob(created.id, originalId);
      expect(fetchedBlobAfter).not.toBeNull();

      // Update project asset metadata (e.g. sizeBytes)
      const updatedProject: Project = {
        ...sampleProject,
        assets: storedAssets.map(a =>
          a.id === originalId
            ? { ...a, sizeBytes: newBlob.size, version: (a.version || 1) + 1 }
            : a,
        ),
      };
      await repo.updateProject(updatedProject);

      const reloadedProj = await repo.getProject(sampleProject.id);
      const reloadedAsset = reloadedProj?.assets.find(a => a.id === originalId);
      expect(reloadedAsset).toBeDefined();
      expect(reloadedAsset!.id).toBe('bg_rain'); // ID preserved 100%
      expect(reloadedAsset!.sizeBytes).toBe(newBlob.size);
    });
  });

  // ========================================================================
  // IT-EDT-02: Quick-fix banner (TASK-asset-identity Pha C2b): "Uncreated: <id>" có nút
  // "Import…" mở chọn nhiều file rồi vào bảng duyệt. Điền sẵn id/category (AC-26): TC-30 cuối file.
  // ========================================================================
  describe('IT-EDT-02: Quick-fix banner opens the file picker and the import dialog', () => {
    it('shows "Uncreated: <id>" with an "Import…" button that opens a multi-file picker, then the import dialog', () => {
      const clicked: HTMLInputElement[] = [];
      const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement,
      ) {
        clicked.push(this);
      });
      try {
        render(
          <AssetLibraryPane
            project={{ ...sampleProject, assets: [] }}
            quickFixAsset={{ id: 'bg_sunset', category: 'background', requestId: 1 }}
            onAddAsset={vi.fn()}
            onDeleteAsset={vi.fn()}
          />,
        );

        const quickFixBadge = screen.getByTestId('quickfix-pending-badge');
        expect(quickFixBadge).toHaveTextContent('Uncreated: bg_sunset');

        // Pha C4a: mỗi requestId mới tự mở bộ chọn một lần; bấm banner mở thêm lần nữa.
        const clicksBefore = clickSpy.mock.calls.length;
        fireEvent.click(within(quickFixBadge).getByRole('button', { name: 'Import…' }));

        expect(clickSpy).toHaveBeenCalledTimes(clicksBefore + 1);
        const picker = clicked[clicked.length - 1];
        expect(picker).toBeDefined();
        expect(picker!.type).toBe('file');
        expect(picker!.multiple).toBe(true);
        // Không mở modal tạo asset cũ.
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        const file = new File(['img'], 'bg_sunset.png', { type: 'image/png' });
        fireEvent.change(picker!, { target: { files: [file] } });

        expect(screen.getByRole('dialog', { name: 'Import Assets' })).toBeInTheDocument();
      } finally {
        clickSpy.mockRestore();
      }
    });
  });
});

// ==========================================================================
// TC-26 (TASK-asset-identity, Pha C2a): thư viện sidetab và Gallery
// AC-21, AC-22; contract ở mục "Làm rõ khi vào pha (2026-12-07)".
// ==========================================================================

const DEFAULT_FILTER = {
  query: '',
  category: 'all',
  unusedOnly: false,
  sort: 'name_asc',
} as const;

function lib(id: string, category: AssetRef['category'], sizeBytes: number, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes };
}

/**
 * Kích thước chọn để bốn kiểu sắp xếp cho thứ tự khác nhau ở cả khu Background
 * và khu Sprite (thẻ nhân vật lấy biểu cảm nặng nhất: alice 900 000, carol 500 000, bob 20 000;
 * nếu lấy biểu cảm nhẹ nhất thì Smallest sẽ ra bob, alice, carol).
 */
const libraryAssets: AssetRef[] = [
  lib('bg_school', 'background', 100_000),
  lib('bg_park', 'background', 300_000),
  lib('bg_beach', 'background', 200_000),
  lib('alice', 'sprite', 50_000),
  lib('alice.happy', 'sprite', 900_000),
  lib('alice.sad', 'sprite', 200_000),
  lib('bob.default', 'sprite', 10_000),
  lib('bob.happy', 'sprite', 20_000),
  lib('carol.smile', 'sprite', 500_000),
  lib('theme_opening', 'bgm', 2_048_000, 'mp3'),
  lib('click', 'sfx', 5_000, 'wav'),
  lib('voice_01', 'voice', 30_000, 'ogg'),
  lib('btn_start', 'ui', 40_000),
];

function makeLibraryProject(assets: AssetRef[] = libraryAssets): Project {
  return {
    id: 'proj-library',
    title: 'Library Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [{ id: 'f1', name: 'main.vns', order: 0, version: 1, content: '"Hello"\n' }],
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
  };
}

function makeUsage(unusedIds: string[]): AssetUsageIndex {
  return {
    exactById: new Map(),
    resolvedById: new Map(),
    bySprite: new Map(),
    unused: new Set(unusedIds),
  };
}

function renderLibrary(
  options: {
    assets?: AssetRef[];
    assetUsage?: AssetUsageIndex | null;
    onAddAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
    onUpdateAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
  } = {},
) {
  const assetUsage = 'assetUsage' in options ? options.assetUsage : makeUsage([]);
  return render(
    <AssetLibraryPane
      project={makeLibraryProject(options.assets)}
      assetUsage={assetUsage}
      onAddAsset={options.onAddAsset ?? vi.fn()}
      onUpdateAsset={options.onUpdateAsset}
      onDeleteAsset={vi.fn()}
      onInsertSnippet={vi.fn()}
    />,
  );
}

function getSearchInput(): HTMLInputElement {
  const labelled = screen.queryAllByLabelText('Search assets');
  const byPlaceholder =
    labelled.length > 0 ? labelled : screen.queryAllByPlaceholderText('Search assets');
  const input = byPlaceholder[0];
  if (!input) throw new Error('Search assets input not found');
  return input as HTMLInputElement;
}

function getFilterButton(): HTMLButtonElement {
  return screen.getByTestId('select-asset-category-filter') as HTMLButtonElement;
}

function selectCategoryByLabel(label: string) {
  fireEvent.click(getFilterButton());
  const option = screen.getByRole('menuitemradio', { name: label });
  fireEvent.click(option);
}

function toggleUnusedFilter() {
  fireEvent.click(getFilterButton());
  fireEvent.click(screen.getByTestId('menu-filter-unused'));
}

function spriteCard(name: string): HTMLElement {
  return screen.getByRole('group', { name: `Sprite ${name}` });
}

function querySpriteCard(name: string): HTMLElement | null {
  return screen.queryByRole('group', { name: `Sprite ${name}` });
}

function spriteCardNamesInOrder(): string[] {
  return screen
    .getAllByRole('group', { name: /^Sprite / })
    .map(el => (el.getAttribute('aria-label') ?? '').replace(/^Sprite /, ''));
}

function zoomIdsInOrder(container: HTMLElement | Document = document): string[] {
  return within(container as HTMLElement)
    .queryAllByRole('button', { name: /^Zoom / })
    .map(el => (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/^Zoom /, ''));
}

function clickSortOption(label: string) {
  fireEvent.click(getFilterButton());
  const sortGroup = screen.getByRole('group', { name: 'Sort' });
  const match = within(sortGroup).getByRole('menuitemradio', { name: label });
  fireEvent.click(match);
}

function openGallery(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Expand asset gallery' }));
  return screen.getByRole('dialog', { name: 'Expanded Asset Studio' });
}

describe('TC-26: asset library sidetab and gallery (AC-21, AC-22)', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('TC-26: groups sprite variants into one card per sprite with variant labels', () => {
    renderLibrary();

    // Mỗi nhân vật một thẻ; không có thẻ riêng cho từng biểu cảm.
    expect(spriteCardNamesInOrder()).toEqual(['alice', 'bob', 'carol']);

    const alice = spriteCard('alice');
    expect(within(alice).getByText('alice (3)')).toBeInTheDocument();
    // `alice` (không có alice.default) hiện là `default`.
    const aliceDefault = within(alice).getByRole('button', { name: 'default' });
    expect(within(alice).getByRole('button', { name: 'happy' })).toBeInTheDocument();
    expect(within(alice).getByRole('button', { name: 'sad' })).toBeInTheDocument();
    expect(within(alice).queryByRole('button', { name: 'alice' })).not.toBeInTheDocument();

    // Biểu cảm đang chọn mặc định là bản default; ảnh lớn có alt = id.
    expect(aliceDefault).toHaveAttribute('aria-pressed', 'true');
    expect(within(alice).getByRole('img', { name: 'alice' })).toBeInTheDocument();

    fireEvent.click(within(alice).getByRole('button', { name: 'happy' }));
    expect(within(alice).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(alice).getByRole('button', { name: 'default' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(within(alice).getByRole('img', { name: 'alice.happy' })).toBeInTheDocument();

    // `bob.default` hiện là `default`.
    const bob = spriteCard('bob');
    expect(within(bob).getByText('bob (2)')).toBeInTheDocument();
    expect(within(bob).getByRole('button', { name: 'default' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(bob).getByRole('button', { name: 'happy' })).toBeInTheDocument();
  });

  it('TC-26: shadowed bare sprite shows its id with an AC-33 warning title when sprite.default exists', () => {
    renderLibrary({
      assets: [
        lib('alice', 'sprite', 50_000),
        lib('alice.default', 'sprite', 60_000),
        lib('alice.happy', 'sprite', 70_000),
      ],
    });

    const alice = spriteCard('alice');
    expect(within(alice).getByText('alice (3)')).toBeInTheDocument();

    // Chỉ `alice.default` mang nhãn `default` và là bản được chọn mặc định.
    const defaults = within(alice).getAllByRole('button', { name: 'default' });
    expect(defaults).toHaveLength(1);
    expect(defaults[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(alice).getByRole('img', { name: 'alice.default' })).toBeInTheDocument();

    // `alice` bị che: nút hiện `alice` kèm title cảnh báo.
    const shadowed = within(alice).getByTitle(
      'alice will not be used because alice.default takes priority',
    );
    const shadowedButton = shadowed.closest('button');
    expect(shadowedButton).not.toBeNull();
    expect(shadowedButton!.textContent).toContain('alice');
    expect(shadowedButton).toHaveAttribute('aria-pressed', 'false');
  });

  it('TC-26: searching "happy" shows matching variants on sprite cards and hides non-matching assets', () => {
    renderLibrary();
    expect(screen.getByRole('button', { name: 'Zoom bg_school' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play theme_opening' })).toBeInTheDocument();

    fireEvent.change(getSearchInput(), { target: { value: 'happy' } });
    expect(useEditorUIStore.getState().assetLibraryFilter.query).toBe('happy');

    const alice = spriteCard('alice');
    // Thẻ vẫn hiện mọi biểu cảm, biểu cảm khớp được đánh dấu.
    expect(within(alice).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'data-search-match',
      'true',
    );
    expect(within(alice).getByRole('button', { name: 'sad' })).not.toHaveAttribute(
      'data-search-match',
      'true',
    );
    expect(within(alice).getByRole('button', { name: 'default' })).toBeInTheDocument();
    expect(within(spriteCard('bob')).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'data-search-match',
      'true',
    );

    expect(querySpriteCard('carol')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom bg_school' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play theme_opening' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom btn_start' })).not.toBeInTheDocument();
  });

  it('TC-26: searching a sprite name (case-insensitive) shows the whole character card', () => {
    renderLibrary();

    fireEvent.change(getSearchInput(), { target: { value: 'Alice' } });

    const alice = spriteCard('alice');
    expect(within(alice).getByRole('button', { name: 'default' })).toBeInTheDocument();
    expect(within(alice).getByRole('button', { name: 'happy' })).toBeInTheDocument();
    expect(within(alice).getByRole('button', { name: 'sad' })).toBeInTheDocument();
    expect(querySpriteCard('bob')).not.toBeInTheDocument();
    expect(querySpriteCard('carol')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom bg_school' })).not.toBeInTheDocument();
  });

  it('TC-26: category filter offers the six categories and shows only the chosen one', () => {
    renderLibrary();

    fireEvent.click(getFilterButton());
    const menu = screen.getByRole('menu', { name: 'Filter and sort assets' });
    const categoryGroup = within(menu).getByRole('group', { name: 'Category' });
    const labels = within(categoryGroup)
      .getAllByRole('menuitemradio')
      .map(el => el.textContent?.trim());
    expect(labels).toEqual(['All', 'Background', 'Sprite', 'BGM', 'SFX', 'Voice', 'UI']);
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Unused only' })).toBeInTheDocument();
    fireEvent.click(within(categoryGroup).getByRole('menuitemradio', { name: 'BGM' }));

    expect(useEditorUIStore.getState().assetLibraryFilter.category).toBe('bgm');

    expect(screen.getByRole('button', { name: 'Play theme_opening' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play click' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom bg_school' })).not.toBeInTheDocument();
    expect(querySpriteCard('alice')).not.toBeInTheDocument();
    // Khu rỗng bị ẩn.
    expect(screen.queryByText(/^Background · /)).not.toBeInTheDocument();
    expect(screen.getByText('BGM · 1')).toBeInTheDocument();
  });

  it('TC-26: Unused toggle shows only assets listed in assetUsage.unused', () => {
    renderLibrary({ assetUsage: makeUsage(['bg_park', 'alice.sad', 'click']) });

    expect(screen.queryByRole('button', { name: 'Unused' })).not.toBeInTheDocument();

    fireEvent.click(getFilterButton());
    const unusedItem = screen.getByTestId('menu-filter-unused');
    expect(unusedItem).toHaveAttribute('aria-checked', 'false');
    expect(unusedItem).not.toBeDisabled();

    fireEvent.click(unusedItem);
    expect(getFilterButton().textContent?.trim()).toBe('All · A–Z · Unused');
    expect(useEditorUIStore.getState().assetLibraryFilter.unusedOnly).toBe(true);

    fireEvent.click(getFilterButton());
    expect(screen.getByTestId('menu-filter-unused')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(getFilterButton());

    expect(zoomIdsInOrder()).toEqual(['bg_park']);
    expect(screen.getByRole('button', { name: 'Play click' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play theme_opening' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play voice_01' })).not.toBeInTheDocument();
    // Thẻ nhân vật hiện khi có ít nhất một biểu cảm Unused.
    expect(spriteCard('alice')).toBeInTheDocument();
    expect(querySpriteCard('bob')).not.toBeInTheDocument();
    expect(querySpriteCard('carol')).not.toBeInTheDocument();
  });

  it('TC-26: Unused toggle is disabled with a waiting title when assetUsage is null', () => {
    renderLibrary({ assetUsage: null });

    fireEvent.click(getFilterButton());
    const unusedItem = screen.getByTestId('menu-filter-unused');
    expect(unusedItem).toBeDisabled();
    expect(unusedItem).toHaveAttribute('title', 'Waiting for the script check to finish');
    fireEvent.click(getFilterButton());
    // Không asset nào bị coi là Unused: mọi asset vẫn hiện.
    expect(zoomIdsInOrder()).toEqual(['bg_beach', 'bg_park', 'bg_school', 'btn_start']);
  });

  it('TC-26: sorts by id A–Z / Z–A and by size Largest / Smallest (sprite cards use the heaviest variant)', () => {
    renderLibrary();

    // Mặc định A–Z.
    expect(getFilterButton().textContent?.trim()).toBe('All · A–Z');
    expect(zoomIdsInOrder().filter(id => id.startsWith('bg_'))).toEqual([
      'bg_beach',
      'bg_park',
      'bg_school',
    ]);
    expect(spriteCardNamesInOrder()).toEqual(['alice', 'bob', 'carol']);

    clickSortOption('Z–A');
    expect(useEditorUIStore.getState().assetLibraryFilter.sort).toBe('name_desc');
    expect(getFilterButton().textContent?.trim()).toBe('All · Z–A');
    expect(zoomIdsInOrder().filter(id => id.startsWith('bg_'))).toEqual([
      'bg_school',
      'bg_park',
      'bg_beach',
    ]);
    expect(spriteCardNamesInOrder()).toEqual(['carol', 'bob', 'alice']);

    clickSortOption('Largest');
    expect(useEditorUIStore.getState().assetLibraryFilter.sort).toBe('size_desc');
    expect(getFilterButton().textContent?.trim()).toBe('All · Largest');
    expect(zoomIdsInOrder().filter(id => id.startsWith('bg_'))).toEqual([
      'bg_park',
      'bg_beach',
      'bg_school',
    ]);
    expect(spriteCardNamesInOrder()).toEqual(['alice', 'carol', 'bob']);

    clickSortOption('Smallest');
    expect(useEditorUIStore.getState().assetLibraryFilter.sort).toBe('size_asc');
    expect(getFilterButton().textContent?.trim()).toBe('All · Smallest');
    expect(zoomIdsInOrder().filter(id => id.startsWith('bg_'))).toEqual([
      'bg_school',
      'bg_beach',
      'bg_park',
    ]);
    expect(spriteCardNamesInOrder()).toEqual(['bob', 'carol', 'alice']);
  });

  it('TC-26: section headings read "<Label> · <count>" in category order', () => {
    renderLibrary();

    const headings = [
      'Background · 3',
      'Sprite · 6',
      'BGM · 1',
      'SFX · 1',
      'Voice · 1',
      'UI · 1',
    ].map(text => screen.getByText(text));

    for (let i = 1; i < headings.length; i++) {
      const prev = headings[i - 1]!;
      const curr = headings[i]!;
      expect(prev.compareDocumentPosition(curr) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('TC-26: shows "No assets match current filters." when nothing matches', () => {
    renderLibrary();

    fireEvent.change(getSearchInput(), { target: { value: 'zzz-no-match' } });

    expect(screen.getByText('No assets match current filters.')).toBeInTheDocument();
    expect(querySpriteCard('alice')).not.toBeInTheDocument();
  });

  it('TC-26: never shows file extensions or file sizes on library cards', () => {
    renderLibrary();

    // Có thẻ đã render (tránh pass rỗng).
    expect(screen.getByRole('button', { name: 'Zoom bg_school' })).toBeInTheDocument();

    const pane = screen.getByTestId('pane-asset-library');
    const text = pane.textContent ?? '';
    expect(text).not.toMatch(/\.(png|mp3|wav|ogg)\b/i);
    expect(text).not.toMatch(/\d+(\.\d+)?\s?(B|KB|MB)\b/);
  });

  it('TC-26: gallery opened after typing in the sidetab keeps the search, and category changes sync back', () => {
    renderLibrary();

    fireEvent.change(getSearchInput(), { target: { value: 'happy' } });
    const gallery = openGallery();

    expect(within(gallery).getByText('Search: "happy"')).toBeInTheDocument();
    expect(within(gallery).getByRole('group', { name: 'Sprite alice' })).toBeInTheDocument();
    expect(within(gallery).getByRole('group', { name: 'Sprite bob' })).toBeInTheDocument();
    expect(within(gallery).queryByRole('group', { name: 'Sprite carol' })).not.toBeInTheDocument();
    expect(
      within(gallery).queryByRole('button', { name: 'Zoom bg_school' }),
    ).not.toBeInTheDocument();
    expect(
      within(gallery).queryByRole('button', { name: 'Play theme_opening' }),
    ).not.toBeInTheDocument();

    // Đổi category trong Gallery thì ô chọn của sidetab đổi theo.
    const nav = within(gallery).getByRole('navigation', { name: 'Filter by Category' });
    fireEvent.click(within(nav).getByRole('button', { name: /^BGM/ }));
    expect(within(nav).getByRole('button', { name: /^BGM/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(useEditorUIStore.getState().assetLibraryFilter.category).toBe('bgm');

    expect(getFilterButton().textContent?.trim()).toBe('BGM · A–Z');
  });

  it('TC-26: "Reset filters" in the gallery clears query and Unused but keeps category', () => {
    renderLibrary({ assetUsage: makeUsage(['alice.sad']) });

    selectCategoryByLabel('Sprite');
    fireEvent.change(getSearchInput(), { target: { value: 'sad' } });
    toggleUnusedFilter();
    expect(getFilterButton().textContent?.trim()).toBe('Sprite · A–Z · Unused');

    const gallery = openGallery();
    expect(within(gallery).getByText('Unused only')).toBeInTheDocument();
    expect(within(gallery).getByText('Search: "sad"')).toBeInTheDocument();

    fireEvent.click(within(gallery).getByRole('button', { name: 'Reset filters' }));

    const filter = useEditorUIStore.getState().assetLibraryFilter;
    expect(filter.query).toBe('');
    expect(filter.unusedOnly).toBe(false);
    expect(filter.category).toBe('sprite');
    expect(within(gallery).queryByText('Unused only')).not.toBeInTheDocument();
    expect(within(gallery).queryByText(/^Search: /)).not.toBeInTheDocument();
    expect(getSearchInput().value).toBe('');
    expect(getFilterButton().textContent?.trim()).toBe('Sprite · A–Z');
    fireEvent.click(getFilterButton());
    expect(screen.getByTestId('menu-filter-unused')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(getFilterButton());
  });

  it('TC-26: dropping files onto the alice card opens the import dialog with Sprite alice', () => {
    renderLibrary();

    // Tên file không có tiền tố `alice_`: không có context thì không thể ra Sprite `alice`.
    const smile = new File(['a'], 'smile.png', { type: 'image/png' });
    const angry = new File(['b'], 'angry.png', { type: 'image/png' });
    fireEvent.drop(spriteCard('alice'), {
      dataTransfer: { files: [smile, angry], types: ['Files'] },
    });

    const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
    expect(within(dialog).getByLabelText('Sprite name for smile.png')).toHaveValue('alice');
    expect(within(dialog).getByLabelText('Sprite name for angry.png')).toHaveValue('alice');
    expect(within(dialog).getByLabelText('Variant name for smile.png')).toHaveValue('smile');
  });

  it('TC-26: gallery closes with Escape and with the close button', () => {
    renderLibrary();

    const gallery = openGallery();
    fireEvent.keyDown(gallery, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Expanded Asset Studio' })).not.toBeInTheDocument();

    openGallery();
    fireEvent.click(screen.getByRole('button', { name: 'Close expanded gallery' }));
    expect(screen.queryByRole('dialog', { name: 'Expanded Asset Studio' })).not.toBeInTheDocument();
  });
  it('TC-26 (goldfish F1): Escape closes the open Sprite actions menu first, the gallery only on the next Escape', () => {
    renderLibrary();

    const gallery = openGallery();
    const actionsBtn = within(
      within(gallery).getByRole('group', { name: 'Sprite alice' }),
    ).getByRole('button', { name: 'Sprite actions' });
    fireEvent.click(actionsBtn);
    expect(within(gallery).getByRole('menuitem', { name: 'Delete variant…' })).toBeInTheDocument();

    // Sự kiện bắt đầu ở nút vừa bấm và nổi lên qua dialog như khi người dùng gõ phím thật.
    fireEvent.keyDown(actionsBtn, { key: 'Escape' });
    expect(screen.queryByRole('menuitem', { name: 'Delete variant…' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Expanded Asset Studio' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Expanded Asset Studio' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('dialog', { name: 'Expanded Asset Studio' })).not.toBeInTheDocument();
  });

  it('TC-26 (goldfish F2): stored unusedOnly with assetUsage null shows Unused off and no "Unused only" chip', () => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER, unusedOnly: true } });
    renderLibrary({ assetUsage: null });

    expect(getFilterButton().textContent?.trim()).toBe('All · A–Z');
    fireEvent.click(getFilterButton());
    const unusedItem = screen.getByTestId('menu-filter-unused');
    expect(unusedItem).toBeDisabled();
    expect(unusedItem).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(getFilterButton());

    const gallery = openGallery();
    expect(within(gallery).queryByText('Unused only')).not.toBeInTheDocument();
    // Mọi asset vẫn hiện trong Gallery.
    expect(zoomIdsInOrder(gallery)).toEqual(['bg_beach', 'bg_park', 'bg_school', 'btn_start']);
    expect(within(gallery).getByRole('group', { name: 'Sprite alice' })).toBeInTheDocument();
    expect(within(gallery).getByRole('group', { name: 'Sprite bob' })).toBeInTheDocument();
    expect(within(gallery).getByRole('group', { name: 'Sprite carol' })).toBeInTheDocument();
    expect(within(gallery).getByRole('button', { name: 'Play theme_opening' })).toBeInTheDocument();
  });

  it('TC-26 (goldfish F3): sprite without a default variant selects the first variant A–Z, not the first declared', () => {
    renderLibrary({
      assets: [lib('zed.smile', 'sprite', 10_000), lib('zed.angry', 'sprite', 20_000)],
    });

    const zed = spriteCard('zed');
    expect(within(zed).getByRole('button', { name: 'angry' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(zed).getByRole('button', { name: 'smile' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(within(zed).getByRole('img', { name: 'zed.angry' })).toBeInTheDocument();
  });
});

// ==========================================================================
// TC-27 (TASK-asset-identity, Pha C2b): modal Edit mở từ Gallery
// AC-23; contract ở mục "Pha C2b › Làm rõ khi vào pha (2026-12-07)".
// ==========================================================================

function openAssetActions(id: string, container?: HTMLElement): HTMLElement {
  const scope = container ? within(container) : screen;
  const card = scope.getByTestId(`asset-item-${id}`);
  fireEvent.click(within(card).getByRole('button', { name: `Asset actions for ${id}` }));
  return screen.getByRole('menu');
}

describe('TC-27: gallery Edit opens the edit modal (AC-23)', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('TC-27: gallery Edit opens the edit modal and Save stores the change', () => {
    const onAddAsset = vi.fn();
    const onUpdateAsset = vi.fn();
    renderLibrary({ onAddAsset, onUpdateAsset });

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit asset…' }));

    const edit = screen.getByRole('dialog', { name: 'Edit Asset · bg_school' });
    const select = within(edit).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
    const uiOption = Array.from(select.options).find(o => o.textContent?.trim() === 'UI');
    if (!uiOption) throw new Error('Category option "UI" not found');
    fireEvent.change(select, { target: { value: uiOption.value } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Save Changes' }));

    const saveCalls = [...onUpdateAsset.mock.calls, ...onAddAsset.mock.calls];
    expect(saveCalls).toHaveLength(1);
    const saved = saveCalls[0]![0] as AssetRef;
    expect(saved.id).toBe('bg_school');
    expect(saved.category).toBe('ui');
    expect(saved.ext).toBe('png');
    expect(saved.sizeBytes).toBe(100_000);
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('dialog', { name: 'Edit Asset · bg_school' }),
    ).not.toBeInTheDocument();
  });

  it('TC-27: Delete Asset… in the edit modal opens the safe delete dialog', () => {
    renderLibrary();

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit asset…' }));
    const edit = screen.getByRole('dialog', { name: 'Edit Asset · bg_school' });

    fireEvent.click(within(edit).getByRole('button', { name: 'Delete Asset…' }));

    expect(
      screen.queryByRole('dialog', { name: 'Edit Asset · bg_school' }),
    ).not.toBeInTheDocument();
    const safeDelete = screen.getByTestId('safe-delete-modal');
    expect(safeDelete).toHaveAttribute('role', 'dialog');
    expect(screen.getByRole('dialog', { name: 'Delete Asset' })).toBe(safeDelete);
    expect(within(safeDelete).getByTestId('btn-confirm-delete-asset')).toHaveTextContent(
      'Delete Asset',
    );
  });
});

// ==========================================================================
// TC-28, TC-29 (TASK-asset-identity, Pha C3a): lối vào dialog Rename và Delete trong pane
// AC-24, AC-25; mục "Pha C3a › Làm rõ khi vào pha (2026-12-07)" › Lối vào.
// ==========================================================================

function renderLibraryWithActions(
  options: {
    onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
    onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  } = {},
) {
  const handlers = {
    onDeleteAsset: vi.fn(),
    onDeleteSprite: vi.fn(),
    onJumpToReference: vi.fn(),
    onRenameAsset:
      options.onRenameAsset ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true })),
    onRenameSprite:
      options.onRenameSprite ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true })),
  };
  render(
    <AssetLibraryPane
      project={makeLibraryProject()}
      assetUsage={makeUsage([])}
      assetUsageStale={false}
      onAddAsset={vi.fn()}
      onUpdateAsset={vi.fn()}
      onInsertSnippet={vi.fn()}
      {...handlers}
    />,
  );
  return handlers;
}

function openSpriteActions(name: string): void {
  fireEvent.click(within(spriteCard(name)).getByRole('button', { name: 'Sprite actions' }));
}

describe('TC-28, TC-29: rename and delete entry points in the asset library (AC-24, AC-25)', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('TC-28: the Sprite actions menu offers sprite and variant actions with the selected variant label', () => {
    renderLibraryWithActions();

    openSpriteActions('alice');

    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Rename sprite…' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Delete Sprite…' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Rename variant…' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Delete variant…' })).toBeInTheDocument();
    // Biểu cảm đang chọn mặc định của alice là `alice` (nhãn `default`).
    expect(within(menu).getByText('Selected: default')).toBeInTheDocument();
  });

  it('TC-28: the selected label in the Sprite actions menu follows the chosen variant', () => {
    renderLibraryWithActions();

    fireEvent.click(within(spriteCard('alice')).getByRole('button', { name: 'happy' }));
    openSpriteActions('alice');

    expect(within(screen.getByRole('menu')).getByText('Selected: happy')).toBeInTheDocument();
  });

  it('TC-28: "Rename sprite…" opens the "Rename sprite" dialog for that sprite', () => {
    renderLibraryWithActions();

    openSpriteActions('alice');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename sprite…' }));

    const dialog = screen.getByRole('dialog', { name: 'Rename sprite' });
    expect(within(dialog).getByLabelText('New sprite name')).toHaveValue('alice');
  });

  it('TC-28: "Rename variant…" opens the "Rename variant" dialog for the selected variant', () => {
    renderLibraryWithActions();

    fireEvent.click(within(spriteCard('alice')).getByRole('button', { name: 'happy' }));
    openSpriteActions('alice');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename variant…' }));

    const dialog = screen.getByRole('dialog', { name: 'Rename variant' });
    expect(within(dialog).getByLabelText('New variant name')).toHaveValue('happy');
  });

  it('TC-29: "Delete Sprite…" opens "Delete sprite alice" and confirming calls onDeleteSprite("alice")', () => {
    const { onDeleteSprite, onDeleteAsset } = renderLibraryWithActions();

    openSpriteActions('alice');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Sprite…' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete sprite alice' });
    expect(within(dialog).getByText('Variants to delete (3)')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('btn-confirm-delete-asset'));

    expect(onDeleteSprite).toHaveBeenCalledTimes(1);
    expect(onDeleteSprite).toHaveBeenCalledWith('alice');
    expect(onDeleteAsset).not.toHaveBeenCalled();
  });

  it('TC-29: gallery "Delete…" opens "Delete Asset" and confirming calls onDeleteAsset("bg_school")', () => {
    const { onDeleteAsset, onDeleteSprite } = renderLibraryWithActions();

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete Asset' });
    expect(
      within(dialog).getByText('Remove bg_school (Background) from this project?'),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByTestId('btn-confirm-delete-asset'));

    expect(onDeleteAsset).toHaveBeenCalledTimes(1);
    expect(onDeleteAsset).toHaveBeenCalledWith('bg_school');
    expect(onDeleteSprite).not.toHaveBeenCalled();
  });

  it('TC-05: inline "Rename…" inside Edit Asset keeps modal open with new id, preserves unsaved Category, and Save Changes saves the new id', async () => {
    let currentAssets = [...libraryAssets];
    const onUpdateAsset = vi.fn();
    let rerenderPane: ReturnType<typeof render>['rerender'] | null = null;
    const buildPane = (
      assets: AssetRef[],
      onRenameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>,
    ) => (
      <AssetLibraryPane
        project={makeLibraryProject(assets)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onUpdateAsset={onUpdateAsset}
        onDeleteAsset={vi.fn()}
        onDeleteSprite={vi.fn()}
        onRenameAsset={onRenameAsset}
        onRenameSprite={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
        onInsertSnippet={vi.fn()}
      />
    );
    const onRenameAsset = vi.fn(
      async (oldId: string, newId: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => (a.id === oldId ? { ...a, id: newId } : a));
        rerenderPane?.(buildPane(currentAssets, onRenameAsset));
        return { ok: true };
      },
    );
    const utils = render(buildPane(currentAssets, onRenameAsset));
    rerenderPane = utils.rerender;

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit asset…' }));
    const edit = screen.getByRole('dialog', { name: 'Edit Asset · bg_school' });

    const catSelect = within(edit).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
    const uiOption = Array.from(catSelect.options).find(o => o.textContent?.trim() === 'UI');
    if (!uiOption) throw new Error('Category option "UI" not found');
    fireEvent.change(catSelect, { target: { value: uiOption.value } });

    fireEvent.click(within(edit).getByRole('button', { name: 'Rename…' }));

    expect(screen.queryByRole('dialog', { name: 'Rename asset' })).not.toBeInTheDocument();
    const input = within(edit).getByRole('textbox');
    expect(input).toHaveValue('bg_school');
    fireEvent.change(input, { target: { value: 'bg_hall' } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Apply' }));

    expect(onRenameAsset).toHaveBeenCalledWith('bg_school', 'bg_hall');
    const updatedEdit = await screen.findByRole('dialog', { name: 'Edit Asset · bg_hall' });
    expect(within(updatedEdit).queryByRole('textbox')).not.toBeInTheDocument();
    expect(
      (within(updatedEdit).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value,
    ).toBe('ui');

    fireEvent.click(within(updatedEdit).getByRole('button', { name: 'Save Changes' }));
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'bg_hall', category: 'ui' }),
      undefined,
    );
    expect(screen.queryByRole('dialog', { name: 'Edit Asset · bg_hall' })).not.toBeInTheDocument();
  });
});

describe('TC-29 (goldfish F1): jumping to a reference from the gallery', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('TC-29 (goldfish F1): clicking a reference row in Delete opened from the gallery closes the gallery and jumps', () => {
    const usage = makeUsage([]);
    usage.resolvedById.set('bg_school', [
      { assetId: 'bg_school', kind: 'background', loc: { fileId: 'f1', line: 1, col: 12 } },
    ]);
    const onJumpToReference = vi.fn();
    render(
      <AssetLibraryPane
        project={makeLibraryProject()}
        assetUsage={usage}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
        onJumpToReference={onJumpToReference}
      />,
    );

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete…' }));
    const del = screen.getByRole('dialog', { name: 'Delete Asset' });
    fireEvent.click(within(del).getByRole('button', { name: 'main.vns · L1' }));

    expect(onJumpToReference).toHaveBeenCalledWith({ fileId: 'f1', line: 1, column: 12 });
    expect(screen.queryByRole('dialog', { name: 'Delete Asset' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Expanded Asset Studio' })).not.toBeInTheDocument();
  });
});

// ==========================================================================
// TC-41 (TASK-asset-identity, Pha C3b): nối modal Edit Sprite vào pane
// AC-34; mục "Pha C3b › Làm rõ khi vào pha (2026-12-07)" › Lối mở, Pane lưu.
// ==========================================================================

function renderLibraryForEditSprite() {
  const handlers = {
    onAddAsset: vi.fn<(asset: AssetRef, fileBlob?: Blob) => void>(),
    onUpdateAsset: vi.fn<(asset: AssetRef, fileBlob?: Blob) => void>(),
    onDeleteAsset: vi.fn<(assetId: string) => void>(),
    onDeleteSprite: vi.fn<(spriteName: string) => void>(),
    onRenameAsset: vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true })),
    onRenameSprite: vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true })),
  };
  render(
    <AssetLibraryPane
      project={makeLibraryProject()}
      assetUsage={makeUsage([])}
      assetUsageStale={false}
      onInsertSnippet={vi.fn()}
      {...handlers}
    />,
  );
  return handlers;
}

function openEditSpriteFromMenu(name: string): HTMLElement {
  openSpriteActions(name);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit sprite…' }));
  return screen.getByRole('dialog', { name: `Edit Sprite · ${name}` });
}

function changeFileInDialog(dialog: HTMLElement, file: File): void {
  const input = dialog.querySelector('input[type="file"]');
  if (!input) throw new Error('File input not found in edit sprite dialog');
  fireEvent.change(input, { target: { files: [file] } });
}

describe('TC-41 pane wiring', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('TC-41: the Sprite actions menu starts with "Edit sprite…", which opens "Edit Sprite · alice"', () => {
    renderLibraryForEditSprite();

    openSpriteActions('alice');
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items[0]).toHaveAccessibleName('Edit sprite…');

    fireEvent.click(items[0]!);

    const dialog = screen.getByRole('dialog', { name: 'Edit Sprite · alice' });
    expect(dialog).toHaveTextContent('Variants (3)');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('TC-41: gallery "Edit alice.happy" opens Edit Sprite with happy selected, not the plain Edit Asset modal', () => {
    renderLibraryForEditSprite();

    const gallery = openGallery();
    const card = within(gallery).getByRole('group', { name: 'Sprite alice' });
    fireEvent.click(within(card).getByRole('button', { name: 'happy' }));
    fireEvent.click(within(gallery).getByRole('button', { name: 'Edit alice.happy' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit Sprite · alice' });
    expect(within(dialog).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.queryByRole('dialog', { name: 'Edit Asset · alice.happy' }),
    ).not.toBeInTheDocument();
  });

  it('TC-41: Save Changes in Edit Sprite calls onUpdateAsset once per changed variant and closes', () => {
    const { onUpdateAsset, onAddAsset } = renderLibraryForEditSprite();
    const happyFile = new File(['x'.repeat(3000)], 'happy.webp', { type: 'image/webp' });
    const sadFile = new File(['x'.repeat(4000)], 'sad.webp', { type: 'image/webp' });

    const editSprite = openEditSpriteFromMenu('alice');
    fireEvent.click(within(editSprite).getByRole('button', { name: 'happy' }));
    changeFileInDialog(editSprite, happyFile);
    fireEvent.click(within(editSprite).getByRole('button', { name: 'sad' }));
    changeFileInDialog(editSprite, sadFile);
    fireEvent.click(within(editSprite).getByRole('button', { name: 'Save Changes' }));

    expect(onAddAsset).not.toHaveBeenCalled();
    expect(onUpdateAsset).toHaveBeenCalledTimes(2);
    const saved = new Map(onUpdateAsset.mock.calls.map(([a, blob]) => [a.id, { a, blob }]));
    expect(saved.get('alice.happy')?.a.ext).toBe('webp');
    expect(saved.get('alice.happy')?.blob).toBe(happyFile);
    expect(saved.get('alice.sad')?.a.sizeBytes).toBe(sadFile.size);
    expect(saved.get('alice.sad')?.blob).toBe(sadFile);
    expect(screen.queryByRole('dialog', { name: 'Edit Sprite · alice' })).not.toBeInTheDocument();
  });

  it('TC-41: "Delete Sprite…" in Edit Sprite opens "Delete sprite alice"; confirming deletes and closes Edit Sprite', () => {
    const { onDeleteSprite, onDeleteAsset } = renderLibraryForEditSprite();

    const editSprite = openEditSpriteFromMenu('alice');
    fireEvent.click(within(editSprite).getByRole('button', { name: 'Delete Sprite…' }));

    const del = screen.getByRole('dialog', { name: 'Delete sprite alice' });
    fireEvent.click(within(del).getByTestId('btn-confirm-delete-asset'));

    expect(onDeleteSprite).toHaveBeenCalledTimes(1);
    expect(onDeleteSprite).toHaveBeenCalledWith('alice');
    expect(onDeleteAsset).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Delete sprite alice' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit Sprite · alice' })).not.toBeInTheDocument();
  });
  it('TC-05: inline "Rename variant…" in Edit Sprite preserves pending file edit, keeps modal open on the renamed variant, and Save Changes saves the new key', async () => {
    let currentAssets = [...libraryAssets];
    const onUpdateAsset = vi.fn();
    const buildPane = (
      assets: AssetRef[],
      onRenameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>,
    ) => (
      <AssetLibraryPane
        project={makeLibraryProject(assets)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onUpdateAsset={onUpdateAsset}
        onDeleteAsset={vi.fn()}
        onDeleteSprite={vi.fn()}
        onRenameAsset={onRenameAsset}
        onRenameSprite={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
        onInsertSnippet={vi.fn()}
      />
    );
    let rerenderPane: ReturnType<typeof render>['rerender'] | null = null;
    const onRenameAsset = vi.fn(
      async (oldId: string, newId: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => (a.id === oldId ? { ...a, id: newId } : a));
        rerenderPane?.(buildPane(currentAssets, onRenameAsset));
        return { ok: true };
      },
    );
    const utils = render(buildPane(currentAssets, onRenameAsset));
    rerenderPane = utils.rerender;

    const editSprite = openEditSpriteFromMenu('alice');
    fireEvent.click(within(editSprite).getByRole('button', { name: 'happy' }));
    const joyfulFile = new File(['x'.repeat(2048)], 'joyful.webp', { type: 'image/webp' });
    changeFileInDialog(editSprite, joyfulFile);
    expect(editSprite).toHaveTextContent('WEBP · 2 KB');

    fireEvent.click(within(editSprite).getByRole('button', { name: 'Rename variant…' }));

    expect(screen.queryByRole('dialog', { name: 'Rename variant' })).not.toBeInTheDocument();
    const input = within(editSprite).getByRole('textbox');
    expect(input).toHaveValue('happy');
    fireEvent.change(input, { target: { value: 'joyful' } });
    fireEvent.click(within(editSprite).getByRole('button', { name: 'Apply' }));

    expect(onRenameAsset).toHaveBeenCalledWith('alice.happy', 'alice.joyful');
    const reopened = screen.getByRole('dialog', { name: 'Edit Sprite · alice' });
    await waitFor(() => {
      expect(within(reopened).queryByRole('textbox')).not.toBeInTheDocument();
      expect(within(reopened).getByRole('button', { name: 'joyful' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
    expect(within(reopened).queryByRole('button', { name: 'happy' })).not.toBeInTheDocument();
    expect(reopened).toHaveTextContent('WEBP · 2 KB');

    fireEvent.click(within(reopened).getByRole('button', { name: 'Save Changes' }));
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'alice.joyful', ext: 'webp', sizeBytes: joyfulFile.size }),
      joyfulFile,
    );
  });

  it('TC-41 (goldfish F1): jumping to a reference from Delete variant in Edit Sprite closes Edit Sprite', () => {
    const usage = makeUsage([]);
    usage.resolvedById.set('alice.happy', [
      { assetId: 'alice.happy', kind: 'sprite', loc: { fileId: 'f1', line: 1, col: 6 } },
    ]);
    const onJumpToReference = vi.fn();
    render(
      <AssetLibraryPane
        project={makeLibraryProject()}
        assetUsage={usage}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
        onJumpToReference={onJumpToReference}
      />,
    );

    const editSprite = openEditSpriteFromMenu('alice');
    fireEvent.click(within(editSprite).getByRole('button', { name: 'happy' }));
    fireEvent.click(within(editSprite).getByRole('button', { name: 'Delete variant…' }));
    const del = screen.getByRole('dialog', { name: 'Delete Asset' });
    fireEvent.click(within(del).getByRole('button', { name: 'main.vns · L1' }));

    expect(onJumpToReference).toHaveBeenCalledWith({ fileId: 'f1', line: 1, column: 6 });
    expect(screen.queryByRole('dialog', { name: 'Delete Asset' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit Sprite · alice' })).not.toBeInTheDocument();
  });

  it('TC-05: inline "Rename sprite…" in Edit Sprite updates title, keeps the selected variant and pending file edit across rename, and Save Changes saves the new sprite key', async () => {
    let currentAssets = [...libraryAssets];
    const onUpdateAsset = vi.fn();
    const buildPane = (
      assets: AssetRef[],
      onRenameSprite: (oldName: string, newName: string) => Promise<RenameAssetResult>,
    ) => (
      <AssetLibraryPane
        project={makeLibraryProject(assets)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onUpdateAsset={onUpdateAsset}
        onRenameAsset={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
        onRenameSprite={onRenameSprite}
      />
    );
    let rerenderPane: ReturnType<typeof render>['rerender'] | null = null;
    const onRenameSprite = vi.fn(
      async (oldName: string, newName: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => {
          const { sprite, variant } = parseAssetId(a.id);
          if (a.category !== 'sprite' || sprite !== oldName) return a;
          return { ...a, id: variant === undefined ? newName : `${newName}.${variant}` };
        });
        rerenderPane?.(buildPane(currentAssets, onRenameSprite));
        return { ok: true };
      },
    );
    const utils = render(buildPane(currentAssets, onRenameSprite));
    rerenderPane = utils.rerender;

    const editSprite = openEditSpriteFromMenu('alice');
    fireEvent.click(within(editSprite).getByRole('button', { name: 'happy' }));
    const happyFile = new File(['x'.repeat(3072)], 'alicia_happy.webp', { type: 'image/webp' });
    changeFileInDialog(editSprite, happyFile);
    expect(editSprite).toHaveTextContent('WEBP · 3 KB');

    fireEvent.click(within(editSprite).getByRole('button', { name: 'Rename sprite…' }));

    expect(screen.queryByRole('dialog', { name: 'Rename sprite' })).not.toBeInTheDocument();
    const input = within(editSprite).getByRole('textbox');
    expect(input).toHaveValue('alice');
    fireEvent.change(input, { target: { value: 'alicia' } });
    fireEvent.click(within(editSprite).getByRole('button', { name: 'Apply' }));

    expect(onRenameSprite).toHaveBeenCalledWith('alice', 'alicia');
    const reopened = await screen.findByRole('dialog', { name: 'Edit Sprite · alicia' });
    expect(within(reopened).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(reopened).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(reopened).toHaveTextContent('WEBP · 3 KB');

    fireEvent.click(within(reopened).getByRole('button', { name: 'Save Changes' }));
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'alicia.happy', ext: 'webp', sizeBytes: happyFile.size }),
      happyFile,
    );
  });

  it('TC-07: "+ Add variants…" in Edit Sprite opens inline add-variants panel (not Import Assets), calls onAddAsset per variant, and selects the first added variant', () => {
    let currentAssets = [...libraryAssets];
    let rerenderPane: ReturnType<typeof render>['rerender'] | null = null;
    const onAddAsset = vi.fn((newAsset: AssetRef) => {
      currentAssets = [...currentAssets, newAsset];
      rerenderPane?.(buildPane(currentAssets));
    });
    const buildPane = (assets: AssetRef[]) => (
      <AssetLibraryPane
        project={makeLibraryProject(assets)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={onAddAsset}
        onUpdateAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
        onDeleteSprite={vi.fn()}
        onRenameAsset={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
        onRenameSprite={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
        onInsertSnippet={vi.fn()}
      />
    );
    const utils = render(buildPane(currentAssets));
    rerenderPane = utils.rerender;

    const clicked: HTMLInputElement[] = [];
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement,
    ) {
      clicked.push(this);
    });
    try {
      const editSprite = openEditSpriteFromMenu('alice');
      fireEvent.click(within(editSprite).getByRole('button', { name: /^\+?\s*Add variants…$/ }));

      const picker = clicked.find(el => el.type === 'file');
      expect(picker).toBeDefined();
      expect(picker!.multiple).toBe(true);

      const smile = new File(['a'], 'smile.png', { type: 'image/png' });
      const wink = new File(['b'], 'wink.png', { type: 'image/png' });
      fireEvent.change(picker!, { target: { files: [smile, wink] } });

      expect(screen.queryByRole('dialog', { name: 'Import Assets' })).not.toBeInTheDocument();

      const addBtn = within(editSprite).getByRole('button', { name: 'Add 2 variants' });
      fireEvent.click(addBtn);

      expect(onAddAsset).toHaveBeenCalledTimes(2);
      expect(onAddAsset).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ id: 'alice.smile', category: 'sprite', ext: 'png' }),
        smile,
      );
      expect(onAddAsset).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ id: 'alice.wink', category: 'sprite', ext: 'png' }),
        wink,
      );

      expect(within(editSprite).queryByRole('button', { name: /^Add\b/i })).not.toBeInTheDocument();
      const updatedDialog = screen.getByRole('dialog', { name: 'Edit Sprite · alice' });
      expect(within(updatedDialog).getByRole('button', { name: 'smile' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(within(updatedDialog).getByRole('button', { name: 'wink' })).toBeInTheDocument();
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('TC-05 regression (F1): Edit Asset keeps unsaved Category when project.assets updates 1 tick after onRenameAsset resolves', async () => {
    const renamedAssets = libraryAssets.map(a =>
      a.id === 'bg_school' ? { ...a, id: 'bg_hall' } : a,
    );
    const onUpdateAsset = vi.fn();
    let rerenderPane: ReturnType<typeof render>['rerender'] | null = null;
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
    const buildPane = (assets: AssetRef[]) => (
      <AssetLibraryPane
        project={makeLibraryProject(assets)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onUpdateAsset={onUpdateAsset}
        onDeleteAsset={vi.fn()}
        onDeleteSprite={vi.fn()}
        onRenameAsset={onRenameAsset}
        onRenameSprite={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
      />
    );
    const utils = render(buildPane(libraryAssets));
    rerenderPane = utils.rerender;

    const gallery = openGallery();
    const menu = openAssetActions('bg_school', gallery);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit asset…' }));
    const edit = screen.getByRole('dialog', { name: 'Edit Asset · bg_school' });

    const catSelect = within(edit).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
    const uiOption = Array.from(catSelect.options).find(o => o.textContent?.trim() === 'UI');
    if (!uiOption) throw new Error('Category option "UI" not found');
    fireEvent.change(catSelect, { target: { value: uiOption.value } });

    fireEvent.click(within(edit).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(edit).getByRole('textbox'), { target: { value: 'bg_hall' } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Apply' }));

    // Render 1: onRenameAsset resolved before project.assets updates -> EditAssetModal receives fallback bg_hall
    const updatedEdit = await screen.findByRole('dialog', { name: 'Edit Asset · bg_hall' });
    // Render 2: parent delivers new project.assets with real bg_hall object reference
    rerenderPane(buildPane(renamedAssets));

    const postSyncEdit = screen.getByRole('dialog', { name: 'Edit Asset · bg_hall' });
    expect(
      (within(postSyncEdit).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value,
    ).toBe('ui');

    fireEvent.click(within(updatedEdit).getByRole('button', { name: 'Save Changes' }));
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'bg_hall', category: 'ui' }),
      undefined,
    );
  });

  it('TC-05 regression (F2): in-flight variant rename in Edit Sprite does not overwrite another sprite opened before promise resolves', async () => {
    const assetsWithBob: AssetRef[] = [
      ...libraryAssets,
      { id: 'bob', category: 'sprite', ext: 'png', storageUrl: 'blob:bob', sizeBytes: 30_000 },
    ];
    let resolveRename!: (result: RenameAssetResult) => void;
    const onRenameAsset = vi.fn(
      () =>
        new Promise<RenameAssetResult>(resolve => {
          resolveRename = resolve;
        }),
    );

    render(
      <AssetLibraryPane
        project={makeLibraryProject(assetsWithBob)}
        assetUsage={makeUsage([])}
        assetUsageStale={false}
        onAddAsset={vi.fn()}
        onUpdateAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
        onDeleteSprite={vi.fn()}
        onRenameAsset={onRenameAsset}
        onRenameSprite={vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }))}
      />,
    );

    const aliceDialog = openEditSpriteFromMenu('alice');
    fireEvent.click(within(aliceDialog).getByRole('button', { name: 'happy' }));
    fireEvent.click(within(aliceDialog).getByRole('button', { name: 'Rename variant…' }));
    fireEvent.change(within(aliceDialog).getByRole('textbox'), { target: { value: 'joyful' } });
    fireEvent.click(within(aliceDialog).getByRole('button', { name: 'Apply' }));

    // Close alice while rename promise is pending, then open bob
    fireEvent.click(within(aliceDialog).getByRole('button', { name: 'Close edit sprite dialog' }));
    expect(screen.queryByRole('dialog', { name: 'Edit Sprite · alice' })).not.toBeInTheDocument();

    openEditSpriteFromMenu('bob');
    expect(screen.getByRole('dialog', { name: 'Edit Sprite · bob' })).toBeInTheDocument();

    await act(async () => {
      resolveRename({ ok: true });
      await Promise.resolve();
    });
    await waitFor(() => expect(onRenameAsset).toHaveBeenCalledTimes(1));

    expect(screen.getByRole('dialog', { name: 'Edit Sprite · bob' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit Sprite · alice' })).not.toBeInTheDocument();
  });
});

// ==========================================================================
// TC-30 (TASK-asset-identity, Pha C4a): quick-fix "Import" mở bộ chọn file ngay,
// điền sẵn id/category cho file đầu tiên (AC-26).
// ==========================================================================

describe('TC-30 pane quick-fix', () => {
  const emptyProject: Project = {
    id: 'proj-qf',
    title: 'Quick-fix project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    files: [],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };

  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  function spyPickerClicks() {
    const clicked: HTMLInputElement[] = [];
    const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement,
    ) {
      clicked.push(this);
    });
    return { clicked, spy };
  }

  function lastFilePicker(clicked: HTMLInputElement[]): HTMLInputElement {
    const picker = [...clicked].reverse().find(el => el.type === 'file');
    if (!picker) throw new Error('No file picker was clicked');
    return picker;
  }

  it('TC-30: opening the picker for a request reports it once through onQuickFixPickerOpened', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      const onQuickFixPickerOpened = vi.fn<(requestId: number) => void>();
      const { rerender } = render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onQuickFixPickerOpened={onQuickFixPickerOpened}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(1);
      expect(onQuickFixPickerOpened).toHaveBeenCalledTimes(1);
      expect(onQuickFixPickerOpened).toHaveBeenCalledWith(1);

      rerender(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1, pickerOpened: true }}
          onQuickFixPickerOpened={onQuickFixPickerOpened}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(1);
      expect(onQuickFixPickerOpened).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('TC-30: a pane mounted again (tab switch) for a request whose picker was already opened does not open it again but keeps the banner', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1, pickerOpened: true }}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(0);
      expect(screen.getByText('Uncreated: bob.sad')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('btn-quickfix-create-asset'));
      const picker = lastFilePicker(clicked);
      fireEvent.change(picker, {
        target: { files: [new File(['img'], 'x.png', { type: 'image/png' })] },
      });
      const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
      expect(within(dialog).getByLabelText('Sprite name for x.png')).toHaveValue('bob');
    } finally {
      spy.mockRestore();
    }
  });

  it('TC-30: a new quick-fix request opens the multi-file picker right away and prefills the first file', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onAddAsset={vi.fn()}
        />,
      );

      expect(clicked.filter(el => el.type === 'file')).toHaveLength(1);
      const picker = lastFilePicker(clicked);
      expect(picker.multiple).toBe(true);
      // Chưa chọn file thì chưa có bảng duyệt.
      expect(screen.queryByRole('dialog', { name: 'Import Assets' })).not.toBeInTheDocument();

      const file = new File(['img'], 'x.png', { type: 'image/png' });
      fireEvent.change(picker, { target: { files: [file] } });

      const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
      expect(within(dialog).getByLabelText('Category for x.png')).toHaveValue('sprite');
      expect(within(dialog).getByLabelText('Sprite name for x.png')).toHaveValue('bob');
      expect(within(dialog).getByLabelText('Variant name for x.png')).toHaveValue('sad');
    } finally {
      spy.mockRestore();
    }
  });

  it('TC-30: a new requestId for the same id opens the picker again; rerender with the same requestId does not', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      const { rerender } = render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(1);

      rerender(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(1);

      rerender(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 2 }}
          onAddAsset={vi.fn()}
        />,
      );
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('TC-30: the "Uncreated: bob.sad" banner stays, and its "Import…" button also carries the prefill', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onAddAsset={vi.fn()}
        />,
      );

      // Người dùng huỷ bộ chọn mở tự động (không có change): banner vẫn còn để mở lại.
      const badge = screen.getByTestId('quickfix-pending-badge');
      expect(badge).toHaveTextContent('Uncreated: bob.sad');

      const before = clicked.filter(el => el.type === 'file').length;
      fireEvent.click(within(badge).getByRole('button', { name: 'Import…' }));
      expect(clicked.filter(el => el.type === 'file')).toHaveLength(before + 1);

      const file = new File(['img'], 'x.png', { type: 'image/png' });
      fireEvent.change(lastFilePicker(clicked), { target: { files: [file] } });

      const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
      expect(within(dialog).getByLabelText('Sprite name for x.png')).toHaveValue('bob');
      expect(within(dialog).getByLabelText('Variant name for x.png')).toHaveValue('sad');
    } finally {
      spy.mockRestore();
    }
  });

  it('TC-30: only the first of several picked files is prefilled', () => {
    const { clicked, spy } = spyPickerClicks();
    try {
      render(
        <AssetLibraryPane
          project={emptyProject}
          quickFixAsset={{ id: 'bob.sad', category: 'sprite', requestId: 1 }}
          onAddAsset={vi.fn()}
        />,
      );

      const files = [
        new File(['a'], 'x.png', { type: 'image/png' }),
        new File(['b'], 'bg_room.png', { type: 'image/png' }),
      ];
      fireEvent.change(lastFilePicker(clicked), { target: { files } });

      const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
      expect(within(dialog).getByLabelText('Sprite name for x.png')).toHaveValue('bob');
      expect(within(dialog).getByLabelText('Asset ID for bg_room.png')).toHaveValue('bg_room');
    } finally {
      spy.mockRestore();
    }
  });
});

// ==========================================================================
// Asset actions menu (`...`) & right-click context menu (sidetab + Gallery)
// ==========================================================================

describe('Asset actions menu and right-click context menu', () => {
  beforeEach(() => {
    useEditorUIStore.setState({ assetLibraryFilter: { ...DEFAULT_FILTER } });
  });

  it('shows "..." Asset actions menu with Edit asset…, Rename…, Delete… for background, UI, and audio in sidetab and Gallery', () => {
    renderLibraryWithActions();

    for (const id of ['bg_school', 'btn_start', 'theme_opening', 'click', 'voice_01']) {
      const card = screen.getByTestId(`asset-item-${id}`);
      expect(
        within(card).getByRole('button', { name: `Asset actions for ${id}` }),
      ).toBeInTheDocument();
    }

    const menu = openAssetActions('btn_start');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map(el => el.textContent?.trim()),
    ).toEqual(['Edit asset…', 'Rename…', 'Delete…']);

    // Gallery replaces loose Edit/Delete buttons on non-sprite assets, while Sprite cards keep theirs.
    const gallery = openGallery();
    expect(
      within(gallery).queryByRole('button', { name: 'Edit bg_school' }),
    ).not.toBeInTheDocument();
    expect(
      within(gallery).queryByRole('button', { name: 'Delete bg_school' }),
    ).not.toBeInTheDocument();
    expect(
      within(gallery).getByRole('button', { name: 'Asset actions for bg_school' }),
    ).toBeInTheDocument();
    expect(within(gallery).getByRole('button', { name: 'Edit alice' })).toBeInTheDocument();
    expect(within(gallery).getByRole('button', { name: 'Delete alice' })).toBeInTheDocument();
  });

  it('runs Edit asset…, Rename…, and Delete… directly from the sidetab Asset actions menu', async () => {
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
    const { onDeleteAsset } = renderLibraryWithActions({ onRenameAsset });

    // Edit asset…
    fireEvent.click(
      within(openAssetActions('bg_school')).getByRole('menuitem', { name: 'Edit asset…' }),
    );
    const edit = screen.getByRole('dialog', { name: 'Edit Asset · bg_school' });
    fireEvent.click(within(edit).getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('dialog', { name: 'Edit Asset · bg_school' }),
    ).not.toBeInTheDocument();

    // Rename…
    fireEvent.click(
      within(openAssetActions('theme_opening')).getByRole('menuitem', { name: 'Rename…' }),
    );
    const rename = screen.getByRole('dialog', { name: 'Rename asset' });
    fireEvent.change(within(rename).getByLabelText('New ID'), { target: { value: 'bgm_main' } });
    fireEvent.click(within(rename).getByRole('button', { name: 'Apply' }));
    expect(onRenameAsset).toHaveBeenCalledWith('theme_opening', 'bgm_main');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Rename asset' })).not.toBeInTheDocument();
    });

    // Delete…
    fireEvent.click(
      within(openAssetActions('btn_start')).getByRole('menuitem', { name: 'Delete…' }),
    );
    const del = screen.getByRole('dialog', { name: 'Delete Asset' });
    fireEvent.click(within(del).getByTestId('btn-confirm-delete-asset'));
    expect(onDeleteAsset).toHaveBeenCalledWith('btn_start');
  });

  it('right-clicking a non-sprite asset opens the context menu at cursor coordinates (clamped to viewport)', () => {
    renderLibraryWithActions();

    const card = screen.getByTestId('asset-item-theme_opening');
    const notCancelled = fireEvent.contextMenu(card, {
      clientX: 140,
      clientY: 220,
    });
    expect(notCancelled).toBe(false);

    const menu = screen.getByRole('menu');
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.left).toBe('140px');
    expect(menu.style.top).toBe('220px');
    expect(menu.className).toContain('bg-tf-chrome-card');
    expect(menu.className).toContain('border-tf-chrome-input-border');
    expect(menu.className).toContain('rounded-[7px]');
    expect(menu.className).toContain('shadow-tf-float');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map(el => el.textContent?.trim()),
    ).toEqual(['Edit asset…', 'Rename…', 'Delete…']);

    // Near bottom-right viewport edge: menu stays clamped inside viewport.
    fireEvent.contextMenu(screen.getByTestId('asset-item-bg_school'), {
      clientX: window.innerWidth - 10,
      clientY: window.innerHeight - 10,
    });
    const clampedMenu = screen.getByRole('menu');
    expect(parseInt(clampedMenu.style.left, 10)).toBeLessThanOrEqual(window.innerWidth - 160);
    expect(parseInt(clampedMenu.style.top, 10)).toBeLessThanOrEqual(window.innerHeight - 100);
  });

  it('right-clicking a Sprite variant pill selects that variant and opens Sprite actions at cursor; right-clicking elsewhere keeps current variant', () => {
    renderLibraryWithActions();

    const aliceCard = spriteCard('alice');
    fireEvent.contextMenu(within(aliceCard).getByRole('button', { name: 'happy' }), {
      clientX: 180,
      clientY: 260,
    });

    const menu = screen.getByRole('menu');
    expect(menu.style.left).toBe('180px');
    expect(menu.style.top).toBe('260px');
    expect(menu.className).toContain('bg-tf-chrome-card');
    expect(menu.className).toContain('shadow-tf-float');
    expect(within(menu).getByText('Selected: happy')).toBeInTheDocument();
    expect(within(aliceCard).getByRole('button', { name: 'happy' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Clicking variant sad, then right-clicking card container keeps sad selected.
    fireEvent.click(within(aliceCard).getByRole('button', { name: 'sad' }));
    fireEvent.contextMenu(aliceCard, { clientX: 90, clientY: 110 });
    const cardMenu = screen.getByRole('menu');
    expect(within(cardMenu).getByText('Selected: sad')).toBeInTheDocument();
  });

  it('Escape closes an open asset context menu first before closing the Gallery, and scroll dismisses context menus', () => {
    renderLibraryWithActions();

    const gallery = openGallery();
    const bgCard = within(gallery).getByTestId('asset-item-bg_school');
    fireEvent.contextMenu(bgCard, { clientX: 200, clientY: 150 });
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(bgCard, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Expanded Asset Studio' })).toBeInTheDocument();

    // Scroll closes fixed context menu.
    fireEvent.contextMenu(bgCard, { clientX: 200, clientY: 150 });
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.scroll(window);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('uses solid preview frames without checkerboard, dashed borders for unused cards/variants, and highlights selected cards', () => {
    render(
      <AssetLibraryPane
        project={makeLibraryProject([
          lib('bg_used', 'background', 100_000),
          lib('bg_unused', 'background', 100_000),
          lib('alice.default', 'sprite', 50_000),
          lib('alice.sad', 'sprite', 50_000),
          lib('bob.default', 'sprite', 50_000),
          lib('sfx_unused', 'sfx', 10_000),
        ])}
        assetUsage={makeUsage(['bg_unused', 'alice.sad', 'bob.default', 'sfx_unused'])}
        onAddAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
      />,
    );

    const usedBgCard = screen.getByTestId('asset-item-bg_used');
    const unusedBgCard = screen.getByTestId('asset-item-bg_unused');
    const bgZoomBtn = within(usedBgCard).getByRole('button', { name: 'Zoom bg_used' });
    expect(bgZoomBtn.className).toContain('bg-tf-chrome-bg');
    expect(bgZoomBtn.className).not.toContain('tf-checker-thumb');
    expect(within(usedBgCard).getByRole('img', { name: 'bg_used' }).className).toContain(
      'object-cover',
    );
    expect(usedBgCard.className).not.toContain('border-dashed');
    expect(unusedBgCard.className).toContain('border-dashed');
    expect(unusedBgCard.className).toContain('border-tf-warning-bd');

    expect(screen.getByTestId('asset-item-sfx_unused').className).toContain('border-dashed');

    const aliceCard = spriteCard('alice');
    expect(aliceCard.className).toContain('tf-sprite-sidetab-card');
    expect(aliceCard.className).not.toContain('flex-col');
    const spriteThumbBtn = within(aliceCard).getByRole('button', {
      name: 'Inspect alice.default',
    });
    expect(spriteThumbBtn.className).toContain('bg-tf-chrome-bg');
    expect(spriteThumbBtn.className).toContain('h-[128px]');
    expect(spriteThumbBtn.className).toContain('w-[96px]');
    expect(spriteThumbBtn.className).not.toContain('tf-checker-portrait');
    expect(within(aliceCard).getByRole('img', { name: 'alice.default' }).className).toContain(
      'object-cover',
    );
    expect(aliceCard.className).not.toContain('border-dashed');
    expect(within(aliceCard).getByRole('button', { name: 'sad' }).className).toContain(
      'border-dashed',
    );

    expect(spriteCard('bob').className).toContain('border-dashed');

    fireEvent.click(screen.getByTestId('btn-select-assets'));
    fireEvent.click(within(usedBgCard).getByRole('checkbox', { name: 'Select bg_used' }));
    expect(usedBgCard.className).toContain('border-tf-chrome-active-bd');
  });

  it('renders light-paper theme in Expanded Asset Studio Gallery including paper bulk bar while keeping dark chrome in sidetab', () => {
    render(
      <AssetLibraryPane
        project={makeLibraryProject([
          lib('bg_used', 'background', 100_000),
          lib('alice.default', 'sprite', 50_000),
          lib('bgm_theme', 'bgm', 80_000),
        ])}
        assetUsage={makeUsage([])}
        onAddAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
      />,
    );

    // Sidetab uses dark chrome surfaces.
    expect(screen.getByTestId('asset-item-bg_used').className).toContain('bg-tf-chrome-card');

    // Open Expanded Gallery Modal.
    fireEvent.click(screen.getByRole('button', { name: 'Expand asset gallery' }));
    const gallery = screen.getByRole('dialog', { name: 'Expanded Asset Studio' });
    const modalPanel = gallery.firstElementChild as HTMLElement;
    expect(modalPanel.className).toContain('bg-tf-canvas');
    expect(modalPanel.className).toContain('max-w-[1040px]');

    const categoryNav = within(gallery).getByRole('navigation', { name: 'Filter by Category' });
    expect(categoryNav.className).toContain('bg-tf-sidetab');
    const allFilterBtn = within(categoryNav).getByRole('button', { name: 'All' });
    expect(allFilterBtn.className).toContain('bg-tf-apricot-bg');

    const galleryBgCard = within(gallery).getByTestId('asset-item-bg_used');
    expect(galleryBgCard.className).toContain('bg-tf-card');
    expect(galleryBgCard.className).not.toContain('bg-tf-chrome-card');

    const galleryAudioCard = within(gallery).getByTestId('asset-item-bgm_theme');
    expect(galleryAudioCard.className).toContain('bg-tf-card');

    const galleryAliceCard = within(gallery).getByRole('group', { name: 'Sprite alice' });
    expect(galleryAliceCard.className).not.toContain('flex-col');
    expect(galleryAliceCard.className).not.toContain('tf-sprite-sidetab-card');
    const gallerySpriteThumbBtn = within(galleryAliceCard).getByRole('button', {
      name: 'Inspect alice.default',
    });
    expect(gallerySpriteThumbBtn.className).toContain('w-[68px]');
    expect(gallerySpriteThumbBtn.className).toContain('min-h-[74px]');
    const defaultVariant = within(galleryAliceCard).getByRole('button', { name: 'default' });
    expect(defaultVariant.className).toContain('bg-tf-apricot-bg');

    // Select mode in Gallery renders light-paper bulk action bar.
    fireEvent.click(within(gallery).getByTestId('btn-select-assets'));
    const bulkBar = within(gallery).getByTestId('asset-bulk-bar');
    expect(bulkBar).toHaveAttribute('data-tone', 'paper');
    expect(bulkBar.className).toContain('bg-tf-apricot-bg');
  });

  it('uses unified chrome dropdown menus for Add and combined Filter & Sort toolbar controls', () => {
    renderLibraryWithActions();

    fireEvent.click(screen.getByTestId('btn-add-asset'));
    const addMenu = screen.getByRole('menu');
    expect(addMenu.className).toContain('bg-tf-chrome-card');
    expect(addMenu.className).toContain('border-tf-chrome-input-border');
    expect(addMenu.className).toContain('rounded-[7px]');
    expect(addMenu.className).toContain('shadow-tf-float');
    expect(within(addMenu).getByRole('menuitem', { name: 'Files…' })).toBeInTheDocument();
    expect(within(addMenu).getByRole('menuitem', { name: 'Folder…' })).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /^Sort assets: / })).not.toBeInTheDocument();
    fireEvent.click(getFilterButton());
    const filterMenu = screen.getByRole('menu', { name: 'Filter and sort assets' });
    expect(filterMenu.className).toContain('bg-tf-chrome-card');
    expect(filterMenu.className).toContain('border-tf-chrome-input-border');
    expect(filterMenu.className).toContain('rounded-[7px]');
    expect(filterMenu.className).toContain('shadow-tf-float');
    const sortGroup = within(filterMenu).getByRole('group', { name: 'Sort' });
    const selectedSort = within(sortGroup).getByRole('menuitemradio', { checked: true });
    expect(selectedSort.className).toContain('bg-tf-chrome-active-bg');
    expect(selectedSort.className).toContain('text-tf-chrome-active-fg');
  });

  it('applies aligned h-7 responsive filter toolbar classes and scopes sidetab card classes away from Gallery', () => {
    render(
      <AssetLibraryPane
        project={makeLibraryProject([
          lib('bg_used', 'background', 100_000),
          lib('bgm_theme', 'bgm', 80_000),
        ])}
        assetUsage={makeUsage([])}
        onAddAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
      />,
    );

    const toolbarGrid = screen.getByTestId('asset-toolbar-grid');
    expect(toolbarGrid.className).toContain('grid-cols-[minmax(0,1fr)_auto]');

    const addBtn = screen.getByTestId('btn-add-asset');
    const expandBtn = screen.getByRole('button', { name: 'Expand asset gallery' });
    expect(
      addBtn.compareDocumentPosition(expandBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const filterBtn = screen.getByTestId('select-asset-category-filter');
    expect(filterBtn.className).toContain('h-7');
    expect(filterBtn.className).toContain('w-full');
    expect(screen.queryByRole('button', { name: 'Unused' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sort assets: / })).not.toBeInTheDocument();

    fireEvent.click(filterBtn);
    const filterMenu = screen.getByRole('menu', { name: 'Filter and sort assets' });
    expect(filterMenu.className).toContain('bg-tf-chrome-card');
    expect(filterMenu.className).toContain('border-tf-chrome-input-border');
    expect(within(filterMenu).getByRole('group', { name: 'Category' })).toBeInTheDocument();
    expect(within(filterMenu).getByRole('group', { name: 'Sort' })).toBeInTheDocument();
    expect(within(filterMenu).getByTestId('menu-filter-unused')).toBeInTheDocument();
    fireEvent.click(filterBtn);

    const selectBtn = screen.getByTestId('btn-select-assets');
    expect(selectBtn.className).toContain('h-7');
    expect(selectBtn.className).toContain('w-full');

    const sidetabBg = screen.getByTestId('asset-item-bg_used');
    expect(sidetabBg.className).toContain('flex-col');
    expect(sidetabBg.className).toContain('min-w-0');
    expect(sidetabBg.className).not.toContain('tf-bg-sidetab-card');
    expect(sidetabBg.parentElement?.className).toContain('tf-bg-sidetab-grid');
    expect(sidetabBg.parentElement?.className).toContain('grid-cols-2');

    const sidetabAudio = screen.getByTestId('asset-item-bgm_theme');
    expect(sidetabAudio.className).toContain('tf-audio-sidetab-card');

    fireEvent.click(screen.getByRole('button', { name: 'Expand asset gallery' }));
    const gallery = screen.getByRole('dialog', { name: 'Expanded Asset Studio' });
    const galleryBg = within(gallery).getByTestId('asset-item-bg_used');
    expect(galleryBg.parentElement?.className).not.toContain('tf-bg-sidetab-grid');

    const galleryAudio = within(gallery).getByTestId('asset-item-bgm_theme');
    expect(galleryAudio.className).not.toContain('tf-audio-sidetab-card');
  });
});
