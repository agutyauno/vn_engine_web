// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import {
  AssetImportDialog,
  type AssetImportItem,
  type AssetImportDialogProps,
} from '../src/components/studio/AssetImportDialog';

/**
 * TASK-asset-identity, Pha C4a (TC-30, AC-26): prop `prefill` của bảng duyệt nhập.
 * `prefill` chỉ áp cho file đầu tiên; khác nhóm media thì dòng đó gợi ý theo tên file như thường.
 */

function makeFile(name: string, type = 'image/png'): File {
  return new File(['abcd'], name, { type });
}

function renderDialog(overrides: Partial<AssetImportDialogProps>) {
  const props: AssetImportDialogProps = {
    isOpen: true,
    files: [],
    existingAssets: [],
    onImport: vi.fn<(items: ReadonlyArray<AssetImportItem>) => void>(),
    onClose: vi.fn<() => void>(),
    ...overrides,
  };
  render(<AssetImportDialog {...props} />);
}

afterEach(() => {
  cleanup();
});

describe('TC-30: AssetImportDialog prefill from the quick-fix (AC-26)', () => {
  it('TC-30: prefill { id: bob.sad, category: sprite } fills only the first row; the second row follows its file name', () => {
    renderDialog({
      files: [makeFile('x.png'), makeFile('bg_room.png')],
      prefill: { id: 'bob.sad', category: 'sprite' },
    });

    expect(screen.getByLabelText('Category for x.png')).toHaveValue('sprite');
    expect(screen.getByLabelText('Sprite name for x.png')).toHaveValue('bob');
    expect(screen.getByLabelText('Variant name for x.png')).toHaveValue('sad');

    expect(screen.getByLabelText('Category for bg_room.png')).toHaveValue('background');
    expect(screen.getByLabelText('Asset ID for bg_room.png')).toHaveValue('bg_room');
  });

  it('TC-30: prefill category bgm with an audio file fills the id of the first row', () => {
    renderDialog({
      files: [makeFile('track01.mp3', 'audio/mpeg')],
      prefill: { id: 'rain', category: 'bgm' },
    });

    expect(screen.getByLabelText('Category for track01.mp3')).toHaveValue('bgm');
    expect(screen.getByLabelText('Asset ID for track01.mp3')).toHaveValue('rain');
  });

  it('TC-30: prefill category sprite with an audio first file is ignored; the row follows the file name', () => {
    renderDialog({
      files: [makeFile('theme.mp3', 'audio/mpeg')],
      prefill: { id: 'bob.sad', category: 'sprite' },
    });

    expect(screen.getByLabelText('Category for theme.mp3')).toHaveValue('bgm');
    expect(screen.getByLabelText('Asset ID for theme.mp3')).toHaveValue('theme');
    expect(screen.queryByLabelText('Sprite name for theme.mp3')).not.toBeInTheDocument();
  });

  it('TC-30: prefill without category fills the id; category stays the file-name suggestion', () => {
    // `x.png` không có tiền tố nên bảng AC-18 gợi ý sprite; id lấy từ prefill.
    renderDialog({
      files: [makeFile('x.png')],
      prefill: { id: 'bob.sad' },
    });

    expect(screen.getByLabelText('Category for x.png')).toHaveValue('sprite');
    expect(screen.getByLabelText('Sprite name for x.png')).toHaveValue('bob');
    expect(screen.getByLabelText('Variant name for x.png')).toHaveValue('sad');
  });

  it('TC-30: prefill without category keeps a background suggestion and fills the single ID field', () => {
    renderDialog({
      files: [makeFile('bg_temp.png')],
      prefill: { id: 'bg_lake' },
    });

    expect(screen.getByLabelText('Category for bg_temp.png')).toHaveValue('background');
    expect(screen.getByLabelText('Asset ID for bg_temp.png')).toHaveValue('bg_lake');
  });
});
