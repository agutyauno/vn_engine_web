// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  isIgnoredImportPath,
  filterFolderFiles,
  collectDroppedFiles,
} from '../src/core/utils/folderImport';

/**
 * TASK-asset-identity, Pha D1: helper nhập thư mục (AC-29, TC-43, TC-44).
 * Contract: `core/utils/folderImport.ts` (mục 6, Pha D1).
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

function withRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath, configurable: true });
  return file;
}

function fileEntry(fullPath: string, file: File): FakeFileEntry {
  return {
    isFile: true,
    isDirectory: false,
    name: file.name,
    fullPath,
    file: cb => cb(file),
  };
}

/** Thư mục giả; `batches` là các lô readEntries trả lần lượt, sau đó trả mảng rỗng. */
function dirEntry(
  fullPath: string,
  batches: FakeEntry[][],
  stats?: { calls: number },
): FakeDirEntry {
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
          if (stats) stats.calls += 1;
          const batch = batches[index] ?? [];
          index += 1;
          cb(batch);
        },
      };
    },
  };
}

function makeDataTransfer(entries: FakeEntry[], files: File[]): DataTransfer {
  const items = entries.map(entry => ({
    kind: 'file',
    type: '',
    webkitGetAsEntry: () => entry,
    getAsFile: () => null,
  }));
  return { items, files, types: ['Files'] } as unknown as DataTransfer;
}

