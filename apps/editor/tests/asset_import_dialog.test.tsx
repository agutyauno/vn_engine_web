// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import {
  AssetImportDialog,
  type AssetImportItem,
  type AssetImportDialogProps,
} from '../src/components/studio/AssetImportDialog';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';

/**
 * TASK-asset-identity, Pha C1: bảng duyệt nhập (AC-19, AC-20, AC-21, AC-33).
 *
 * Nhãn truy cập của từng dòng theo bản preview vòng 4 (`design-preview/editor-design-preview.html`):
 * - "Category for <file>", "Sprite name for <file>", "Variant name for <file>", "Asset ID for <file>"
 * - "Select <file>" (checkbox chọn dòng), "Resolution for <id>" (ô Skip / Replace file của dòng Exists)
 * - mỗi dòng hiện tên file và nằm trong một hàng bảng (`<tr>` hoặc `role="row"`).
 */

function makeFile(name: string, content = 'abcd', type = 'image/png'): File {
  return new File([content], name, { type });
}

function makeAsset(id: string, category: AssetRef['category'], ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 100 };
}

function renderDialog(overrides: Partial<AssetImportDialogProps> = {}) {
  const onImport = vi.fn<(items: ReadonlyArray<AssetImportItem>) => void>();
  const onClose = vi.fn<() => void>();
  const props: AssetImportDialogProps = {
    isOpen: true,
    files: [],
    existingAssets: [],
    onImport,
    onClose,
    ...overrides,
  };
  render(<AssetImportDialog {...props} />);
  return { onImport, onClose };
}

/** Hàng bảng chứa tên file. */
function rowOf(fileName: string): HTMLElement {
  const label = screen.getByText(fileName);
  const row = label.closest('tr, [role="row"]');
  if (!(row instanceof HTMLElement)) {
    throw new Error(`No row found for ${fileName}`);
  }
  return row;
}

function importButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Import \d+ assets?$/ });
}

/** Lấy danh sách item của lần gọi onImport duy nhất. */
function importedItems(
  onImport: ReturnType<typeof vi.fn<(items: ReadonlyArray<AssetImportItem>) => void>>,
): ReadonlyArray<AssetImportItem> {
  expect(onImport).toHaveBeenCalledTimes(1);
  const items = onImport.mock.calls[0]?.[0];
  if (!items) throw new Error('onImport called without items');
  return items;
}

function itemById(items: ReadonlyArray<AssetImportItem>, id: string): AssetImportItem {
  const item = items.find(i => i.asset.id === id);
  if (!item) throw new Error(`No imported item with id ${id}`);
  return item;
}

const AC33_WARNING = /alice\W*will not be used because\W*alice\.default\W*takes priority/;

afterEach(() => {
  cleanup();
});

