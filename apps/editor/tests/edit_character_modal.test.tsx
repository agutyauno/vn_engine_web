// apps/editor/tests/edit_character_modal.test.tsx
// @vitest-environment jsdom
// TC-41 (TASK-asset-identity, Pha C3b): modal Edit Sprite.
// AC-22, AC-23, AC-33, AC-34; contract `EditCharacterModalProps` ở mục
// "Pha C3b › Làm rõ khi vào pha (2026-12-07)".
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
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