describe('folderImport helpers (TASK-asset-identity Pha D1)', () => {
  describe('TC-44: isIgnoredImportPath', () => {
    it.each(['.DS_Store', 'a/Thumbs.db', 'a/DESKTOP.INI', 'a/.hidden.png', 'a/.git/x.png'])(
      'TC-44: ignores %s',
      path => {
        expect(isIgnoredImportPath(path)).toBe(true);
      },
    );

    it.each(['a/sprites/alice/happy.png', 'a/notes.txt'])('TC-44: keeps %s', path => {
      expect(isIgnoredImportPath(path)).toBe(false);
    });
  });

  describe('TC-44: filterFolderFiles', () => {
    it('TC-44: drops ignored folder files and keeps files without webkitRelativePath', () => {
      const keepNotes = withRelativePath(makeFile('notes.txt', 'text/plain'), 'pack/notes.txt');
      const keepBg = withRelativePath(makeFile('bg_a.png'), 'pack/bg_a.png');
      const dsStore = withRelativePath(makeFile('.DS_Store', ''), 'pack/.DS_Store');
      const thumbs = withRelativePath(makeFile('Thumbs.db', ''), 'pack/Thumbs.db');
      const gitFile = withRelativePath(makeFile('a.png'), 'pack/.git/a.png');
      const loose = makeFile('.hidden.png');

      const result = filterFolderFiles([keepNotes, dsStore, keepBg, thumbs, gitFile, loose]);

      expect(result).toEqual([keepNotes, keepBg, loose]);
      expect(result[0]).toBe(keepNotes);
      expect(result[2]).toBe(loose);
    });
  });

  describe('TC-43: collectDroppedFiles', () => {
    it('TC-43: walks nested folders (reading every batch), sets webkitRelativePath and filters system files', async () => {
      const happy = makeFile('happy.png');
      const alice = makeFile('alice.png');
      const bgRoom = makeFile('bg_room.png');
      const dsStore = makeFile('.DS_Store', '');
      const gitObj = makeFile('obj.png');
      const rootStats = { calls: 0 };

      const aliceDir = dirEntry('/pack/sprites/alice', [
        [fileEntry('/pack/sprites/alice/happy.png', happy)],
        [fileEntry('/pack/sprites/alice/alice.png', alice)],
      ]);
      const spritesDir = dirEntry('/pack/sprites', [[aliceDir]]);
      const gitDir = dirEntry('/pack/.git', [[fileEntry('/pack/.git/obj.png', gitObj)]]);
      const packDir = dirEntry(
        '/pack',
        [
          [spritesDir, fileEntry('/pack/.DS_Store', dsStore)],
          [fileEntry('/pack/bg_room.png', bgRoom), gitDir],
        ],
        rootStats,
      );

      const folderPseudoFile = new File([], 'pack', { type: '' });
      const result = await collectDroppedFiles(makeDataTransfer([packDir], [folderPseudoFile]));

      expect(result).toHaveLength(3);
      expect(result).toEqual(expect.arrayContaining([happy, alice, bgRoom]));
      expect(result).not.toContain(dsStore);
      expect(result).not.toContain(gitObj);
      expect(result).not.toContain(folderPseudoFile);
      expect(happy.webkitRelativePath).toBe('pack/sprites/alice/happy.png');
      expect(alice.webkitRelativePath).toBe('pack/sprites/alice/alice.png');
      expect(bgRoom.webkitRelativePath).toBe('pack/bg_room.png');
      // Hai lô rồi một lần trả rỗng.
      expect(rootStats.calls).toBeGreaterThanOrEqual(3);
    });

    it('TC-43: a loose dropped file is returned as is without a relative path', async () => {
      const loose = makeFile('bg_room.png');
      const result = await collectDroppedFiles(
        makeDataTransfer([fileEntry('/bg_room.png', loose)], [loose]),
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toBe(loose);
      expect(loose.webkitRelativePath || '').toBe('');
    });

    it('TC-43: mixes loose files and folders in one drop', async () => {
      const loose = makeFile('cg_end.png');
      const inner = makeFile('bg_hall.png');
      const folder = dirEntry('/pack', [[fileEntry('/pack/bg_hall.png', inner)]]);
      const result = await collectDroppedFiles(
        makeDataTransfer([fileEntry('/cg_end.png', loose), folder], [loose]),
      );

      expect(result).toHaveLength(2);
      expect(result).toEqual(expect.arrayContaining([loose, inner]));
      expect(inner.webkitRelativePath).toBe('pack/bg_hall.png');
      expect(loose.webkitRelativePath || '').toBe('');
    });

    it('TC-43: skips an unreadable file or subfolder and keeps the rest (goldfish F1)', async () => {
      const ok1 = makeFile('bg_ok.png');
      const ok2 = makeFile('happy.png');
      const looseOk = makeFile('cg_end.png');
      const brokenFile: FakeFileEntry = {
        isFile: true,
        isDirectory: false,
        name: 'locked.png',
        fullPath: '/pack/locked.png',
        file: (_cb, err) => err?.(new Error('NotReadableError')),
      };
      const brokenLoose: FakeFileEntry = { ...brokenFile, fullPath: '/locked.png' };
      const brokenDir: FakeDirEntry = {
        isFile: false,
        isDirectory: true,
        name: 'deep',
        fullPath: '/pack/deep',
        createReader: () => ({ readEntries: (_cb, err) => err?.(new Error('EncodingError')) }),
      };
      const packDir = dirEntry('/pack', [
        [fileEntry('/pack/bg_ok.png', ok1), brokenFile, brokenDir],
        [dirEntry('/pack/sprites/alice', [[fileEntry('/pack/sprites/alice/happy.png', ok2)]])],
      ]);

      const result = await collectDroppedFiles(
        makeDataTransfer([packDir, brokenLoose, fileEntry('/cg_end.png', looseOk)], []),
      );

      expect(result).toHaveLength(3);
      expect(result).toEqual(expect.arrayContaining([ok1, ok2, looseOk]));
    });

    it('TC-43: falls back to dataTransfer.files without items', async () => {
      const a = makeFile('bg_a.png');
      const b = makeFile('bg_b.png');
      const dt = { files: [a, b], types: ['Files'] } as unknown as DataTransfer;

      const result = await collectDroppedFiles(dt);

      expect(result).toEqual([a, b]);
    });

    it('TC-43: falls back to dataTransfer.files when items have no webkitGetAsEntry', async () => {
      const a = makeFile('bg_a.png');
      const dt = {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => a }],
        files: [a],
        types: ['Files'],
      } as unknown as DataTransfer;

      const result = await collectDroppedFiles(dt);

      expect(result).toEqual([a]);
    });
  });
});