describe('AssetImportDialog (TASK-asset-identity Pha C1)', () => {
  describe('TC-23: review table (AC-19)', () => {
    it('TC-23: turns 3 files into 3 rows', () => {
      const files = [makeFile('bg_room.png'), makeFile('alice_happy.png'), makeFile('theme.mp3')];
      renderDialog({ files });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      const rows = files.map(f => rowOf(f.name));
      expect(new Set(rows).size).toBe(3);

      expect(screen.getByLabelText('Category for bg_room.png')).toHaveValue('background');
      expect(screen.getByLabelText('Asset ID for bg_room.png')).toHaveValue('bg_room');
      expect(screen.getByLabelText('Category for alice_happy.png')).toHaveValue('sprite');
      expect(screen.getByLabelText('Sprite name for alice_happy.png')).toHaveValue('alice');
      expect(screen.getByLabelText('Variant name for alice_happy.png')).toHaveValue('happy');
      expect(screen.getByLabelText('Category for theme.mp3')).toHaveValue('bgm');
      expect(screen.getByLabelText('Asset ID for theme.mp3')).toHaveValue('theme');

      for (const row of rows) {
        expect(within(row).getByText('Ready')).toBeInTheDocument();
      }
      expect(importButton()).toHaveTextContent('Import 3 assets');
    });

    it('TC-23: changes Category of several selected rows at once', () => {
      const files = [makeFile('bg_room.png'), makeFile('cg_end.png'), makeFile('bg_hall.png')];
      renderDialog({ files });

      fireEvent.click(screen.getByLabelText('Select bg_room.png'));
      fireEvent.click(screen.getByLabelText('Select cg_end.png'));

      expect(screen.getByText('2 selected')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Change category for selected import rows'), {
        target: { value: 'ui' },
      });

      expect(screen.getByLabelText('Category for bg_room.png')).toHaveValue('ui');
      expect(screen.getByLabelText('Category for cg_end.png')).toHaveValue('ui');
      expect(screen.getByLabelText('Category for bg_hall.png')).toHaveValue('background');
      // Đổi Category giữ id đang có.
      expect(screen.getByLabelText('Asset ID for bg_room.png')).toHaveValue('bg_room');
      expect(screen.getByLabelText('Asset ID for cg_end.png')).toHaveValue('cg_end');
    });

    it('TC-23: Import calls onImport once with only the valid rows and counts Error rows as skipped', () => {
      const room = makeFile('bg_room.png', 'abcdef');
      const hero = makeFile('alice_happy.png', 'abcdefghij');
      const notes = makeFile('notes.txt', 'xyz', 'text/plain');
      const { onImport } = renderDialog({ files: [room, hero, notes] });

      const notesRow = rowOf('notes.txt');
      expect(within(notesRow).getByText('Error')).toBeInTheDocument();
      expect(within(notesRow).getByText('Unsupported file type (.txt).')).toBeInTheDocument();

      expect(screen.getByText('1 skipped')).toBeInTheDocument();
      const button = importButton();
      expect(button).toHaveTextContent('Import 2 assets');
      expect(button).toBeEnabled();

      fireEvent.click(button);

      const items = importedItems(onImport);
      expect(items).toHaveLength(2);
      const roomItem = itemById(items, 'bg_room');
      expect(roomItem.mode).toBe('new');
      expect(roomItem.file).toBe(room);
      expect(roomItem.asset).toMatchObject({
        id: 'bg_room',
        category: 'background',
        ext: 'png',
        sizeBytes: room.size,
        storageUrl: '',
      });
      const heroItem = itemById(items, 'alice.happy');
      expect(heroItem.mode).toBe('new');
      expect(heroItem.file).toBe(hero);
      expect(heroItem.asset).toMatchObject({
        id: 'alice.happy',
        category: 'sprite',
        ext: 'png',
        sizeBytes: hero.size,
        storageUrl: '',
      });
      expect(items.some(i => i.file === notes)).toBe(false);
    });

    it('TC-23: imports the rows after a bulk Category change with the new category', () => {
      const room = makeFile('bg_room.png');
      const end = makeFile('cg_end.png');
      const notes = makeFile('notes.txt', 'x', 'text/plain');
      const { onImport } = renderDialog({ files: [room, end, notes] });

      fireEvent.click(screen.getByLabelText('Select bg_room.png'));
      fireEvent.click(screen.getByLabelText('Select cg_end.png'));
      fireEvent.change(screen.getByLabelText('Change category for selected import rows'), {
        target: { value: 'ui' },
      });
      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(items).toHaveLength(2);
      expect(itemById(items, 'bg_room').asset.category).toBe('ui');
      expect(itemById(items, 'cg_end').asset.category).toBe('ui');
    });

    it('TC-23: Cancel after editing a row asks "Discard 3 files?" and closes only on Discard', () => {
      const files = [makeFile('bg_room.png'), makeFile('bg_hall.png'), makeFile('bg_park.png')];
      const { onClose, onImport } = renderDialog({ files });

      fireEvent.change(screen.getByLabelText('Asset ID for bg_room.png'), {
        target: { value: 'bg_bedroom' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.getByText('Discard 3 files?')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByText('Discard 3 files?')).not.toBeInTheDocument();
      // Chỉnh sửa vẫn còn.
      expect(screen.getByLabelText('Asset ID for bg_room.png')).toHaveValue('bg_bedroom');

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('Discard 3 files?')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onImport).not.toHaveBeenCalled();
    });

    it('TC-23: Cancel without edits calls onClose right away', () => {
      const files = [makeFile('bg_room.png'), makeFile('bg_hall.png'), makeFile('bg_park.png')];
      const { onClose } = renderDialog({ files });

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/Discard \d+ files\?/)).not.toBeInTheDocument();
    });

    it('TC-23: focuses Cancel when opened', async () => {
      renderDialog({ files: [makeFile('bg_room.png')] });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
      });
    });

    it('TC-23: AssetLibraryPane Add picks 3 files, opens the table with 3 rows, Import calls onAddAsset per row', () => {
      const project: Project = {
        id: 'proj-import',
        title: 'Import Project',
        version: 1,
        ownerId: 'user-1',
        defaultLanguage: 'en',
        files: [],
        variables: [],
        // Thư viện còn đọc `name`/`type` kiểu cũ tới khi làm lại ở Pha C2, nên để trống.
        assets: [],
        uiScreens: [],
        customScripts: [],
      };
      const onAddAsset = vi.fn<(asset: AssetRef, fileBlob?: Blob) => void>();
      const { container } = render(<AssetLibraryPane project={project} onAddAsset={onAddAsset} />);

      // Pha D1: nút Add mở menu, mục "Files…" mở bộ chọn file. Lấy theo testid vì giờ còn
      // input chọn thư mục (cũng là input file).
      const picker = within(container).getByTestId('asset-file-input');
      expect(picker).toBeInstanceOf(HTMLInputElement);
      if (!(picker instanceof HTMLInputElement)) return;

      const clickSpy = vi.spyOn(picker, 'click').mockImplementation(() => undefined);
      fireEvent.click(screen.getByTestId('btn-add-asset'));
      fireEvent.click(screen.getByTestId('menu-add-files'));
      expect(clickSpy).toHaveBeenCalled();
      clickSpy.mockRestore();

      const files = [makeFile('bg_room.png'), makeFile('alice_happy.png'), makeFile('theme.mp3')];
      fireEvent.change(picker, { target: { files } });

      const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
      for (const f of files) {
        expect(within(dialog).getByText(f.name)).toBeInTheDocument();
      }
      expect(new Set(files.map(f => rowOf(f.name))).size).toBe(3);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Import 3 assets' }));

      expect(onAddAsset).toHaveBeenCalledTimes(3);
      const saved = onAddAsset.mock.calls.map(([asset, blob]) => ({ id: asset.id, blob }));
      expect(saved).toEqual(
        expect.arrayContaining([
          { id: 'bg_room', blob: files[0] },
          { id: 'alice.happy', blob: files[1] },
          { id: 'theme', blob: files[2] },
        ]),
      );
    });
  });

  describe('TC-24: id already exists (AC-20)', () => {
    const existingAssets = [makeAsset('bg_room', 'background', 'jpg')];

    it('TC-24: defaults existing id to Skip, leaves it out of onImport and counts it as skipped', () => {
      const files = [makeFile('bg_room.png'), makeFile('bg_hall.png'), makeFile('bg_park.png')];
      const { onImport } = renderDialog({ files, existingAssets });

      const row = rowOf('bg_room.png');
      expect(within(row).getByText('Exists')).toBeInTheDocument();
      expect(within(row).getByLabelText('Resolution for bg_room')).toHaveValue('skip');

      expect(screen.getByText('1 skipped')).toBeInTheDocument();
      expect(importButton()).toHaveTextContent('Import 2 assets');
      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(items).toHaveLength(2);
      expect(items.some(i => i.asset.id === 'bg_room')).toBe(false);
    });

    it('TC-24: offers only Skip and Replace file (no Rename)', () => {
      renderDialog({ files: [makeFile('bg_room.png')], existingAssets });

      const select = screen.getByLabelText('Resolution for bg_room');
      const options = within(select)
        .getAllByRole('option')
        .map(o => o.textContent?.trim());
      expect(options).toEqual(['Skip', 'Replace file']);
      expect(screen.queryByText(/rename/i)).not.toBeInTheDocument();
    });

    it('TC-24: Replace file imports the row with mode replace, same id and the new ext', () => {
      const room = makeFile('bg_room.png', 'abcdefgh');
      const files = [room, makeFile('bg_hall.png'), makeFile('bg_park.png')];
      const { onImport } = renderDialog({ files, existingAssets });

      fireEvent.change(screen.getByLabelText('Resolution for bg_room'), {
        target: { value: 'replace' },
      });

      expect(screen.queryByText(/\d+ skipped/)).not.toBeInTheDocument();
      expect(importButton()).toHaveTextContent('Import 3 assets');
      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(items).toHaveLength(3);
      const replaced = itemById(items, 'bg_room');
      expect(replaced.mode).toBe('replace');
      expect(replaced.file).toBe(room);
      expect(replaced.asset).toMatchObject({
        id: 'bg_room',
        category: 'background',
        ext: 'png',
        sizeBytes: room.size,
      });
      expect(itemById(items, 'bg_hall').mode).toBe('new');
    });

    it('TC-24: editing the id to an unused one clears Exists and imports it as a new asset', () => {
      const room = makeFile('bg_room.png');
      const files = [room, makeFile('bg_hall.png'), makeFile('bg_park.png')];
      const { onImport } = renderDialog({ files, existingAssets });

      fireEvent.change(screen.getByLabelText('Asset ID for bg_room.png'), {
        target: { value: 'bg_room2' },
      });

      const row = rowOf('bg_room.png');
      expect(within(row).queryByText('Exists')).not.toBeInTheDocument();
      expect(within(row).queryByLabelText(/^Resolution for/)).not.toBeInTheDocument();
      expect(within(row).getByText('Ready')).toBeInTheDocument();
      expect(importButton()).toHaveTextContent('Import 3 assets');

      fireEvent.click(importButton());

      const items = importedItems(onImport);
      const renamed = itemById(items, 'bg_room2');
      expect(renamed.mode).toBe('new');
      expect(renamed.file).toBe(room);
      expect(items.some(i => i.asset.id === 'bg_room')).toBe(false);
    });

    it('TC-24 (goldfish F2): Replace file keeps the existing category and version, only ext and size change', () => {
      const existing: AssetRef = { ...makeAsset('bg_room', 'background', 'jpg'), version: 3 };
      const room = makeFile('bg_room.png', 'abcdefgh');
      const { onImport } = renderDialog({ files: [room], existingAssets: [existing] });

      // Đổi Category của dòng sang loại ảnh khác: Replace vẫn giữ category của asset có sẵn.
      fireEvent.change(screen.getByLabelText('Category for bg_room.png'), {
        target: { value: 'ui' },
      });
      fireEvent.change(screen.getByLabelText('Resolution for bg_room'), {
        target: { value: 'replace' },
      });
      fireEvent.click(importButton());

      const replaced = itemById(importedItems(onImport), 'bg_room');
      expect(replaced.mode).toBe('replace');
      expect(replaced.asset).toEqual({
        id: 'bg_room',
        category: 'background',
        ext: 'png',
        sizeBytes: room.size,
        storageUrl: '',
        version: 3,
      });
    });

    it('TC-24 (goldfish F2): a file of the other media group cannot replace an existing asset', () => {
      const existing = [makeAsset('theme', 'bgm', 'mp3')];
      renderDialog({ files: [makeFile('theme.png')], existingAssets: existing });

      const row = rowOf('theme.png');
      expect(within(row).getByText('Error')).toBeInTheDocument();
      expect(
        within(row).getByText("File type does not match existing bgm 'theme'."),
      ).toBeInTheDocument();
      expect(within(row).queryByLabelText(/^Resolution for/)).not.toBeInTheDocument();
      expect(importButton()).toBeDisabled();
    });

    it('TC-24: two rows with the same id in this import are both Error', () => {
      const files = [makeFile('bg_a.png'), makeFile('bg_a.jpg', 'abcd', 'image/jpeg')];
      renderDialog({ files });

      for (const name of ['bg_a.png', 'bg_a.jpg']) {
        const row = rowOf(name);
        expect(within(row).getByText('Error')).toBeInTheDocument();
        expect(within(row).getByText('Duplicate ID in this import.')).toBeInTheDocument();
      }
      expect(screen.getByText('2 skipped')).toBeInTheDocument();
      expect(importButton()).toBeDisabled();
    });
  });

  describe('TC-25: fixed sprite context (AC-21)', () => {
    it('TC-25: context { sprite: alice } gives every image row the Sprite alice', () => {
      const files = [makeFile('happy.png'), makeFile('alice.png'), makeFile('alice_sad.png')];
      const { onImport } = renderDialog({ files, context: { sprite: 'alice' } });

      for (const f of files) {
        expect(screen.getByLabelText(`Category for ${f.name}`)).toHaveValue('sprite');
        expect(screen.getByLabelText(`Sprite name for ${f.name}`)).toHaveValue('alice');
      }
      expect(screen.getByLabelText('Variant name for happy.png')).toHaveValue('happy');
      expect(screen.getByLabelText('Variant name for alice.png')).toHaveValue('');
      expect(screen.getByLabelText('Variant name for alice_sad.png')).toHaveValue('sad');

      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(items.map(i => i.asset.id).sort()).toEqual(['alice', 'alice.happy', 'alice.sad']);
      for (const item of items) {
        expect(item.asset.category).toBe('sprite');
      }
    });
  });

  describe('TC-40: AC-33 shadowing in the review table', () => {
    it('TC-40: alice_default.png with an existing sprite alice is Check with the AC-33 warning and still counted', () => {
      const files = [makeFile('alice_default.png'), makeFile('bg_room.png')];
      const { onImport } = renderDialog({
        files,
        existingAssets: [makeAsset('alice', 'sprite')],
      });

      const row = rowOf('alice_default.png');
      expect(within(row).getByText('Check')).toBeInTheDocument();
      expect(row.textContent).toMatch(AC33_WARNING);
      expect(within(row).queryByText('Exists')).not.toBeInTheDocument();

      expect(importButton()).toHaveTextContent('Import 2 assets');
      expect(screen.queryByText(/\d+ skipped/)).not.toBeInTheDocument();
      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(itemById(items, 'alice.default').mode).toBe('new');
    });

    it('TC-40: alice.png and alice_default.png in the same table are both Check', () => {
      const files = [makeFile('alice.png'), makeFile('alice_default.png')];
      const { onImport } = renderDialog({ files });

      for (const name of ['alice.png', 'alice_default.png']) {
        const row = rowOf(name);
        expect(within(row).getByText('Check')).toBeInTheDocument();
        expect(row.textContent).toMatch(AC33_WARNING);
      }

      expect(importButton()).toHaveTextContent('Import 2 assets');
      expect(importButton()).toBeEnabled();
      fireEvent.click(importButton());

      const items = importedItems(onImport);
      expect(items.map(i => i.asset.id).sort()).toEqual(['alice', 'alice.default']);
    });
  });

  describe('TC-23: per-row asset previews and taller rows', () => {
    it('renders image thumbnail preview, audio play preview, and revokes object URLs on unmount', () => {
      let urlIndex = 0;
      const origCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
      const origRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
      const createMock = vi.fn(() => `blob:import-${++urlIndex}`);
      const revokeMock = vi.fn();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: createMock,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: revokeMock,
      });

      const playMock = vi.fn(() => Promise.resolve());
      const pauseMock = vi.fn();
      const audioSpy = vi.spyOn(globalThis, 'Audio').mockImplementation(
        () =>
          ({
            play: playMock,
            pause: pauseMock,
            src: '',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          }) as unknown as HTMLAudioElement,
      );

      try {
        const files = [
          makeFile('bg_room.png'),
          makeFile('alice_happy.png'),
          makeFile('theme.mp3', 'audio-bytes', 'audio/mpeg'),
          makeFile('notes.txt', 'hello', 'text/plain'),
        ];
        const { unmount } = render(
          <AssetImportDialog
            isOpen={true}
            files={files}
            existingAssets={[]}
            onImport={vi.fn()}
            onClose={vi.fn()}
          />,
        );

        // Dialog matches Expanded Asset Studio width (max-w-[1040px]), header has Preview column, and rows have h-20 w-36 preview frames.
        const dialog = screen.getByRole('dialog', { name: 'Import Assets' });
        expect(dialog.firstElementChild?.className).toContain('max-w-[1040px]');
        expect(screen.getByRole('columnheader', { name: 'Preview' })).toBeInTheDocument();

        const bgRow = rowOf('bg_room.png');
        const bgImg = within(bgRow).getByRole('img', {
          name: 'Preview bg_room.png',
        });
        expect(bgImg).toHaveAttribute('src', 'blob:import-1');
        expect(bgImg.className).toContain('object-cover');
        const previewFrame = bgImg.closest('div');
        expect(previewFrame?.className).toContain('h-20');
        expect(previewFrame?.className).toContain('w-36');

        const spriteImg = within(rowOf('alice_happy.png')).getByRole('img', {
          name: 'Preview alice_happy.png',
        });
        expect(spriteImg).toHaveAttribute('src', 'blob:import-2');
        expect(spriteImg.className).toContain('object-top');

        // Clicking image preview opens full preview lightbox; Escape closes lightbox before import modal.
        fireEvent.click(within(bgRow).getByRole('button', { name: 'Inspect bg_room.png' }));
        const lightbox = screen.getByTestId('modal-import-preview-lightbox');
        expect(within(lightbox).getByRole('img', { name: 'bg_room.png' })).toHaveAttribute(
          'src',
          'blob:import-1',
        );
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('modal-import-preview-lightbox')).toBeNull();
        expect(screen.getByRole('dialog', { name: 'Import Assets' })).toBeInTheDocument();

        // Clicking preview again and closing via close button
        fireEvent.click(within(bgRow).getByRole('button', { name: 'Inspect bg_room.png' }));
        fireEvent.click(screen.getByTestId('btn-close-import-preview'));
        expect(screen.queryByTestId('modal-import-preview-lightbox')).toBeNull();

        // Audio preview toggle
        const audioRow = rowOf('theme.mp3');
        const playBtn = within(audioRow).getByRole('button', {
          name: 'Play preview for theme.mp3',
        });
        fireEvent.click(playBtn);
        expect(audioSpy).toHaveBeenCalledWith('blob:import-3');
        expect(playMock).toHaveBeenCalled();

        const pauseBtn = within(audioRow).getByRole('button', {
          name: 'Pause preview for theme.mp3',
        });
        fireEvent.click(pauseBtn);
        expect(pauseMock).toHaveBeenCalled();

        // Unsupported row has no image or play preview button.
        const txtRow = rowOf('notes.txt');
        expect(within(txtRow).queryByRole('img')).toBeNull();
        expect(within(txtRow).queryByRole('button')).toBeNull();

        unmount();
        expect(revokeMock).toHaveBeenCalledWith('blob:import-1');
        expect(revokeMock).toHaveBeenCalledWith('blob:import-2');
        expect(revokeMock).toHaveBeenCalledWith('blob:import-3');
      } finally {
        audioSpy.mockRestore();
        if (origCreate) Object.defineProperty(URL, 'createObjectURL', origCreate);
        else delete (URL as unknown as Record<string, unknown>).createObjectURL;
        if (origRevoke) Object.defineProperty(URL, 'revokeObjectURL', origRevoke);
        else delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
      }
    });
  });
});

