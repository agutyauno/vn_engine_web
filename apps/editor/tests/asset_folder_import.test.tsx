// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';

/**
 * TASK-asset-identity, Pha D1: nhập thư mục vào thư viện asset (AC-29).
 * TC-33 (phần dialog), TC-43 (kéo thả thư mục), TC-44 (bỏ file hệ thống).
 */

interface FakeFileEntry {
  isFile: true;
  isDirectory: false;
  name: string;
  fullPath: string;
  file: (cb: (file: File) => void, err?: (e: unknown) => void) => void;
}

interface FakeDirEntry {
  isFile: false;
  isDirectory: true;
  name: string;
  fullPath: string;
  createReader: () => {
    readEntries: (cb: (entries: FakeEntry[]) => void, err?: (e: unknown) => void) => void;
  };
}

type FakeEntry = FakeFileEntry | FakeDirEntry;

function makeFile(name: string, type = 'image/png'): File {
  return new File(['abcd'], name, { type });
}

/** File như khi chọn qua input webkitdirectory: tên là phần cuối của đường dẫn. */
function folderFile(relativePath: string, type = 'image/png'): File {
  const name = relativePath.split('/').pop() ?? relativePath;
  const file = makeFile(name, type);
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath, configurable: true });
  return file;
}

function fileEntry(fullPath: string, file: File): FakeFileEntry {
  return { isFile: true, isDirectory: false, name: file.name, fullPath, file: cb => cb(file) };
}

function dirEntry(fullPath: string, batches: FakeEntry[][]): FakeDirEntry {
  const name = fullPath.split('/').filter(Boolean).pop() ?? '';
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath,
    createReader: () => {
      let index = 0;
      return {
        readEntries: cb => {
          const batch = batches[index] ?? [];
          index += 1;
          cb(batch);
        },
      };
    },
  };
}

/**
 * DataTransfer giả. `files` mô phỏng trình duyệt thật: thả thư mục thì `files` chứa một
 * "file" mang tên thư mục, không phải các file bên trong.
 */
function makeDataTransfer(entries: FakeEntry[], files: File[]): DataTransfer {
  const items = entries.map(entry => ({
    kind: 'file',
    type: '',
    webkitGetAsEntry: () => entry,
    getAsFile: () => null,
  }));
  return { items, files, types: ['Files'] } as unknown as DataTransfer;
}

function makeProject(): Project {
  return {
    id: 'proj-folder',
    title: 'Folder Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    files: [],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
}

function renderPane() {
  const onAddAsset = vi.fn<(asset: AssetRef, fileBlob?: Blob) => void>();
  render(<AssetLibraryPane project={makeProject()} onAddAsset={onAddAsset} />);
  return { onAddAsset };
}

function importDialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Import Assets' });
}

function importButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: /^Import \d+ assets?$/ });
}

function importedIds(onAddAsset: ReturnType<typeof renderPane>['onAddAsset']): string[] {
  return onAddAsset.mock.calls.map(([asset]) => asset.id).sort();
}

function folderInput(): HTMLInputElement {
  const input = screen.getByTestId('asset-folder-input');
  if (!(input instanceof HTMLInputElement)) throw new Error('asset-folder-input is not an input');
  return input;
}

/** Mở menu Add rồi chọn "Folder…" (bộ chọn thư mục bị chặn click). */
function chooseFolder(files: File[]) {
  fireEvent.click(screen.getByTestId('btn-add-asset'));
  const input = folderInput();
  const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => undefined);
  fireEvent.click(screen.getByTestId('menu-add-folder'));
  expect(clickSpy).toHaveBeenCalled();
  clickSpy.mockRestore();
  fireEvent.change(input, { target: { files } });
}

