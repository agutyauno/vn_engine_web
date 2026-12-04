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
  _files: readonly ScriptFile[],
  _edits: readonly ScriptTextEdit[],
): ScriptFile[] {
  throw new Error('not implemented');
}