describe('Accented file names in the import table (TASK-beginner-usability)', () => {
  /** Both rows suggest the sprite id "me" and are refused as duplicates. */
  function expectBothRowsDuplicate(fileNames: readonly string[]): void {
    for (const name of fileNames) {
      expect(screen.getByLabelText(`Sprite name for ${name}`)).toHaveValue('me');
      const row = rowOf(name);
      expect(within(row).getByText('Error')).toBeInTheDocument();
      expect(within(row).getByText('Duplicate ID in this import.')).toBeInTheDocument();
    }
  }

  it('TC-18: Mẹ.png and Me.png suggest the same id, are both Error and cannot be imported', () => {
    const { onImport } = renderDialog({ files: [makeFile('Mẹ.png'), makeFile('Me.png')] });

    expectBothRowsDuplicate(['Mẹ.png', 'Me.png']);
    expect(screen.getByText('2 skipped')).toBeInTheDocument();
    expect(importButton()).toBeDisabled();
    fireEvent.click(importButton());
    expect(onImport).not.toHaveBeenCalled();
  });

  it('TC-18: only the other rows are imported next to Mẹ.png and Me.png', () => {
    const room = makeFile('bg_room.png');
    const { onImport } = renderDialog({ files: [makeFile('Mẹ.png'), makeFile('Me.png'), room] });

    expectBothRowsDuplicate(['Mẹ.png', 'Me.png']);
    fireEvent.click(importButton());

    expect(importedItems(onImport).map(i => i.file)).toEqual([room]);
  });

  it('TC-18: Mẹ.png does not overwrite an existing asset "me" unless the author asks for it', () => {
    const { onImport } = renderDialog({
      files: [makeFile('Mẹ.png')],
      existingAssets: [makeAsset('me', 'sprite')],
    });

    const row = rowOf('Mẹ.png');
    expect(within(row).getByText('Exists')).toBeInTheDocument();
    expect(within(row).getByLabelText('Resolution for me')).toHaveValue('skip');
    expect(importButton()).toBeDisabled();
    fireEvent.click(importButton());
    expect(onImport).not.toHaveBeenCalled();
  });

  it('TC-18: the asset library stores nothing for Mẹ.png and Me.png', () => {
    const project: Project = {
      id: 'proj-accented-import',
      title: 'Accented Import',
      version: 1,
      ownerId: 'user-1',
      defaultLanguage: 'en',
      files: [],
      variables: [],
      assets: [],
      uiScreens: [],
      customScripts: [],
    };
    const onAddAsset = vi.fn<(asset: AssetRef, fileBlob?: Blob) => void>();
    render(<AssetLibraryPane project={project} onAddAsset={onAddAsset} />);

    fireEvent.change(screen.getByTestId('asset-file-input'), {
      target: { files: [makeFile('Mẹ.png'), makeFile('Me.png')] },
    });
    expectBothRowsDuplicate(['Mẹ.png', 'Me.png']);
    fireEvent.click(importButton());

    expect(onAddAsset).not.toHaveBeenCalled();
  });
});
