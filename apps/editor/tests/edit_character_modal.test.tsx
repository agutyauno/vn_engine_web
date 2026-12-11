// apps/editor/tests/edit_character_modal.test.tsx
// @vitest-environment jsdom
// TC-41 (TASK-asset-identity, Pha C3b): modal Edit Sprite.
// AC-22, AC-23, AC-33, AC-34; contract `EditCharacterModalProps` ở mục
// "Pha C3b › Làm rõ khi vào pha (2026-12-07)".
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { parseAssetId, type AssetReference } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import type { RenameAssetResult } from '../src/core/stores/projectStore';
import { IMAGE_ACCEPT } from '../src/core/utils/assetEditHelpers';
import {
  EditCharacterModal,
  type EditCharacterModalProps,
  type SpriteVariantChange,
} from '../src/components/studio/EditCharacterModal';

// --------------------------------------------------------------------------
// Fixtures
// --------------------------------------------------------------------------

function asset(
  id: string,
  category: AssetRef['category'],
  sizeBytes: number,
  options: { ext?: string; version?: number } = {},
): AssetRef {
  const base: AssetRef = {
    id,
    category,
    ext: options.ext ?? 'png',
    storageUrl: `blob:${id}`,
    sizeBytes,
  };
  return options.version === undefined ? base : { ...base, version: options.version };
}

function makeProject(assets: AssetRef[]): Project {
  return {
    id: 'proj-edit-sprite',
    title: 'Edit Sprite Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [{ id: 'f1', name: 'main.vns', order: 0, version: 1, content: '"Hello"\n' }],
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
  };
}

/** alice (trần, không bị che) + 2 biểu cảm, cộng asset của nhân vật khác và background. */
const plainAssets: AssetRef[] = [
  asset('alice', 'sprite', 50_000),
  asset('alice.happy', 'sprite', 900_000, { version: 2 }),
  asset('alice.sad', 'sprite', 200_000),
  asset('bob.happy', 'sprite', 20_000),
  asset('bg_room', 'background', 880_640),
];

/** alice bị che bởi alice.default (AC-33). */
const shadowedAssets: AssetRef[] = [
  asset('alice', 'sprite', 50_000),
  asset('alice.default', 'sprite', 60_000),
  asset('alice.happy', 'sprite', 900_000),
  asset('bg_room', 'background', 880_640),
];

type OnSave = (changes: ReadonlyArray<SpriteVariantChange>) => void;

function makeHandlers() {
  return {
    onSave: vi.fn<OnSave>(),
    onRequestRenameSprite: vi.fn<(sprite: string) => void>(),
    onRequestRenameVariant: vi.fn<(id: string) => void>(),
    onRequestDeleteAsset: vi.fn<(id: string) => void>(),
    onRequestDeleteSprite: vi.fn<(sprite: string) => void>(),
    onRequestAddVariants: vi.fn<(sprite: string) => void>(),
    onClose: vi.fn<() => void>(),
  };
}

function renderModal(
  options: {
    assets?: AssetRef[];
    sprite?: string;
    initialVariantId?: string;
    hasNestedModalOpen?: boolean;
  } = {},
) {
  const handlers = makeHandlers();
  const sprite = options.sprite ?? 'alice';
  const buildProps = (assets: AssetRef[]): EditCharacterModalProps => ({
    sprite,
    initialVariantId: options.initialVariantId,
    project: makeProject(assets),
    assetUsage: null,
    hasNestedModalOpen: options.hasNestedModalOpen,
    ...handlers,
  });
  const utils = render(<EditCharacterModal {...buildProps(options.assets ?? plainAssets)} />);
  const getDialog = () => screen.getByRole('dialog', { name: `Edit Sprite · ${sprite}` });
  const rerenderWithAssets = (assets: AssetRef[]) =>
    utils.rerender(<EditCharacterModal {...buildProps(assets)} />);
  return { ...utils, ...handlers, getDialog, rerenderWithAssets };
}

function variantButton(dialog: HTMLElement, label: string): HTMLElement {
  return within(dialog).getByRole('button', { name: label });
}

function selectVariant(dialog: HTMLElement, label: string): void {
  fireEvent.click(variantButton(dialog, label));
}

function categorySelect(dialog: HTMLElement): HTMLSelectElement {
  return within(dialog).getByRole('combobox', { name: 'Category' }) as HTMLSelectElement;
}

function chooseCategory(dialog: HTMLElement, label: string): void {
  const select = categorySelect(dialog);
  const option = Array.from(select.options).find(o => o.textContent?.trim() === label);
  if (!option) throw new Error(`Category option "${label}" not found`);
  fireEvent.change(select, { target: { value: option.value } });
}

function selectedCategoryLabel(dialog: HTMLElement): string {
  const select = categorySelect(dialog);
  return select.options[select.selectedIndex]?.textContent?.trim() ?? '';
}

function makeFile(name: string, size: number, type = ''): File {
  return new File(['x'.repeat(size)], name, { type });
}

function changeFile(dialog: HTMLElement, file: File): void {
  const input = dialog.querySelector('input[type="file"]');
  if (!input) throw new Error('File input not found in edit sprite dialog');
  fireEvent.change(input, { target: { files: [file] } });
}

function saveButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: 'Save Changes' });
}

function savedChanges(
  onSave: ReturnType<typeof vi.fn<OnSave>>,
): ReadonlyArray<SpriteVariantChange> {
  expect(onSave).toHaveBeenCalledTimes(1);
  const call = onSave.mock.calls[0];
  if (!call) throw new Error('onSave was not called');
  return call[0];
}

const SHADOW_WARNING = 'alice will not be used because alice.default takes priority';

// --------------------------------------------------------------------------
// Tests
// --------------------------------------------------------------------------

