import type { ScriptFile } from '@vn-engine/shared-types';

export interface ScriptTextEdit {
  fileId: string;
  line: number;
  col: number;
  endCol: number;
  text: string;
}

/**
 * Thay đoạn [col, endCol) (line/col đếm từ 1, endCol là cột ngay sau ký tự cuối) bằng text;
 * áp từ cuối file lên đầu; file có sửa tăng version; file không sửa giữ nguyên object.
 */
export function applyScriptTextEdits(
  files: readonly ScriptFile[],
  edits: readonly ScriptTextEdit[],
): ScriptFile[] {
  const editsByFile = new Map<string, ScriptTextEdit[]>();
  for (const edit of edits) {
    const list = editsByFile.get(edit.fileId);
    if (list) {
      list.push(edit);
    } else {
      editsByFile.set(edit.fileId, [edit]);
    }
  }

  return files.map(file => {
    const fileEdits = editsByFile.get(file.id);
    if (!fileEdits || fileEdits.length === 0) {
      return file;
    }

    const lineEnding = file.content.includes('\r\n') ? '\r\n' : '\n';
    const lines = file.content.split(/\r?\n/);
    const sorted = [...fileEdits].sort(
      (a, b) => b.line - a.line || b.col - a.col || b.endCol - a.endCol,
    );

    let modified = false;
    for (const edit of sorted) {
      const lineIndex = edit.line - 1;
      if (lineIndex < 0 || lineIndex >= lines.length) {
        continue;
      }
      const lineText = lines[lineIndex];
      if (lineText === undefined) {
        continue;
      }
      const start = Math.max(0, edit.col - 1);
      const end = Math.max(start, edit.endCol - 1);
      if (start > lineText.length) {
        continue;
      }
      lines[lineIndex] = lineText.slice(0, start) + edit.text + lineText.slice(end);
      modified = true;
    }

    if (!modified) {
      return file;
    }

    return {
      ...file,
      content: lines.join(lineEnding),
      version: (file.version || 1) + 1,
    };
  });
}
