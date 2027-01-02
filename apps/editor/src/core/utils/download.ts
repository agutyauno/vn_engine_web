import { removeDiacritics } from './text';

/** Tên file an toàn suy từ tiêu đề project (dùng cho gói xuất và file sao lưu). */
export function fileSlug(title: string): string {
  return removeDiacritics(title)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
}

export function backupFileName(title: string): string {
  return `${fileSlug(title)}_backup.zip`;
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
