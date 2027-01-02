// apps/editor/tests/asset_modal.test.tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import {
  validateAssetFile,
  slugifyAssetId,
  parseSpriteFilename,
} from '../src/core/utils/assetValidation';
import { EditAssetModal, type EditAssetModalProps } from '../src/components/studio/EditAssetModal';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import type { RenameAssetResult } from '../src/core/stores/projectStore';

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

describe('Accented file names in asset validation (TASK-beginner-usability)', () => {
  it.each([
    ['Nền ga.png', 'nen_ga'],
    ['Đêm khuya.mp3', 'dem_khuya'],
    ['Mẹ.png', 'me'],
    ['Vui vẻ.png', 'vui_ve'],
    ['1 Đường.png', '_1_duong'],
  ])('TC-16: %s gives the id %s from precomposed and from combining characters', (fileName, id) => {
    for (const form of ['NFC', 'NFD'] as const) {
      const name = fileName.normalize(form);
      expect(slugifyAssetId(name)).toBe(id);
      expect(validateAssetFile(new File(['x'], name)).suggestedId).toBe(id);
    }
  });

  // Values recorded before accents were handled: these must not change.
  it.each([
    ['My Story.png', 'my_story'],
    ['한국.png', 'asset'],
    ['が.png', 'asset'],
    ['ガンダム 2.png', '_2'],
    ['東京 story.png', 'story'],
    ['🎮.png', 'asset'],
    ['🎮 Game.png', 'game'],
  ])('TC-16: %s still gives the id %s', (fileName, id) => {
    expect(slugifyAssetId(fileName.normalize('NFC'))).toBe(id);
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

// ==========================================================================
// TC-02, TC-03 (TASK-asset-edit-inline-workflows, Pha 1): Inline rename trong EditAssetModal (AC-02)
// ==========================================================================

interface InlineEditAssetModalProps extends EditAssetModalProps {
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
}

function makeProjectForAssetModal(assets: ReadonlyArray<AssetRef>): Project {
  return {
    id: 'proj-edit-asset',
    title: 'Edit Asset Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [{ id: 'f1', name: 'chapter1.vns', order: 0, version: 1, content: '' }],
    variables: [],
    assets: [...assets],
    uiScreens: [],
    customScripts: [],
  };
}

function makeUsageForAsset(assetId: string): AssetUsageIndex {
  const ref: AssetReference = {
    assetId,
    kind: 'background',
    loc: { fileId: 'f1', line: 3, col: 1 },
  };
  return {
    exactById: new Map([[assetId, [ref]]]),
    resolvedById: new Map([[assetId, [ref]]]),
    bySprite: new Map(),
    unused: new Set(),
  };
}

function findInlineCancelButton(dialog: HTMLElement): HTMLElement {
  const applyBtn = within(dialog).getByRole('button', { name: 'Apply' });
  let cur: HTMLElement | null = applyBtn.parentElement;
  while (cur && cur !== dialog) {
    const hasSave = within(cur).queryByRole('button', { name: 'Save Changes' }) !== null;
    if (!hasSave) {
      const cancels = within(cur).queryAllByRole('button', { name: /^Cancel/i });
      if (cancels.length === 1 && cancels[0]) {
        return cancels[0];
      }
    }
    cur = cur.parentElement;
  }
  throw new Error('Inline Cancel button not found near Apply button');
}

function renderEditInline(options: {
  asset: AssetRef;
  existingAssets?: AssetRef[];
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRequestRename?: (asset: AssetRef) => void;
}) {
  const onSave = vi.fn();
  const onRequestDelete = vi.fn();
  const onClose = vi.fn();
  const existingAssets = options.existingAssets ?? [options.asset];

  const makeProps = (
    override: Partial<InlineEditAssetModalProps> = {},
  ): InlineEditAssetModalProps => {
    const targetAsset = override.asset ?? options.asset;
    const pool = override.existingAssets ?? existingAssets;
    return {
      asset: targetAsset,
      existingAssets: pool,
      project: override.project ?? options.project ?? makeProjectForAssetModal(pool),
      assetUsage:
        'assetUsage' in override
          ? override.assetUsage
          : 'assetUsage' in options
            ? options.assetUsage
            : makeUsageForAsset(targetAsset.id),
      assetUsageStale: override.assetUsageStale ?? options.assetUsageStale ?? false,
      onSave,
      onRequestDelete,
      onClose,
      ...(options.onRenameAsset ? { onRenameAsset: options.onRenameAsset } : {}),
      ...(options.onRequestRename ? { onRequestRename: options.onRequestRename } : {}),
      ...override,
    };
  };

  const utils = render(<EditAssetModal {...(makeProps() as EditAssetModalProps)} />);
  const getDialog = (id = options.asset.id) =>
    screen.getByRole('dialog', { name: `Edit Asset · ${id}` });
  const rerenderProps = (override: Partial<InlineEditAssetModalProps>) => {
    utils.rerender(<EditAssetModal {...(makeProps(override) as EditAssetModalProps)} />);
  };

  return { ...utils, getDialog, rerenderProps, onSave, onRequestDelete, onClose };
}

describe('TC-02 & TC-03: EditAssetModal inline rename (AC-02)', () => {
  it('TC-02: Enter applies inline rename, keeps modal open with new ID, preserves Category and Change File, and Save Changes submits new ID', async () => {
    const original = asset('bg_room', 'background', 'png', 880_640, 2);
    const other = asset('bg_park', 'background', 'png', 400_000, 1);
    let rerenderFn: (nextId: string) => void = () => {};

    const onRenameAsset = vi.fn(
      async (_oldId: string, newId: string): Promise<RenameAssetResult> => {
        rerenderFn(newId);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave, onClose } = renderEditInline({
      asset: original,
      existingAssets: [original, other],
      onRenameAsset,
    });

    rerenderFn = (newId: string) => {
      const renamed: AssetRef = { ...original, id: newId };
      const nextAssets = [renamed, other];
      rerenderProps({
        asset: renamed,
        existingAssets: nextAssets,
        project: makeProjectForAssetModal(nextAssets),
        assetUsage: makeUsageForAsset(newId),
      });
    };

    const dialog = getDialog('bg_room');
    const file = makeFile('new_room.webp', 3000, 'image/webp');
    chooseCategory(dialog, 'UI');
    changeFile(dialog, file);
    expect(dialog).toHaveTextContent('WEBP · 3 KB');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    expect(screen.queryByTestId('modal-asset-rename')).not.toBeInTheDocument();

    const newIdInput = within(dialog).getByLabelText('New ID');
    expect(newIdInput).toHaveValue('bg_room');

    fireEvent.change(newIdInput, { target: { value: 'bg_hall' } });
    fireEvent.keyDown(newIdInput, { key: 'Enter' });

    await waitFor(() => expect(onRenameAsset).toHaveBeenCalledWith('bg_room', 'bg_hall'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const updatedDialog = getDialog('bg_hall');
    expect(within(updatedDialog).queryByLabelText('New ID')).not.toBeInTheDocument();
    expect(categorySelect(updatedDialog).value).toBe('ui');
    expect(updatedDialog).toHaveTextContent('WEBP · 3 KB');

    fireEvent.click(saveButton(updatedDialog));

    expect(onSave).toHaveBeenCalledTimes(1);
    const [saved, savedFile] = onSave.mock.calls[0] as [AssetRef, File | undefined];
    expect(saved).toEqual({
      ...original,
      id: 'bg_hall',
      category: 'ui',
      ext: 'webp',
      sizeBytes: file.size,
      version: 3,
    });
    expect(savedFile).toBe(file);
  });

  it('TC-02: Apply button commits inline rename and Save Changes sends the new ID with unsaved category', async () => {
    const original = asset('bg_room', 'background', 'png', 880_640, 2);
    let rerenderFn: (nextId: string) => void = () => {};

    const onRenameAsset = vi.fn(
      async (_oldId: string, newId: string): Promise<RenameAssetResult> => {
        rerenderFn(newId);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave, onClose } = renderEditInline({
      asset: original,
      onRenameAsset,
    });

    rerenderFn = (newId: string) => {
      const renamed: AssetRef = { ...original, id: newId };
      rerenderProps({
        asset: renamed,
        existingAssets: [renamed],
        project: makeProjectForAssetModal([renamed]),
        assetUsage: makeUsageForAsset(newId),
      });
    };

    const dialog = getDialog('bg_room');
    chooseCategory(dialog, 'UI');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    const newIdInput = within(dialog).getByLabelText('New ID');
    fireEvent.change(newIdInput, { target: { value: 'bg_hall' } });

    const applyBtn = within(dialog).getByRole('button', { name: 'Apply' });
    expect(applyBtn).not.toBeDisabled();
    fireEvent.click(applyBtn);

    await waitFor(() => expect(onRenameAsset).toHaveBeenCalledWith('bg_room', 'bg_hall'));
    expect(onClose).not.toHaveBeenCalled();

    const updatedDialog = getDialog('bg_hall');
    expect(within(updatedDialog).queryByLabelText('New ID')).not.toBeInTheDocument();
    expect(categorySelect(updatedDialog).value).toBe('ui');

    fireEvent.click(saveButton(updatedDialog));
    expect(onSave).toHaveBeenCalledTimes(1);
    const [saved] = onSave.mock.calls[0] as [AssetRef, File | undefined];
    expect(saved).toEqual({ ...original, id: 'bg_hall', category: 'ui' });
  });

  it('TC-03: duplicate ID shows error, disables Apply, and Enter does not invoke onRenameAsset or onSave', () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    const other = asset('bg_park', 'background', 'png', 400_000);
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));

    const { getDialog, onSave } = renderEditInline({
      asset: original,
      existingAssets: [original, other],
      onRenameAsset,
    });

    const dialog = getDialog('bg_room');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));

    const newIdInput = within(dialog).getByLabelText('New ID');
    fireEvent.change(newIdInput, { target: { value: 'bg_park' } });

    expect(within(dialog).getByText("'bg_park' already exists.")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    fireEvent.keyDown(newIdInput, { key: 'Enter' });
    expect(onRenameAsset).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-03: assetUsage={null} and assetUsageStale={true} show stale-index warning and disable Apply', () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));

    const { getDialog, rerenderProps } = renderEditInline({
      asset: original,
      assetUsage: null,
      onRenameAsset,
    });

    const dialog = getDialog('bg_room');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));

    const newIdInput = within(dialog).getByLabelText('New ID');
    fireEvent.change(newIdInput, { target: { value: 'bg_hall' } });

    expect(within(dialog).getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    fireEvent.keyDown(newIdInput, { key: 'Enter' });
    expect(onRenameAsset).not.toHaveBeenCalled();

    rerenderProps({ assetUsage: makeUsageForAsset('bg_room'), assetUsageStale: true });
    expect(within(dialog).getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('TC-03: storage_error result keeps inline rename open and shows alert error', async () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({
      ok: false,
      reason: 'storage_error',
    }));

    const { getDialog, onClose } = renderEditInline({
      asset: original,
      onRenameAsset,
    });

    const dialog = getDialog('bg_room');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(dialog).getByLabelText('New ID'), { target: { value: 'bg_hall' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    expect(
      await within(dialog).findByText('Could not save the rename. Try again.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('New ID')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-03: inline Cancel and Escape cancel inline rename without closing modal; next Escape closes modal', () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));

    const { getDialog, onClose } = renderEditInline({
      asset: original,
      onRenameAsset,
    });

    const dialog = getDialog('bg_room');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(dialog).getByLabelText('New ID'), { target: { value: 'bg_hall' } });
    fireEvent.click(findInlineCancelButton(dialog));

    expect(within(dialog).queryByLabelText('New ID')).not.toBeInTheDocument();
    expect(onRenameAsset).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(getDialog('bg_room')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    const newIdInput = within(dialog).getByLabelText('New ID');
    fireEvent.change(newIdInput, { target: { value: 'bg_hall' } });
    fireEvent.keyDown(newIdInput, { key: 'Escape' });

    expect(within(dialog).queryByLabelText('New ID')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-03 regression (F4): stale pending rename settling after Cancel and reopen does not close or overwrite reopened inline rename', async () => {
    const original = asset('bg_room', 'background', 'png', 880_640);
    let resolveFirst!: (result: RenameAssetResult) => void;
    let resolveSecond!: (result: RenameAssetResult) => void;
    const onRenameAsset = vi
      .fn<(oldId: string, newId: string) => Promise<RenameAssetResult>>()
      .mockImplementationOnce(
        () =>
          new Promise<RenameAssetResult>(resolve => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<RenameAssetResult>(resolve => {
            resolveSecond = resolve;
          }),
      );

    const { getDialog } = renderEditInline({
      asset: original,
      onRenameAsset,
    });

    const dialog = getDialog('bg_room');

    // Cycle 1: stale error must not inject into reopened inline rename
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(dialog).getByLabelText('New ID'), { target: { value: 'bg_hall' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    fireEvent.click(findInlineCancelButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(dialog).getByLabelText('New ID'), { target: { value: 'bg_lobby' } });

    resolveFirst({ ok: false, reason: 'storage_error' });
    await Promise.resolve();
    await Promise.resolve();

    expect(within(dialog).getByLabelText('New ID')).toHaveValue('bg_lobby');
    expect(
      within(dialog).queryByText('Could not save the rename. Try again.'),
    ).not.toBeInTheDocument();

    // Cycle 2: stale { ok: true } must not close reopened inline rename
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    fireEvent.click(findInlineCancelButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename…' }));
    fireEvent.change(within(dialog).getByLabelText('New ID'), { target: { value: 'bg_final' } });

    resolveSecond({ ok: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(within(dialog).getByLabelText('New ID')).toHaveValue('bg_final');
  });
});
