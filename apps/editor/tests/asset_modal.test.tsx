// apps/editor/tests/asset_modal.test.tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  validateAssetFile,
  slugifyAssetId,
  parseSpriteFilename,
} from '../src/core/utils/assetValidation';
import { EditAssetModal } from '../src/components/studio/EditAssetModal';
import type { AssetRef } from '@vn-engine/shared-types';

describe('Asset File Whitelist Validation & ID Slugification', () => {
  // TC-ASSET-01: Chấp nhận các định dạng ảnh hợp lệ
  it('TC-ASSET-01: should validate and accept whitelisted image file formats (.png, .jpg, .jpeg, .webp, .avif, .svg)', () => {
    const validImages = [
      { name: 'bg_room.png', type: 'image/png' },
      { name: 'cg_scene.jpg', type: 'image/jpeg' },
      { name: 'cg_scene.jpeg', type: 'image/jpeg' },
      { name: 'sprite_alice.webp', type: 'image/webp' },
      { name: 'bg_night.avif', type: 'image/avif' },
      { name: 'icon_item.svg', type: 'image/svg+xml' },
    ];

    for (const img of validImages) {
      const file = new File(['mock content'], img.name, { type: img.type });
      const result = validateAssetFile(file);
      expect(result.valid).toBe(true);
      expect(result.detectedType).toBe('image');
      expect(result.error).toBeUndefined();
    }
  });

  // TC-ASSET-02: Chấp nhận các định dạng âm thanh hợp lệ
  it('TC-ASSET-02: should validate and accept whitelisted audio file formats (.mp3, .wav, .ogg, .m4a, .aac, .flac)', () => {
    const validAudios = [
      { name: 'bgm_main.mp3', type: 'audio/mpeg' },
      { name: 'sfx_click.wav', type: 'audio/wav' },
      { name: 'bgm_battle.ogg', type: 'audio/ogg' },
      { name: 'voice_ch1.m4a', type: 'audio/mp4' },
      { name: 'voice_ch2.aac', type: 'audio/aac' },
      { name: 'bgm_flac.flac', type: 'audio/flac' },
    ];

    for (const audio of validAudios) {
      const file = new File(['mock content'], audio.name, { type: audio.type });
      const result = validateAssetFile(file);
      expect(result.valid).toBe(true);
      expect(result.detectedType).toBe('audio');
      expect(result.error).toBeUndefined();
    }
  });

  // TC-ASSET-03: Từ chối các định dạng không được phép (.exe, .zip, .pdf)
  it('TC-ASSET-03: should reject unsupported file formats (.exe, .zip, .pdf) with explicit error', () => {
    const invalidFiles = [
      { name: 'danger.exe', type: 'application/x-msdownload' },
      { name: 'bundle.zip', type: 'application/zip' },
      { name: 'manual.pdf', type: 'application/pdf' },
      { name: 'script.js', type: 'text/javascript' },
    ];

    for (const inv of invalidFiles) {
      const file = new File(['malicious'], inv.name, { type: inv.type });
      const result = validateAssetFile(file);
      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error).toMatch(/không được hỗ trợ|unsupported|invalid/i);
    }
  });

  // TC-ASSET-04: Tự động sinh ID slug hợp lệ chuẩn VNS identifier từ tên file
  it('TC-ASSET-04: should slugify filenames into valid VNS identifiers (e.g. "School Rooftop (Evening).png" -> "school_rooftop_evening")', () => {
    expect(slugifyAssetId('School Rooftop (Evening).png')).toBe('school_rooftop_evening');
    expect(slugifyAssetId('bg-forest-01.jpg')).toBe('bg_forest_01');
    expect(slugifyAssetId('BGM - Theme 01.mp3')).toBe('bgm_theme_01');
    expect(slugifyAssetId('123 Intro.png')).toBe('_123_intro'); // Must not start with digit

    const vnsIdentifierRegex = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
    expect(vnsIdentifierRegex.test(slugifyAssetId('School Rooftop (Evening).png'))).toBe(true);
    expect(vnsIdentifierRegex.test(slugifyAssetId('123 Intro.png'))).toBe(true);
  });

  it('parseSpriteFilename accurately extracts tag and variant from filenames', () => {
    expect(parseSpriteFilename('alice_happy.png')).toEqual({ tag: 'alice', variant: 'happy' });
    expect(parseSpriteFilename('alice_super_excited.webp')).toEqual({
      tag: 'alice',
      variant: 'super_excited',
    });
    expect(parseSpriteFilename('bob-smile.jpg')).toEqual({ tag: 'bob', variant: 'smile' });
    expect(parseSpriteFilename('hero.png')).toEqual({ tag: 'hero', variant: 'default' });
  });
});

// ==========================================================================
// TC-27 (TASK-asset-identity, Pha C2b): modal Edit
// AC-02, AC-23; contract `EditAssetModalProps` ở mục "Làm rõ khi vào pha (2026-12-07)".
// ==========================================================================