describe('TC-41: Edit Sprite modal (AC-22, AC-33, AC-34)', () => {
  describe('header and variant row', () => {
    it('TC-41: dialog is titled "Edit Sprite · <sprite>" and lists only that sprite\'s variants with a count', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      expect(dialog).toHaveTextContent('Variants (3)');
      expect(variantButton(dialog, 'default')).toBeInTheDocument();
      expect(variantButton(dialog, 'happy')).toBeInTheDocument();
      expect(variantButton(dialog, 'sad')).toBeInTheDocument();
      // Biểu cảm của nhân vật khác không xuất hiện.
      expect(within(dialog).queryByRole('button', { name: 'bob.happy' })).not.toBeInTheDocument();
    });

    it('TC-41: bare alice without alice.default is labelled "default" and shows no shadow callout (AC-22)', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      expect(variantButton(dialog, 'default')).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'alice' })).not.toBeInTheDocument();
      expect(dialog).not.toHaveTextContent('will not be used');
      expect(
        within(dialog).queryByRole('button', { name: 'Delete alice…' }),
      ).not.toBeInTheDocument();
    });

    it('TC-41: with alice.default, alice.default is labelled "default" and bare alice is labelled "alice" with the AC-33 tooltip', () => {
      const { getDialog } = renderModal({ assets: shadowedAssets });
      const dialog = getDialog();

      expect(dialog).toHaveTextContent('Variants (3)');
      expect(variantButton(dialog, 'default')).toBeInTheDocument();
      const shadowed = variantButton(dialog, 'alice');
      expect(shadowed).toHaveAttribute('title', SHADOW_WARNING);
      expect(variantButton(dialog, 'default')).not.toHaveAttribute('title', SHADOW_WARNING);
    });

    it('TC-41: the selected variant button has aria-pressed=true and the others false', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'true');
      expect(variantButton(dialog, 'happy')).toHaveAttribute('aria-pressed', 'false');

      selectVariant(dialog, 'happy');

      expect(variantButton(dialog, 'happy')).toHaveAttribute('aria-pressed', 'true');
      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'false');
      expect(variantButton(dialog, 'sad')).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('initial selection', () => {
    it('TC-41: initialVariantId selects that variant', () => {
      const { getDialog } = renderModal({ initialVariantId: 'alice.sad' });
      const dialog = getDialog();

      expect(variantButton(dialog, 'sad')).toHaveAttribute('aria-pressed', 'true');
      expect(within(dialog).getByRole('img', { name: 'alice.sad' })).toBeInTheDocument();
    });

    it('TC-41: without initialVariantId the default is selected (bare alice when there is no alice.default)', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'true');
      expect(within(dialog).getByRole('img', { name: 'alice' })).toBeInTheDocument();
    });

    it('TC-41: without initialVariantId the default is alice.default when alice is shadowed', () => {
      const { getDialog } = renderModal({ assets: shadowedAssets });
      const dialog = getDialog();

      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'true');
      expect(within(dialog).getByRole('img', { name: 'alice.default' })).toBeInTheDocument();
    });

    it('TC-41: without initialVariantId and without a bare id the smallest variant is selected (resolveDefaultSpriteId)', () => {
      const { getDialog } = renderModal({
        assets: [asset('alice.sad', 'sprite', 1_000), asset('alice.happy', 'sprite', 1_000)],
      });
      const dialog = getDialog();

      expect(variantButton(dialog, 'happy')).toHaveAttribute('aria-pressed', 'true');
      expect(variantButton(dialog, 'sad')).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('selected variant details', () => {
    it('TC-41: selecting a variant shows its image, id, "show <id>" snippet and info line', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');

      expect(within(dialog).getByRole('img', { name: 'alice.happy' })).toBeInTheDocument();
      expect(within(dialog).getAllByText('alice.happy').length).toBeGreaterThanOrEqual(1);
      expect(dialog).toHaveTextContent('show alice.happy');
      // 900 000 B → 879 KB
      expect(dialog).toHaveTextContent('PNG · 879 KB');
    });

    it('TC-41: the Category select of a sprite variant lists Background, Sprite, UI with Sprite selected', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      const labels = Array.from(categorySelect(dialog).options).map(
        o => o.textContent?.trim() ?? '',
      );
      expect(labels).toEqual(['Background', 'Sprite', 'UI']);
      expect(selectedCategoryLabel(dialog)).toBe('Sprite');
    });

    it('TC-41: the shadowed bare alice shows its image and id but no "show alice" snippet (AC-34)', () => {
      const { getDialog } = renderModal({ assets: shadowedAssets, initialVariantId: 'alice' });
      const dialog = getDialog();

      expect(variantButton(dialog, 'alice')).toHaveAttribute('aria-pressed', 'true');
      expect(within(dialog).getByRole('img', { name: 'alice' })).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(/show alice(?!\.)/);
    });

    it('TC-41: switching from the shadowed alice to alice.default shows "show alice.default"', () => {
      const { getDialog } = renderModal({ assets: shadowedAssets, initialVariantId: 'alice' });
      const dialog = getDialog();

      selectVariant(dialog, 'default');

      expect(dialog).toHaveTextContent('show alice.default');
    });
  });

  describe('AC-33 callout', () => {
    it('TC-41: with alice and alice.default the callout warns and offers "Delete alice…" and "Delete alice.default…"', () => {
      const { getDialog, onRequestDeleteAsset, onClose, onSave } = renderModal({
        assets: shadowedAssets,
      });
      const dialog = getDialog();

      expect(dialog).toHaveTextContent(SHADOW_WARNING);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete alice…' }));
      expect(onRequestDeleteAsset).toHaveBeenCalledTimes(1);
      expect(onRequestDeleteAsset).toHaveBeenLastCalledWith('alice');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete alice.default…' }));
      expect(onRequestDeleteAsset).toHaveBeenCalledTimes(2);
      expect(onRequestDeleteAsset).toHaveBeenLastCalledWith('alice.default');

      expect(onClose).not.toHaveBeenCalled();
      expect(onSave).not.toHaveBeenCalled();
    });
  });

  describe('separate actions (Rename/Delete/Add variants)', () => {
    it('TC-41: "Rename sprite…" calls onRequestRenameSprite with the sprite name and the selected variant id and keeps the modal open', () => {
      const { getDialog, onRequestRenameSprite, onClose, onSave } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));

      expect(onRequestRenameSprite).toHaveBeenCalledTimes(1);
      expect(onRequestRenameSprite).toHaveBeenCalledWith('alice', 'alice.happy');
      expect(onClose).not.toHaveBeenCalled();
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: "Rename variant…" calls onRequestRenameVariant with the selected variant id', () => {
      const { getDialog, onRequestRenameVariant, onClose } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));

      expect(onRequestRenameVariant).toHaveBeenCalledTimes(1);
      expect(onRequestRenameVariant).toHaveBeenCalledWith('alice.happy');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('TC-41: "Delete variant…" calls onRequestDeleteAsset with the selected variant id', () => {
      const { getDialog, onRequestDeleteAsset, onClose } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'sad');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete variant…' }));

      expect(onRequestDeleteAsset).toHaveBeenCalledTimes(1);
      expect(onRequestDeleteAsset).toHaveBeenCalledWith('alice.sad');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('TC-41: "Delete Sprite…" calls onRequestDeleteSprite with the sprite name', () => {
      const { getDialog, onRequestDeleteSprite, onClose, onSave } = renderModal();
      const dialog = getDialog();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Sprite…' }));

      expect(onRequestDeleteSprite).toHaveBeenCalledTimes(1);
      expect(onRequestDeleteSprite).toHaveBeenCalledWith('alice');
      expect(onClose).not.toHaveBeenCalled();
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: "+ Add variants…" calls onRequestAddVariants with the sprite name', () => {
      const { getDialog, onRequestAddVariants, onClose } = renderModal();
      const dialog = getDialog();

      fireEvent.click(within(dialog).getByRole('button', { name: /^\+?\s*Add variants…$/ }));

      expect(onRequestAddVariants).toHaveBeenCalledTimes(1);
      expect(onRequestAddVariants).toHaveBeenCalledWith('alice');
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('pending changes (Category, Change File) and Save', () => {
    it('TC-41: Save Changes is disabled while nothing has changed', () => {
      const { getDialog, onSave } = renderModal();
      const dialog = getDialog();

      expect(saveButton(dialog)).toBeDisabled();
      fireEvent.click(saveButton(dialog));
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: changing Category of one variant then Cancel closes without saving', () => {
      const { getDialog, onSave, onClose } = renderModal({
        assets: [asset('bob', 'sprite', 10_000)],
        sprite: 'bob',
      });
      const dialog = getDialog();

      chooseCategory(dialog, 'Background');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });

    it('TC-41: changing Category then Escape closes without saving', () => {
      const { getDialog, onSave, onClose } = renderModal({
        assets: [asset('bob', 'sprite', 10_000)],
        sprite: 'bob',
      });
      const dialog = getDialog();

      chooseCategory(dialog, 'Background');
      fireEvent.keyDown(dialog, { key: 'Escape' });

      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });

    it('TC-41: changing Category then the X button "Close edit sprite dialog" closes without saving', () => {
      const { getDialog, onSave, onClose } = renderModal({
        assets: [asset('bob', 'sprite', 10_000)],
        sprite: 'bob',
      });
      const dialog = getDialog();

      chooseCategory(dialog, 'Background');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close edit sprite dialog' }));

      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });

    it('TC-41: a valid Category change (single-asset sprite bob → Background) saves the new category and closes', () => {
      const original = asset('bob', 'sprite', 10_000, { version: 3 });
      const { getDialog, onSave, onClose } = renderModal({ assets: [original], sprite: 'bob' });
      const dialog = getDialog();

      chooseCategory(dialog, 'Background');
      expect(saveButton(dialog)).not.toBeDisabled();
      fireEvent.click(saveButton(dialog));

      const changes = savedChanges(onSave);
      expect(changes).toHaveLength(1);
      expect(changes[0]?.asset).toEqual({ ...original, category: 'background' });
      expect(changes[0]?.file).toBeUndefined();
      expect(onClose).toHaveBeenCalled();
    });

    it('TC-41: Category changes on two different variants are kept when switching back and forth', () => {
      const { getDialog } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');
      chooseCategory(dialog, 'Background');
      selectVariant(dialog, 'sad');
      expect(selectedCategoryLabel(dialog)).toBe('Sprite');
      chooseCategory(dialog, 'UI');

      selectVariant(dialog, 'happy');
      expect(selectedCategoryLabel(dialog)).toBe('Background');
      selectVariant(dialog, 'sad');
      expect(selectedCategoryLabel(dialog)).toBe('UI');
      selectVariant(dialog, 'default');
      expect(selectedCategoryLabel(dialog)).toBe('Sprite');
    });

    it('TC-41: a Category error (alice.happy → Background) shows "Only sprites can have a variant." and locks Save Changes', () => {
      const { getDialog, onSave } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');
      chooseCategory(dialog, 'Background');

      expect(within(dialog).getByText('Only sprites can have a variant.')).toBeInTheDocument();
      expect(saveButton(dialog)).toBeDisabled();
      fireEvent.click(saveButton(dialog));
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: an error on another variant still locks Save Changes while a valid change is selected', () => {
      const { getDialog, onSave } = renderModal();
      const dialog = getDialog();

      selectVariant(dialog, 'happy');
      changeFile(dialog, makeFile('happy.webp', 3000, 'image/webp'));
      expect(saveButton(dialog)).not.toBeDisabled();

      selectVariant(dialog, 'sad');
      chooseCategory(dialog, 'Background');
      expect(saveButton(dialog)).toBeDisabled();

      selectVariant(dialog, 'happy');
      expect(saveButton(dialog)).toBeDisabled();
      fireEvent.click(saveButton(dialog));
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: Change File with an audio file on a sprite variant shows the mismatch error and locks Save', () => {
      const { getDialog, onSave } = renderModal();
      const dialog = getDialog();

      changeFile(dialog, makeFile('rain.ogg', 1000, 'audio/ogg'));

      expect(within(dialog).getByText('File type does not match sprite.')).toBeInTheDocument();
      expect(saveButton(dialog)).toBeDisabled();
      fireEvent.click(saveButton(dialog));
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: Change File updates the info line and Save bumps version by 1 for that variant only', () => {
      const happy = plainAssets[1];
      if (!happy) throw new Error('fixture missing');
      const { getDialog, onSave } = renderModal();
      const dialog = getDialog();
      const file = makeFile('happy_new.webp', 3000, 'image/webp');

      selectVariant(dialog, 'happy');
      changeFile(dialog, file);
      expect(dialog).toHaveTextContent('WEBP · 3 KB');
      expect(onSave).not.toHaveBeenCalled();

      fireEvent.click(saveButton(dialog));

      const changes = savedChanges(onSave);
      expect(changes).toHaveLength(1);
      expect(changes[0]?.asset).toEqual({
        ...happy,
        ext: 'webp',
        sizeBytes: file.size,
        version: 3,
      });
      expect(changes[0]?.file).toBe(file);
    });

    it('TC-41: Change File on a variant without version saves version 2', () => {
      const { getDialog, onSave } = renderModal({ initialVariantId: 'alice.sad' });
      const dialog = getDialog();
      const file = makeFile('sad.webp', 2000, 'image/webp');

      changeFile(dialog, file);
      fireEvent.click(saveButton(dialog));

      const changes = savedChanges(onSave);
      expect(changes).toHaveLength(1);
      expect(changes[0]?.asset.id).toBe('alice.sad');
      expect(changes[0]?.asset.version).toBe(2);
    });

    it('TC-41: changes on two variants are kept across switching and Save Changes calls onSave once with both', () => {
      const { getDialog, onSave, onClose } = renderModal();
      const dialog = getDialog();
      const happyFile = makeFile('happy.webp', 3000, 'image/webp');
      const sadFile = makeFile('sad.webp', 4000, 'image/webp');

      selectVariant(dialog, 'happy');
      changeFile(dialog, happyFile);
      selectVariant(dialog, 'sad');
      changeFile(dialog, sadFile);
      selectVariant(dialog, 'happy');
      expect(dialog).toHaveTextContent('WEBP · 3 KB');
      selectVariant(dialog, 'default');
      expect(dialog).toHaveTextContent('PNG · 49 KB');

      fireEvent.click(saveButton(dialog));

      const changes = savedChanges(onSave);
      expect(changes).toHaveLength(2);
      const byId = new Map(changes.map(c => [c.asset.id, c]));
      expect(byId.get('alice.happy')?.file).toBe(happyFile);
      expect(byId.get('alice.happy')?.asset.version).toBe(3);
      expect(byId.get('alice.happy')?.asset.ext).toBe('webp');
      expect(byId.get('alice.sad')?.file).toBe(sadFile);
      expect(byId.get('alice.sad')?.asset.sizeBytes).toBe(sadFile.size);
      expect(byId.has('alice')).toBe(false);
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('Escape with a nested dialog', () => {
    it('TC-41: with hasNestedModalOpen=true Escape does not close the modal', () => {
      const { getDialog, onClose } = renderModal({ hasNestedModalOpen: true });
      const dialog = getDialog();

      fireEvent.keyDown(dialog, { key: 'Escape' });
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(onClose).not.toHaveBeenCalled();
    });

    it('TC-41: without a nested dialog Escape on the document closes the modal', () => {
      const { onClose } = renderModal();

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('project updates after nested dialogs', () => {
    it('TC-41: when the selected variant is removed from project, the default is selected again', () => {
      const { getDialog, rerenderWithAssets } = renderModal({ initialVariantId: 'alice.happy' });
      expect(variantButton(getDialog(), 'happy')).toHaveAttribute('aria-pressed', 'true');

      rerenderWithAssets(plainAssets.filter(a => a.id !== 'alice.happy'));

      const dialog = getDialog();
      expect(within(dialog).queryByRole('button', { name: 'happy' })).not.toBeInTheDocument();
      expect(dialog).toHaveTextContent('Variants (2)');
      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'true');
      expect(within(dialog).getByRole('img', { name: 'alice' })).toBeInTheDocument();
    });

    it('TC-41: pending changes of a removed variant are dropped', () => {
      const { getDialog, rerenderWithAssets, onSave } = renderModal({
        initialVariantId: 'alice.happy',
      });
      changeFile(getDialog(), makeFile('happy.webp', 3000, 'image/webp'));
      expect(saveButton(getDialog())).not.toBeDisabled();

      rerenderWithAssets(plainAssets.filter(a => a.id !== 'alice.happy'));

      const dialog = getDialog();
      expect(saveButton(dialog)).toBeDisabled();
      fireEvent.click(saveButton(dialog));
      expect(onSave).not.toHaveBeenCalled();
    });

    it('TC-41: when alice.default is deleted, the AC-33 callout disappears and bare alice is labelled "default"', () => {
      const { getDialog, rerenderWithAssets } = renderModal({ assets: shadowedAssets });
      expect(getDialog()).toHaveTextContent(SHADOW_WARNING);

      rerenderWithAssets(shadowedAssets.filter(a => a.id !== 'alice.default'));

      const dialog = getDialog();
      expect(dialog).not.toHaveTextContent('will not be used');
      expect(within(dialog).queryByRole('button', { name: 'alice' })).not.toBeInTheDocument();
      expect(variantButton(dialog, 'default')).toHaveAttribute('aria-pressed', 'true');
      expect(dialog).toHaveTextContent('show alice');
    });

    it('uses wider preview-aligned max-w-[680px] panel with horizontal portrait strip and zoom lightbox', () => {
      const { getDialog, onClose } = renderModal({ initialVariantId: 'alice.happy' });
      const dialog = getDialog();

      const panel = dialog.firstElementChild as HTMLElement;
      expect(panel.className).toContain('max-w-[680px]');
      expect(saveButton(dialog).className).toContain('px-5');
      expect(saveButton(dialog).className).toContain('text-tf-sm');
      expect(within(dialog).getByRole('button', { name: 'Delete Sprite…' }).className).toContain(
        'border-tf-danger-bd',
      );
      expect(within(dialog).getByRole('button', { name: 'Delete variant…' }).className).toContain(
        'border-tf-danger-bd',
      );

      const previewBtn = within(dialog).getByRole('button', { name: 'Preview alice.happy' });
      expect(previewBtn.className).toContain('h-[120px]');
      expect(previewBtn.className).toContain('w-[104px]');

      fireEvent.click(previewBtn);
      const lightbox = screen.getByTestId('modal-edit-preview-lightbox');
      expect(lightbox).toBeInTheDocument();
      expect(within(lightbox).getByText('alice.happy')).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('modal-edit-preview-lightbox')).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

// ==========================================================================
// TC-04 (TASK-asset-edit-inline-workflows, Pha 1): Inline rename trong EditCharacterModal (AC-03)
// ==========================================================================

interface InlineEditCharacterModalProps extends Omit<
  EditCharacterModalProps,
  'onRequestRenameSprite' | 'onRequestRenameVariant' | 'onRequestAddVariants'
> {
  onRequestRenameSprite?: (sprite: string, selectedVariantId: string) => void;
  onRequestRenameVariant?: (id: string) => void;
  onRequestAddVariants?: (sprite: string) => void;
  assetUsageStale?: boolean;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onAddVariants?: (items: ReadonlyArray<{ asset: AssetRef; file: File }>) => void;
}

function makeSpriteUsage(spriteName = 'alice'): AssetUsageIndex {
  const refSprite: AssetReference = {
    assetId: `${spriteName}.happy`,
    kind: 'sprite',
    loc: { fileId: 'f1', line: 2, col: 1 },
  };
  return {
    exactById: new Map([[`${spriteName}.happy`, [refSprite]]]),
    resolvedById: new Map([[`${spriteName}.happy`, [refSprite]]]),
    bySprite: new Map([[spriteName, [refSprite]]]),
    unused: new Set(),
  };
}

function findCharacterInlineCancelButton(dialog: HTMLElement): HTMLElement {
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

function renderInlineCharacterModal(
  options: {
    assets?: AssetRef[];
    sprite?: string;
    initialVariantId?: string;
    assetUsage?: AssetUsageIndex | null;
    assetUsageStale?: boolean;
    onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
    onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
    onAddVariants?: (items: ReadonlyArray<{ asset: AssetRef; file: File }>) => void;
  } = {},
) {
  const handlers = makeHandlers();
  const initialSprite = options.sprite ?? 'alice';
  const initialAssets = options.assets ?? plainAssets;

  const onRenameAsset =
    options.onRenameAsset ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
  const onRenameSprite =
    options.onRenameSprite ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
  const onAddVariants =
    options.onAddVariants ??
    vi.fn<(items: ReadonlyArray<{ asset: AssetRef; file: File }>) => void>();

  const buildProps = (
    override: Partial<InlineEditCharacterModalProps> = {},
  ): InlineEditCharacterModalProps => {
    const spriteName = override.sprite ?? initialSprite;
    const project = override.project ?? makeProject(initialAssets);
    return {
      sprite: spriteName,
      initialVariantId: options.initialVariantId,
      project,
      assetUsage:
        'assetUsage' in override
          ? (override.assetUsage ?? null)
          : 'assetUsage' in options
            ? (options.assetUsage ?? null)
            : makeSpriteUsage(spriteName),
      assetUsageStale: override.assetUsageStale ?? options.assetUsageStale ?? false,
      onRenameAsset,
      onRenameSprite,
      onAddVariants,
      ...handlers,
      ...override,
    };
  };

  const utils = render(<EditCharacterModal {...(buildProps() as EditCharacterModalProps)} />);
  const getDialog = (spriteName = initialSprite) =>
    screen.getByRole('dialog', { name: `Edit Sprite · ${spriteName}` });
  const rerenderProps = (override: Partial<InlineEditCharacterModalProps>) =>
    utils.rerender(<EditCharacterModal {...(buildProps(override) as EditCharacterModalProps)} />);

  return {
    ...utils,
    ...handlers,
    onRenameAsset,
    onRenameSprite,
    onAddVariants,
    getDialog,
    rerenderProps,
  };
}

describe('TC-04: EditCharacterModal inline rename (AC-03)', () => {
  it('TC-04: Rename sprite via Enter preserves Category/Change File and selected variant, keeps modal open, and Save Changes uses new keys', async () => {
    let currentAssets = [...plainAssets];
    let rerenderFn: (nextSprite: string, nextAssets: AssetRef[]) => void = () => {};

    const onRenameSprite = vi.fn(
      async (oldName: string, newName: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => {
          if (a.category !== 'sprite') return a;
          const parsed = parseAssetId(a.id);
          if (parsed.sprite !== oldName) return a;
          return {
            ...a,
            id: parsed.variant !== undefined ? `${newName}.${parsed.variant}` : newName,
          };
        });
        rerenderFn(newName, currentAssets);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave, onClose, onRequestRenameSprite } =
      renderInlineCharacterModal({
        assets: currentAssets,
        onRenameSprite,
      });

    rerenderFn = (nextSprite: string, nextAssets: AssetRef[]) => {
      rerenderProps({
        sprite: nextSprite,
        project: makeProject(nextAssets),
        assetUsage: makeSpriteUsage(nextSprite),
      });
    };

    const dialog = getDialog('alice');
    // Unsaved Change File on bare alice ('default') and UI Category on 'happy' (valid only temporarily? No: changing bare alice File, changing happy File)
    const defaultFile = makeFile('default_new.webp', 2500, 'image/webp');
    changeFile(dialog, defaultFile);
    expect(dialog).toHaveTextContent('WEBP · 2 KB');

    // Switch to 'happy' and Change File
    selectVariant(dialog, 'happy');
    const happyFile = makeFile('happy_new.webp', 3000, 'image/webp');
    changeFile(dialog, happyFile);
    expect(dialog).toHaveTextContent('WEBP · 3 KB');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    expect(screen.queryByTestId('modal-asset-rename')).not.toBeInTheDocument();
    expect(onRequestRenameSprite).not.toHaveBeenCalled();

    const textbox = within(dialog).getByRole('textbox');
    expect(textbox).toHaveValue('alice');

    fireEvent.change(textbox, { target: { value: 'alicia' } });
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => expect(onRenameSprite).toHaveBeenCalledWith('alice', 'alicia'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const updatedDialog = getDialog('alicia');
    expect(within(updatedDialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(variantButton(updatedDialog, 'happy')).toHaveAttribute('aria-pressed', 'true');
    expect(updatedDialog).toHaveTextContent('alicia.happy');
    expect(updatedDialog).toHaveTextContent('WEBP · 3 KB');

    selectVariant(updatedDialog, 'default');
    expect(updatedDialog).toHaveTextContent('WEBP · 2 KB');

    fireEvent.click(saveButton(updatedDialog));
    const changes = savedChanges(onSave);
    expect(changes).toHaveLength(2);
    const byId = new Map(changes.map(c => [c.asset.id, c]));
    expect(byId.get('alicia')?.file).toBe(defaultFile);
    expect(byId.get('alicia')?.asset.ext).toBe('webp');
    expect(byId.get('alicia.happy')?.file).toBe(happyFile);
    expect(byId.get('alicia.happy')?.asset.ext).toBe('webp');
    expect(byId.get('alicia.happy')?.asset.version).toBe(3);
  });

  it('TC-04: Rename single-variant sprite preserves unsaved Category change and Save Changes uses new key', async () => {
    let currentAssets = [asset('solo', 'sprite', 1_000)];
    let rerenderFn: (nextSprite: string, nextAssets: AssetRef[]) => void = () => {};

    const onRenameSprite = vi.fn(
      async (oldName: string, newName: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => (a.id === oldName ? { ...a, id: newName } : a));
        rerenderFn(newName, currentAssets);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave } = renderInlineCharacterModal({
      sprite: 'solo',
      assets: currentAssets,
      onRenameSprite,
    });

    rerenderFn = (nextSprite: string, nextAssets: AssetRef[]) => {
      rerenderProps({
        sprite: nextSprite,
        project: makeProject(nextAssets),
        assetUsage: makeSpriteUsage(nextSprite),
      });
    };

    const dialog = getDialog('solo');
    chooseCategory(dialog, 'Background');
    expect(selectedCategoryLabel(dialog)).toBe('Background');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    const textbox = within(dialog).getByRole('textbox');
    fireEvent.change(textbox, { target: { value: 'bg_solo' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await waitFor(() => expect(onRenameSprite).toHaveBeenCalledWith('solo', 'bg_solo'));

    const updatedDialog = getDialog('bg_solo');
    expect(selectedCategoryLabel(updatedDialog)).toBe('Background');

    fireEvent.click(saveButton(updatedDialog));
    const changes = savedChanges(onSave);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.asset.id).toBe('bg_solo');
    expect(changes[0]?.asset.category).toBe('background');
  });

  it('TC-04: Rename variant via Enter preserves Change File and selection, keeps modal open, and Save Changes submits new key', async () => {
    let currentAssets = [...plainAssets];
    let rerenderFn: (nextAssets: AssetRef[]) => void = () => {};

    const onRenameAsset = vi.fn(
      async (oldId: string, newId: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => (a.id === oldId ? { ...a, id: newId } : a));
        rerenderFn(currentAssets);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave, onClose, onRequestRenameVariant } =
      renderInlineCharacterModal({
        assets: currentAssets,
        onRenameAsset,
      });

    rerenderFn = (nextAssets: AssetRef[]) => {
      rerenderProps({
        project: makeProject(nextAssets),
      });
    };

    const dialog = getDialog('alice');
    selectVariant(dialog, 'happy');
    const happyFile = makeFile('joyful.webp', 4000, 'image/webp');
    changeFile(dialog, happyFile);
    expect(dialog).toHaveTextContent('WEBP · 4 KB');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));
    expect(screen.queryByTestId('modal-asset-rename')).not.toBeInTheDocument();
    expect(onRequestRenameVariant).not.toHaveBeenCalled();

    const textbox = within(dialog).getByRole('textbox');
    expect(textbox).toHaveValue('happy');

    fireEvent.change(textbox, { target: { value: 'joyful' } });
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => expect(onRenameAsset).toHaveBeenCalledWith('alice.happy', 'alice.joyful'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const updatedDialog = getDialog('alice');
    expect(within(updatedDialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(variantButton(updatedDialog, 'joyful')).toHaveAttribute('aria-pressed', 'true');
    expect(updatedDialog).toHaveTextContent('alice.joyful');
    expect(updatedDialog).toHaveTextContent('WEBP · 4 KB');

    fireEvent.click(saveButton(updatedDialog));
    const changes = savedChanges(onSave);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.asset.id).toBe('alice.joyful');
    expect(changes[0]?.asset.ext).toBe('webp');
    expect(changes[0]?.asset.version).toBe(3);
    expect(changes[0]?.file).toBe(happyFile);
  });

  it('TC-04: clicking another variant pill (sad) cancels active variant inline rename', () => {
    const { getDialog, onRenameAsset, onClose } = renderInlineCharacterModal();
    const dialog = getDialog('alice');

    selectVariant(dialog, 'happy');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));
    expect(within(dialog).getByRole('textbox')).toHaveValue('happy');

    selectVariant(dialog, 'sad');

    expect(variantButton(dialog, 'sad')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(onRenameAsset).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-04: validates sprite dot error, duplicate ID, stale/null index, AC-33 warning, failed rename, and Escape priority', async () => {
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({
      ok: false,
      reason: 'storage_error',
    }));
    const onRenameSprite = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));

    const { getDialog, rerenderProps, onClose } = renderInlineCharacterModal({
      onRenameAsset,
      onRenameSprite,
    });
    const dialog = getDialog('alice');

    // 1. Dot in Rename sprite…
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    const spriteInput = within(dialog).getByRole('textbox');
    fireEvent.change(spriteInput, { target: { value: 'alice.bob' } });
    expect(within(dialog).getByText('Sprite names cannot contain a dot.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();
    fireEvent.keyDown(spriteInput, { key: 'Enter' });
    expect(onRenameSprite).not.toHaveBeenCalled();

    // 2. Duplicate ID in Rename sprite… (bob.happy already exists)
    fireEvent.change(spriteInput, { target: { value: 'bob' } });
    expect(within(dialog).getByText("'bob.happy' already exists.")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    // 3. Cancel inline sprite rename via inline Cancel button
    fireEvent.click(findCharacterInlineCancelButton(dialog));
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // 4. Duplicate ID in Rename variant…
    selectVariant(dialog, 'happy');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));
    const variantInput = within(dialog).getByRole('textbox');
    fireEvent.change(variantInput, { target: { value: 'sad' } });
    expect(within(dialog).getByText("'alice.sad' already exists.")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    // 5. AC-33 warning when renaming variant to default while bare alice exists (Apply stays enabled)
    fireEvent.change(variantInput, { target: { value: 'default' } });
    expect(within(dialog).getByText(SHADOW_WARNING)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).not.toBeDisabled();

    // 6. Failed rename { ok: false, reason: 'storage_error' } keeps inline rename open & shows alert
    fireEvent.change(variantInput, { target: { value: 'joyful' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(
      await within(dialog).findByText('Could not save the rename. Try again.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // 7. assetUsageStale={true} and assetUsage={null} disable Apply
    rerenderProps({ assetUsageStale: true });
    expect(within(dialog).getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    rerenderProps({ assetUsageStale: false, assetUsage: null });
    expect(within(dialog).getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();

    // 8. Escape cancels inline rename first, second Escape closes modal
    fireEvent.keyDown(within(dialog).getByRole('textbox'), { key: 'Escape' });
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-04 regression (F1): keeps renamed variant selected and preserves pending edits when initialVariantId prop stays unupdated across later variants updates', async () => {
    let currentAssets = [...plainAssets];
    let rerenderWithAssetsFn: (nextAssets: AssetRef[]) => void = () => {};

    const onRenameAsset = vi.fn(
      async (oldId: string, newId: string): Promise<RenameAssetResult> => {
        currentAssets = currentAssets.map(a => (a.id === oldId ? { ...a, id: newId } : a));
        rerenderWithAssetsFn(currentAssets);
        return { ok: true };
      },
    );

    const { getDialog, rerenderProps, onSave } = renderInlineCharacterModal({
      sprite: 'alice',
      initialVariantId: 'alice.happy',
      assets: currentAssets,
      onRenameAsset,
    });

    rerenderWithAssetsFn = (nextAssets: AssetRef[]) => {
      rerenderProps({
        sprite: 'alice',
        initialVariantId: 'alice.happy',
        project: makeProject(nextAssets),
      });
    };

    const dialog = getDialog('alice');
    const happyFile = makeFile('joyful.png', 2048, 'image/png');
    changeFile(dialog, happyFile);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'joyful' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    await waitFor(() =>
      expect(variantButton(getDialog('alice'), 'joyful')).toHaveAttribute('aria-pressed', 'true'),
    );

    // Later unrelated variants update while parent still passes initialVariantId='alice.happy'
    rerenderWithAssetsFn([...currentAssets, asset('alice.surprised', 'sprite', 30_000)]);

    const afterDialog = getDialog('alice');
    expect(variantButton(afterDialog, 'joyful')).toHaveAttribute('aria-pressed', 'true');
    expect(afterDialog).toHaveTextContent('PNG · 2 KB');

    fireEvent.click(saveButton(afterDialog));
    const changes = savedChanges(onSave);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.asset.id).toBe('alice.joyful');
    expect(changes[0]?.file).toBe(happyFile);
  });

  it('TC-04 regression (F2): preserves pending edits when sprite rename updates project.assets one render tick before sprite prop changes', async () => {
    const renamedAssets = plainAssets.map(a => {
      if (a.category !== 'sprite') return a;
      const parsed = parseAssetId(a.id);
      if (parsed.sprite !== 'alice') return a;
      return {
        ...a,
        id: parsed.variant !== undefined ? `alicia.${parsed.variant}` : 'alicia',
      };
    });

    let rerenderPropsFn: (override: Partial<InlineEditCharacterModalProps>) => void = () => {};
    let resolveRename!: (result: RenameAssetResult) => void;
    const onRenameSprite = vi.fn(
      () =>
        new Promise<RenameAssetResult>(resolve => {
          resolveRename = resolve;
        }),
    );

    const { getDialog, rerenderProps, onSave } = renderInlineCharacterModal({
      sprite: 'alice',
      initialVariantId: 'alice.happy',
      assets: plainAssets,
      onRenameSprite,
    });
    rerenderPropsFn = rerenderProps;

    const dialog = getDialog('alice');
    const happyFile = makeFile('alicia_happy.png', 4096, 'image/png');
    changeFile(dialog, happyFile);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'alicia' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    // Parent updates project.assets first while sprite prop is still 'alice' for one tick
    rerenderPropsFn({ sprite: 'alice', project: makeProject(renamedAssets) });
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      resolveRename({ ok: true });
      await Promise.resolve();
    });
    rerenderPropsFn({ sprite: 'alicia', project: makeProject(renamedAssets) });

    await waitFor(() =>
      expect(variantButton(getDialog('alicia'), 'happy')).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(getDialog('alicia')).toHaveTextContent('PNG · 4 KB');

    fireEvent.click(saveButton(getDialog('alicia')));
    const changes = savedChanges(onSave);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.asset.id).toBe('alicia.happy');
    expect(changes[0]?.file).toBe(happyFile);
  });

  it('TC-04 regression (F3): drops pending edits and revokes blob URL when an untouched renamed variant is later edited then removed externally', async () => {
    const origCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const origRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const createMock = vi.fn(() => 'blob:sad-replacement');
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

    try {
      const renamedAssets = plainAssets.map(a => {
        if (a.category !== 'sprite') return a;
        const parsed = parseAssetId(a.id);
        if (parsed.sprite !== 'alice') return a;
        return {
          ...a,
          id: parsed.variant !== undefined ? `alicia.${parsed.variant}` : 'alicia',
        };
      });

      const onRenameSprite = vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
      const { getDialog, rerenderProps } = renderInlineCharacterModal({
        sprite: 'alice',
        assets: plainAssets,
        onRenameSprite,
      });

      const dialog = getDialog('alice');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
      fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'alicia' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

      await waitFor(() => expect(onRenameSprite).toHaveBeenCalledWith('alice', 'alicia'));
      rerenderProps({ sprite: 'alicia', project: makeProject(renamedAssets) });

      const renamedDialog = getDialog('alicia');
      selectVariant(renamedDialog, 'sad');
      changeFile(renamedDialog, makeFile('sad_new.png', 1024, 'image/png'));
      expect(createMock).toHaveBeenCalledTimes(1);

      // Remove alicia.sad externally
      const withoutSad = renamedAssets.filter(a => a.id !== 'alicia.sad');
      rerenderProps({ sprite: 'alicia', project: makeProject(withoutSad) });
      expect(revokeMock).toHaveBeenCalledWith('blob:sad-replacement');

      // Re-adding alicia.sad later must not resurrect the stale pending edit
      rerenderProps({ sprite: 'alicia', project: makeProject(renamedAssets) });
      expect(saveButton(getDialog('alicia'))).toBeDisabled();
    } finally {
      if (origCreate) {
        Object.defineProperty(URL, 'createObjectURL', origCreate);
      } else {
        delete (URL as unknown as Record<string, unknown>).createObjectURL;
      }
      if (origRevoke) {
        Object.defineProperty(URL, 'revokeObjectURL', origRevoke);
      } else {
        delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
      }
    }
  });

  it('TC-04 regression (F4): stale pending rename settling after Cancel and reopen does not close or inject error into reopened inline rename', async () => {
    let resolveFirst!: (result: RenameAssetResult) => void;
    let resolveSecond!: (result: RenameAssetResult) => void;
    const onRenameSprite = vi
      .fn<(oldName: string, newName: string) => Promise<RenameAssetResult>>()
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

    const { getDialog } = renderInlineCharacterModal({
      onRenameSprite,
    });
    const dialog = getDialog('alice');

    // Stale error must not overwrite reopened inline rename
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'alicia' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    fireEvent.click(findCharacterInlineCancelButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename variant…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'ecstatic' } });

    await act(async () => {
      resolveFirst({ ok: false, reason: 'storage_error' });
      await Promise.resolve();
    });

    expect(within(dialog).getByRole('textbox')).toHaveValue('ecstatic');
    expect(
      within(dialog).queryByText('Could not save the rename. Try again.'),
    ).not.toBeInTheDocument();

    // Stale { ok: true } must not close reopened inline rename
    fireEvent.click(findCharacterInlineCancelButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'aria' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

    fireEvent.click(findCharacterInlineCancelButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename sprite…' }));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'amara' } });

    await act(async () => {
      resolveSecond({ ok: true });
      await Promise.resolve();
    });

    expect(within(dialog).getByRole('textbox')).toHaveValue('amara');
  });
});

// ==========================================================================
// TC-06 (TASK-asset-edit-inline-workflows, Pha 2): Inline add variants trong EditCharacterModal (AC-04)
// ==========================================================================

function findAddVariantsFileInput(dialog: HTMLElement): HTMLInputElement {
  const input = dialog.querySelector('input[type="file"][multiple]') as HTMLInputElement | null;
  expect(input).not.toBeNull();
  return input!;
}

function findAddVariantRow(dialog: HTMLElement, fileName: string): HTMLElement {
  const label = within(dialog).getByText(fileName);
  let cur: HTMLElement | null = label.parentElement;
  while (cur && cur !== dialog) {
    const removeBtns = within(cur).queryAllByRole('button', { name: /remove/i });
    if (removeBtns.length === 1) {
      return cur;
    }
    cur = cur.parentElement;
  }
  throw new Error(`Add-variants row for "${fileName}" with a Remove button not found`);
}

describe('TC-06: EditCharacterModal inline add variants (AC-04)', () => {
  it('TC-06: empty file selection (files: []) does not open inline add-variants panel', () => {
    const { getDialog, onAddVariants, onRequestAddVariants } = renderInlineCharacterModal();
    const dialog = getDialog('alice');

    fireEvent.click(within(dialog).getByRole('button', { name: /^\+?\s*Add variants…$/ }));

    const input = findAddVariantsFileInput(dialog);
    expect(input.accept).toBe(IMAGE_ACCEPT);
    expect(input.multiple).toBe(true);

    fireEvent.change(input, { target: { files: [] } });

    expect(within(dialog).queryByRole('button', { name: /^Add\b/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Import Assets' })).not.toBeInTheDocument();
    expect(onAddVariants).not.toHaveBeenCalled();
    expect(onRequestAddVariants).not.toHaveBeenCalled();
  });

  it('TC-06: validates multiple files (alice.png -> default with AC-33 warning, .mp3 rejected, dot/empty/duplicate disables Add, Enter does not Save Changes, Add submits and closes panel)', () => {
    let currentAssets = [...plainAssets];
    let rerenderWithAssetsFn: (nextAssets: AssetRef[]) => void = () => {};

    const onAddVariants = vi.fn((items: ReadonlyArray<{ asset: AssetRef; file: File }>) => {
      currentAssets = [...currentAssets, ...items.map(item => item.asset)];
      rerenderWithAssetsFn(currentAssets);
    });

    const { getDialog, rerenderProps, onRequestAddVariants, onSave, onClose } =
      renderInlineCharacterModal({
        assets: currentAssets,
        onAddVariants,
      });

    rerenderWithAssetsFn = (nextAssets: AssetRef[]) => {
      rerenderProps({ project: makeProject(nextAssets) });
    };

    const dialog = getDialog('alice');
    fireEvent.click(within(dialog).getByRole('button', { name: /^\+?\s*Add variants…$/ }));

    const input = findAddVariantsFileInput(dialog);
    const aliceFile = makeFile('alice.png', 1200, 'image/png');
    const joyFile = makeFile('joy.png', 1500, 'image/png');
    const mp3File = makeFile('track.mp3', 2000, 'audio/mpeg');
    fireEvent.change(input, { target: { files: [aliceFile, joyFile, mp3File] } });

    expect(screen.queryByRole('dialog', { name: 'Import Assets' })).not.toBeInTheDocument();
    expect(onRequestAddVariants).not.toHaveBeenCalled();

    const mp3Row = findAddVariantRow(dialog, 'track.mp3');
    expect(mp3Row).toHaveTextContent(/image|unsupported/i);
    expect(within(dialog).getByRole('button', { name: /^Add\b/i })).toBeDisabled();

    fireEvent.click(within(mp3Row).getByRole('button', { name: /remove/i }));
    expect(within(dialog).queryByText('track.mp3')).not.toBeInTheDocument();

    const aliceRow = findAddVariantRow(dialog, 'alice.png');
    const aliceInput = within(aliceRow).getByRole('textbox');
    expect(aliceInput).toHaveValue('default');

    const joyRow = findAddVariantRow(dialog, 'joy.png');
    const joyInput = within(joyRow).getByRole('textbox');
    expect(joyInput).toHaveValue('joy');

    expect(within(dialog).getByText(SHADOW_WARNING)).toBeInTheDocument();

    // Empty variant name disables Add
    fireEvent.change(joyInput, { target: { value: '' } });
    expect(within(dialog).getByRole('button', { name: /^Add\b/i })).toBeDisabled();

    // Dot in variant name disables Add
    fireEvent.change(joyInput, { target: { value: 'bad.name' } });
    expect(within(dialog).getByRole('button', { name: /^Add\b/i })).toBeDisabled();

    // Duplicate of existing alice.happy disables Add
    fireEvent.change(joyInput, { target: { value: 'happy' } });
    expect(within(dialog).getByRole('button', { name: /^Add\b/i })).toBeDisabled();

    // Duplicate within the same batch ('default') disables Add
    fireEvent.change(joyInput, { target: { value: 'default' } });
    expect(within(dialog).getByRole('button', { name: /^Add\b/i })).toBeDisabled();

    // Valid name re-enables Add 2 variants
    fireEvent.change(joyInput, { target: { value: 'joy' } });
    const addBtn = within(dialog).getByRole('button', { name: 'Add 2 variants' });
    expect(addBtn).not.toBeDisabled();

    // Enter inside variant input does not submit Save Changes and keeps panel open
    fireEvent.keyDown(joyInput, { key: 'Enter' });
    expect(onSave).not.toHaveBeenCalled();
    expect(onAddVariants).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: 'Add 2 variants' })).toBeInTheDocument();

    // Submit Add 2 variants
    fireEvent.click(addBtn);

    expect(onAddVariants).toHaveBeenCalledTimes(1);
    const submitted = onAddVariants.mock.calls[0]?.[0];
    expect(submitted).toBeDefined();
    expect(submitted).toHaveLength(2);
    expect(submitted?.[0]?.asset).toMatchObject({
      id: 'alice.default',
      category: 'sprite',
      ext: 'png',
      sizeBytes: aliceFile.size,
    });
    expect(submitted?.[0]?.file).toBe(aliceFile);
    expect(submitted?.[1]?.asset).toMatchObject({
      id: 'alice.joy',
      category: 'sprite',
      ext: 'png',
      sizeBytes: joyFile.size,
    });
    expect(submitted?.[1]?.file).toBe(joyFile);

    expect(within(dialog).queryByRole('button', { name: /^Add\b/i })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    // First added variant (alice.default -> label 'default') is selected when project.assets updates
    const updatedDialog = getDialog('alice');
    expect(variantButton(updatedDialog, 'default')).toHaveAttribute('aria-pressed', 'true');
    expect(updatedDialog).toHaveTextContent('show alice.default');
    expect(within(updatedDialog).getByRole('img', { name: 'alice.default' })).toBeInTheDocument();
  });

  it('TC-06: removing rows down to the last row auto-closes the panel; Escape closes add-variants panel before closing modal', () => {
    const { getDialog, onAddVariants, onClose } = renderInlineCharacterModal();
    const dialog = getDialog('alice');

    fireEvent.click(within(dialog).getByRole('button', { name: /^\+?\s*Add variants…$/ }));
    const input = findAddVariantsFileInput(dialog);
    fireEvent.change(input, {
      target: {
        files: [makeFile('joy.png', 1000, 'image/png'), makeFile('calm.png', 1000, 'image/png')],
      },
    });

    const joyRow = findAddVariantRow(dialog, 'joy.png');
    fireEvent.click(within(joyRow).getByRole('button', { name: /remove/i }));
    expect(within(dialog).getByRole('button', { name: 'Add 1 variant' })).toBeInTheDocument();

    const calmRow = findAddVariantRow(dialog, 'calm.png');
    fireEvent.click(within(calmRow).getByRole('button', { name: /remove/i }));

    expect(within(dialog).queryByRole('button', { name: /^Add\b/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(onAddVariants).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Reopen panel with 1 image file, then verify Escape priority
    fireEvent.click(within(dialog).getByRole('button', { name: /^\+?\s*Add variants…$/ }));
    const input2 = findAddVariantsFileInput(dialog);
    fireEvent.change(input2, {
      target: { files: [makeFile('joy.png', 1000, 'image/png')] },
    });
    expect(within(dialog).getByRole('button', { name: 'Add 1 variant' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(dialog).queryByRole('button', { name: /^Add\b/i })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