async function dropOnPane(dataTransfer: DataTransfer) {
  await act(async () => {
    fireEvent.drop(screen.getByTestId('pane-asset-library'), { dataTransfer });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AssetLibraryPane folder import (TASK-asset-identity Pha D1)', () => {
  describe('TC-33: Add menu and folder picker (AC-29)', () => {
    it('TC-33: Add opens a menu with Files… and Folder…', () => {
      renderPane();
      const addButton = screen.getByTestId('btn-add-asset');
      expect(addButton).toHaveAttribute('aria-haspopup', 'menu');
      expect(addButton).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(addButton);

      const menu = screen.getByRole('menu');
      expect(addButton).toHaveAttribute('aria-expanded', 'true');
      expect(within(menu).getByTestId('menu-add-files')).toHaveAttribute('role', 'menuitem');
      expect(within(menu).getByTestId('menu-add-folder')).toHaveAttribute('role', 'menuitem');
      expect(within(menu).getByTestId('menu-add-files')).toHaveTextContent('Files…');
      expect(within(menu).getByTestId('menu-add-folder')).toHaveTextContent('Folder…');
    });

    it('TC-33: Folder… opens the hidden webkitdirectory input and closes the menu', () => {
      renderPane();
      const input = folderInput();
      expect(input).toHaveAttribute('type', 'file');
      expect(input).toHaveAttribute('webkitdirectory');

      const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => undefined);
      fireEvent.click(screen.getByTestId('btn-add-asset'));
      fireEvent.click(screen.getByTestId('menu-add-folder'));

      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('TC-33: Files… opens the file picker as before and closes the menu', () => {
      renderPane();
      const fileInput = screen.getByTestId('asset-file-input');
      const folder = folderInput();
      const fileSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => undefined);
      const folderSpy = vi.spyOn(folder, 'click').mockImplementation(() => undefined);

      fireEvent.click(screen.getByTestId('btn-add-asset'));
      fireEvent.click(screen.getByTestId('menu-add-files'));

      expect(fileSpy).toHaveBeenCalledTimes(1);
      expect(folderSpy).not.toHaveBeenCalled();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('TC-33: Escape closes the Add menu', () => {
      renderPane();
      fireEvent.click(screen.getByTestId('btn-add-asset'));
      expect(screen.getByRole('menu')).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(screen.getByTestId('btn-add-asset')).toHaveAttribute('aria-expanded', 'false');
    });

    it('TC-33: picking a folder fills the review table with sprites/<name>/ suggestions', () => {
      const { onAddAsset } = renderPane();
      const files = [
        folderFile('pack/sprites/alice/happy.png'),
        folderFile('pack/sprites/alice/alice.png'),
        folderFile('pack/sprites/alice/default.png'),
        folderFile('pack/bg_room.png'),
      ];

      chooseFolder(files);

      const dialog = importDialog();
      for (const name of ['happy.png', 'alice.png', 'default.png', 'bg_room.png']) {
        expect(within(dialog).getByText(name)).toBeInTheDocument();
      }
      expect(within(dialog).getByLabelText('Sprite name for happy.png')).toHaveValue('alice');
      expect(within(dialog).getByLabelText('Variant name for happy.png')).toHaveValue('happy');

      const button = importButton(dialog);
      expect(button).toHaveTextContent('Import 4 assets');
      fireEvent.click(button);

      expect(importedIds(onAddAsset)).toEqual(['alice', 'alice.default', 'alice.happy', 'bg_room']);
    });
  });

  describe('TC-43: drag and drop a folder (AC-29)', () => {
    it('TC-43: dropping a folder lists every file inside, including subfolders', async () => {
      const { onAddAsset } = renderPane();
      const happy = makeFile('happy.png');
      const alice = makeFile('alice.png');
      const bgRoom = makeFile('bg_room.png');
      const aliceDir = dirEntry('/pack/sprites/alice', [
        [fileEntry('/pack/sprites/alice/happy.png', happy)],
        [fileEntry('/pack/sprites/alice/alice.png', alice)],
      ]);
      const spritesDir = dirEntry('/pack/sprites', [[aliceDir]]);
      const packDir = dirEntry('/pack', [[spritesDir], [fileEntry('/pack/bg_room.png', bgRoom)]]);

      await dropOnPane(makeDataTransfer([packDir], [new File([], 'pack', { type: '' })]));

      const dialog = importDialog();
      for (const name of ['happy.png', 'alice.png', 'bg_room.png']) {
        expect(within(dialog).getByText(name)).toBeInTheDocument();
      }
      expect(within(dialog).queryByText('pack')).not.toBeInTheDocument();
      expect(within(dialog).getByLabelText('Sprite name for happy.png')).toHaveValue('alice');
      expect(within(dialog).getByLabelText('Variant name for happy.png')).toHaveValue('happy');

      fireEvent.click(importButton(dialog));

      expect(importedIds(onAddAsset)).toEqual(['alice', 'alice.happy', 'bg_room']);
    });

    it('TC-43: dropping loose files still opens the review table as before', async () => {
      const { onAddAsset } = renderPane();
      const room = makeFile('bg_room.png');
      const hero = makeFile('alice_happy.png');

      await dropOnPane(
        makeDataTransfer(
          [fileEntry('/bg_room.png', room), fileEntry('/alice_happy.png', hero)],
          [room, hero],
        ),
      );

      const dialog = importDialog();
      expect(within(dialog).getByText('bg_room.png')).toBeInTheDocument();
      expect(within(dialog).getByText('alice_happy.png')).toBeInTheDocument();

      fireEvent.click(importButton(dialog));

      expect(importedIds(onAddAsset)).toEqual(['alice.happy', 'bg_room']);
    });
  });

  describe('TC-44: system files are skipped for folder imports (AC-29)', () => {
    const SYSTEM_NAMES = ['.DS_Store', 'Thumbs.db', 'desktop.ini', '.hidden.png', 'a.png'];

    it('TC-44: picking a folder skips system and hidden files but keeps the unsupported notes.txt row', () => {
      renderPane();
      const files = [
        folderFile('pack/.DS_Store', ''),
        folderFile('pack/Thumbs.db', ''),
        folderFile('pack/desktop.ini', ''),
        folderFile('pack/.hidden.png'),
        folderFile('pack/.git/a.png'),
        folderFile('pack/notes.txt', 'text/plain'),
        folderFile('pack/bg_a.png'),
      ];

      chooseFolder(files);

      const dialog = importDialog();
      for (const name of SYSTEM_NAMES) {
        expect(within(dialog).queryByText(name)).not.toBeInTheDocument();
      }
      expect(within(dialog).getByText('bg_a.png')).toBeInTheDocument();
      const notesRow = within(dialog).getByText('notes.txt').closest('tr, [role="row"]');
      expect(notesRow).toBeInstanceOf(HTMLElement);
      if (!(notesRow instanceof HTMLElement)) return;
      expect(within(notesRow).getByText('Error')).toBeInTheDocument();
      expect(within(dialog).getByText('1 skipped')).toBeInTheDocument();
      expect(importButton(dialog)).toHaveTextContent('Import 1 asset');
    });

    it('TC-44: a folder with only system files does not open the review table', () => {
      renderPane();

      chooseFolder([
        folderFile('pack/.DS_Store', ''),
        folderFile('pack/Thumbs.db', ''),
        folderFile('pack/DESKTOP.INI', ''),
        folderFile('pack/.git/a.png'),
      ]);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('TC-44: dropping a folder skips system files and opens nothing when only system files remain', async () => {
      renderPane();
      const bgA = makeFile('bg_a.png');
      const notes = makeFile('notes.txt', 'text/plain');
      const packDir = dirEntry('/pack', [
        [
          fileEntry('/pack/.DS_Store', makeFile('.DS_Store', '')),
          fileEntry('/pack/Thumbs.db', makeFile('Thumbs.db', '')),
          fileEntry('/pack/desktop.ini', makeFile('desktop.ini', '')),
          fileEntry('/pack/.hidden.png', makeFile('.hidden.png')),
          dirEntry('/pack/.git', [[fileEntry('/pack/.git/a.png', makeFile('a.png'))]]),
          fileEntry('/pack/notes.txt', notes),
          fileEntry('/pack/bg_a.png', bgA),
        ],
      ]);

      await dropOnPane(makeDataTransfer([packDir], [new File([], 'pack', { type: '' })]));

      const dialog = importDialog();
      for (const name of SYSTEM_NAMES) {
        expect(within(dialog).queryByText(name)).not.toBeInTheDocument();
      }
      expect(within(dialog).getByText('bg_a.png')).toBeInTheDocument();
      expect(within(dialog).getByText('notes.txt')).toBeInTheDocument();
      expect(importButton(dialog)).toHaveTextContent('Import 1 asset');

      cleanup();
      renderPane();
      const onlySystem = dirEntry('/junk', [
        [
          fileEntry('/junk/.DS_Store', makeFile('.DS_Store', '')),
          fileEntry('/junk/Thumbs.db', makeFile('Thumbs.db', '')),
        ],
      ]);

      await dropOnPane(makeDataTransfer([onlySystem], [new File([], 'junk', { type: '' })]));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