function asset(
  id: string,
  category: AssetRef['category'],
  ext: string,
  sizeBytes: number,
  version?: number,
): AssetRef {
  const base: AssetRef = { id, category, ext, storageUrl: `blob:${id}`, sizeBytes };
  return version === undefined ? base : { ...base, version };
}

function makeFile(name: string, size: number, type = ''): File {
  return new File(['x'.repeat(size)], name, { type });
}

function renderEdit(target: AssetRef, existingAssets: AssetRef[] = [target]) {
  const onSave = vi.fn();
  const onRequestDelete = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <EditAssetModal
      asset={target}
      existingAssets={existingAssets}
      onSave={onSave}
      onRequestDelete={onRequestDelete}
      onClose={onClose}
    />,
  );
  const dialog = screen.getByRole('dialog', { name: `Edit Asset · ${target.id}` });
  return { ...utils, dialog, onSave, onRequestDelete, onClose };
}

function categorySelect(dialog: HTMLElement): HTMLSelectElement {
  return within(dialog).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
}

function categoryLabels(dialog: HTMLElement): string[] {
  return Array.from(categorySelect(dialog).options).map(o => o.textContent?.trim() ?? '');
}

function chooseCategory(dialog: HTMLElement, label: string) {
  const select = categorySelect(dialog);
  const option = Array.from(select.options).find(o => o.textContent?.trim() === label);
  if (!option) throw new Error(`Category option "${label}" not found`);
  fireEvent.change(select, { target: { value: option.value } });
}

function changeFile(dialog: HTMLElement, file: File) {
  const input = dialog.querySelector('input[type="file"]');
  if (!input) throw new Error('File input not found in edit dialog');
  fireEvent.change(input, { target: { files: [file] } });
}

function saveButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: 'Save Changes' });
}

