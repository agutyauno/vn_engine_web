const IGNORED_FILE_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

/**
 * Kiểm tra đường dẫn tương đối có thuộc file/thư mục hệ thống cần bỏ qua khi nhập thư mục (AC-29).
 */
export function isIgnoredImportPath(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]/).filter(segment => segment.length > 0);
  if (segments.length === 0) return false;
  for (const segment of segments) {
    if (segment.startsWith('.')) return true;
  }
  const fileName = segments[segments.length - 1];
  return fileName !== undefined && IGNORED_FILE_NAMES.has(fileName.toLowerCase());
}

/**
 * Lọc bỏ file hệ thống trong danh sách nhập từ thư mục; file lẻ không có `webkitRelativePath` giữ nguyên.
 */
export function filterFolderFiles(files: ReadonlyArray<File>): File[] {
  return files.filter(file => {
    const relativePath = file.webkitRelativePath;
    if (!relativePath) return true;
    return !isIgnoredImportPath(relativePath);
  });
}

function isFileEntry(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile && 'file' in entry && typeof entry.file === 'function';
}

function isDirectoryEntry(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory && 'createReader' in entry && typeof entry.createReader === 'function';
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise(resolve => {
    try {
      entry.file(resolve, () => resolve(null));
    } catch {
      // Bỏ qua file đọc lỗi để không làm hỏng các entry còn lại
      resolve(null);
    }
  });
}

async function readAllDirectoryEntries(
  dirEntry: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const allEntries: FileSystemEntry[] = [];
  try {
    const reader = dirEntry.createReader();
    while (true) {
      const batch = await new Promise<FileSystemEntry[] | null>(resolve => {
        try {
          reader.readEntries(resolve, () => resolve(null));
        } catch {
          resolve(null);
        }
      });
      if (!batch || batch.length === 0) {
        return allEntries;
      }
      allEntries.push(...batch);
    }
  } catch {
    // Coi thư mục đọc lỗi như rỗng nhưng giữ lại các lô đã đọc trước đó
    return allEntries;
  }
}

async function collectDirectoryFiles(dirEntry: FileSystemDirectoryEntry): Promise<File[]> {
  const collected: File[] = [];
  const entries = await readAllDirectoryEntries(dirEntry);
  for (const entry of entries) {
    if (isFileEntry(entry)) {
      const file = await readFileEntry(entry);
      if (!file) continue;
      const relativePath = entry.fullPath.replace(/^\/+/, '');
      Object.defineProperty(file, 'webkitRelativePath', {
        value: relativePath,
        configurable: true,
      });
      collected.push(file);
    } else if (isDirectoryEntry(entry)) {
      const nested = await collectDirectoryFiles(entry);
      collected.push(...nested);
    }
  }
  return collected;
}

/**
 * Thu thập file từ thao tác kéo thả, hỗ trợ duyệt đệ quy thư mục và bỏ qua file hệ thống (AC-29).
 * Gọi `webkitGetAsEntry()` đồng bộ cho mọi item trước khi `await`.
 */
export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (!items || items.length === 0) {
    return Array.from(dataTransfer.files);
  }

  const entries: FileSystemEntry[] = [];
  let hasGetAsEntry = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || typeof item.webkitGetAsEntry !== 'function') continue;
    hasGetAsEntry = true;
    const entry = item.webkitGetAsEntry();
    if (entry) {
      entries.push(entry);
    }
  }

  if (!hasGetAsEntry) {
    return Array.from(dataTransfer.files);
  }

  const collected: File[] = [];
  for (const entry of entries) {
    if (isFileEntry(entry)) {
      const file = await readFileEntry(entry);
      if (file) {
        collected.push(file);
      }
    } else if (isDirectoryEntry(entry)) {
      const dirFiles = await collectDirectoryFiles(entry);
      collected.push(...filterFolderFiles(dirFiles));
    }
  }
  return collected;
}