describe('TC-27: Edit asset modal (AC-02, AC-23)', () => {
  it('TC-27: dialog is titled "Edit Asset · <id>" and the id is read-only', () => {
    const { dialog } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    expect(within(dialog).getByRole('img', { name: 'bg_room' })).toBeInTheDocument();
    // Không có ô nhập nào chứa id.
    const textboxes = within(dialog).queryAllByRole('textbox') as HTMLInputElement[];
    expect(textboxes.filter(el => el.value === 'bg_room')).toHaveLength(0);
    expect(dialog.querySelector('input[value="bg_room"]')).toBeNull();
  });

  it('TC-27: Category of an image asset lists only Background, Sprite, UI (no Other)', () => {
    const { dialog } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    expect(categoryLabels(dialog)).toEqual(['Background', 'Sprite', 'UI']);
    expect(categoryLabels(dialog)).not.toContain('Other');
    const select = categorySelect(dialog);
    expect(select.options[select.selectedIndex]?.textContent?.trim()).toBe('Background');
  });

  it('TC-27: Category of an audio asset lists only BGM, SFX, Voice (no Other)', () => {
    const { dialog } = renderEdit(asset('theme', 'bgm', 'ogg', 2_202_009));

    expect(categoryLabels(dialog)).toEqual(['BGM', 'SFX', 'Voice']);
    expect(categoryLabels(dialog)).not.toContain('Other');
  });

  it('TC-27: info line shows "<EXT> · <size>" in KB below 1 MB', () => {
    const { dialog } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    expect(dialog).toHaveTextContent('PNG · 860 KB');
  });

  it('TC-27: info line shows one decimal in MB from 1 MB', () => {
    const { dialog } = renderEdit(asset('theme', 'bgm', 'ogg', 2_202_009));

    expect(dialog).toHaveTextContent('OGG · 2.1 MB');
  });

  it('TC-27: Change File with a same-group .webp updates the info line and Save keeps id, category, bumps version', () => {
    const original = asset('bg_room', 'background', 'png', 880_640, 2);
    const { dialog, onSave } = renderEdit(original);
    const file = makeFile('new_room.webp', 3000, 'image/webp');

    changeFile(dialog, file);
    expect(dialog).toHaveTextContent('WEBP · 3 KB');
    expect(dialog).not.toHaveTextContent('PNG · 860 KB');
    // Chưa lưu cho tới khi bấm Save Changes.
    expect(onSave).not.toHaveBeenCalled();

    expect(saveButton(dialog)).not.toBeDisabled();
    fireEvent.click(saveButton(dialog));

    expect(onSave).toHaveBeenCalledTimes(1);
    const [saved, savedFile] = onSave.mock.calls[0] as [AssetRef, File | undefined];
    expect(saved).toEqual({
      ...original,
      id: 'bg_room',
      category: 'background',
      ext: 'webp',
      sizeBytes: file.size,
      version: 3,
    });
    expect(savedFile).toBe(file);
  });

  it('TC-27: Change File on an asset without version saves version 2', () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    const { dialog, onSave } = renderEdit(original);
    const file = makeFile('room.webp', 2000, 'image/webp');

    changeFile(dialog, file);
    fireEvent.click(saveButton(dialog));

    expect(onSave).toHaveBeenCalledTimes(1);
    const [saved, savedFile] = onSave.mock.calls[0] as [AssetRef, File | undefined];
    expect(saved.version).toBe(2);
    expect(saved.ext).toBe('webp');
    expect(saved.sizeBytes).toBe(file.size);
    expect(savedFile).toBe(file);
  });

  it('TC-27: Change File with an audio file on a background shows a group mismatch error and locks Save', () => {
    const { dialog, onSave } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    changeFile(dialog, makeFile('rain.ogg', 1000, 'audio/ogg'));

    expect(within(dialog).getByText('File type does not match background.')).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();
    fireEvent.click(saveButton(dialog));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27: Change File with an unsupported .txt shows "Unsupported file type (.txt)." and locks Save', () => {
    const { dialog, onSave } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    changeFile(dialog, makeFile('notes.txt', 100, 'text/plain'));

    expect(within(dialog).getByText('Unsupported file type (.txt).')).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();
    fireEvent.click(saveButton(dialog));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27: changing Category then Cancel does not save and closes', () => {
    const { dialog, onSave, onClose } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    chooseCategory(dialog, 'UI');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('TC-27: changing Category then Save stores the new category and keeps ext, size and version', () => {
    const original = asset('bg_room', 'background', 'png', 880_640, 2);
    const { dialog, onSave } = renderEdit(original);

    chooseCategory(dialog, 'UI');
    expect(saveButton(dialog)).not.toBeDisabled();
    fireEvent.click(saveButton(dialog));

    expect(onSave).toHaveBeenCalledTimes(1);
    const [saved, savedFile] = onSave.mock.calls[0] as [AssetRef, File | undefined];
    expect(saved).toEqual({ ...original, category: 'ui' });
    expect(saved.ext).toBe('png');
    expect(saved.sizeBytes).toBe(880_640);
    expect(saved.version).toBe(2);
    expect(savedFile).toBeUndefined();
  });

  it('TC-27: sprite variant alice.happy changed to Background shows "Only sprites can have a variant." and locks Save', () => {
    const target = asset('alice.happy', 'sprite', 'png', 50_000);
    const { dialog, onSave } = renderEdit(target, [
      target,
      asset('alice', 'sprite', 'png', 40_000),
      asset('bg_room', 'background', 'png', 880_640),
    ]);

    chooseCategory(dialog, 'Background');

    expect(within(dialog).getByText('Only sprites can have a variant.')).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();
    fireEvent.click(saveButton(dialog));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27: Save Changes is disabled while nothing has changed', () => {
    const { dialog, onSave } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    expect(saveButton(dialog)).toBeDisabled();
    fireEvent.click(saveButton(dialog));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27: Escape closes without saving', () => {
    const { dialog, onSave, onClose } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    chooseCategory(dialog, 'UI');
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(onClose).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27: the X button "Close edit asset dialog" closes without saving', () => {
    const { dialog, onSave, onClose } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    chooseCategory(dialog, 'UI');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close edit asset dialog' }));

    expect(onClose).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-27 (goldfish F1): clicking the backdrop does not close or discard pending changes', () => {
    const { dialog, onSave, onClose } = renderEdit(asset('bg_room', 'background', 'png', 880_640));

    chooseCategory(dialog, 'UI');
    fireEvent.click(screen.getByTestId('modal-asset-edit'));

    expect(onClose).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(categorySelect(dialog).value).toBe('ui');
  });

  it('TC-27: "Delete Asset…" calls onRequestDelete with the asset', () => {
    const target = asset('bg_room', 'background', 'png', 880_640);
    const { dialog, onRequestDelete, onSave } = renderEdit(target);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Asset…' }));

    expect(onRequestDelete).toHaveBeenCalledTimes(1);
    expect(onRequestDelete).toHaveBeenCalledWith(target);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('uses wider preview-aligned max-w-[580px] panel and opens zoom lightbox on preview click with Escape priority', () => {
    const target = asset('bg_room', 'background', 'png', 880_640);
    const { dialog, onClose } = renderEdit(target);

    const panel = dialog.firstElementChild as HTMLElement;
    expect(panel.className).toContain('max-w-[580px]');
    expect(saveButton(dialog).className).toContain('px-5');
    expect(saveButton(dialog).className).toContain('text-tf-sm');
    expect(within(dialog).getByRole('button', { name: 'Delete Asset…' }).className).toContain(
      'border-tf-danger-bd',
    );

    const previewBtn = within(dialog).getByRole('button', { name: 'Preview bg_room' });
    expect(previewBtn.className).toContain('h-[176px]');
    fireEvent.click(previewBtn);

    const lightbox = screen.getByTestId('modal-edit-preview-lightbox');
    expect(lightbox).toBeInTheDocument();
    expect(within(lightbox).getByText('bg_room')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('modal-edit-preview-lightbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(previewBtn);
    expect(screen.getByTestId('modal-edit-preview-lightbox')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-close-edit-preview'));
    expect(screen.queryByTestId('modal-edit-preview-lightbox')).not.toBeInTheDocument();
  });
});
