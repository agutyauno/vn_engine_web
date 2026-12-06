// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { AssetRef, Project, ProjectTitleSettings } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import { SafeDeleteModal, type DeleteTarget } from '../src/components/studio/SafeDeleteModal';

// ==========================================================================
// TC-29 (TASK-asset-identity, Pha C3a): dialog Delete (AC-17, AC-25).
// Contract ở mục "Pha C3a › Làm rõ khi vào pha (2026-12-07)".
// Gồm cả các test chuyển từ asset_library.test.tsx (UT-EDT-05, phần SafeDeleteModal),
// components/safe_delete_title_refs.test.tsx (Part B) và
// components/safe_delete_unblock.test.tsx (TC-DEL-01, TC-DEL-02) sang props mới.
// ==========================================================================

function asset(id: string, category: AssetRef['category'], ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 1000 };
}

const baseAssets: AssetRef[] = [
  asset('bg_school', 'background'),
  asset('bg_unused', 'background'),
  asset('logo_main', 'ui'),
  asset('theme', 'bgm', 'mp3'),
  asset('alice', 'sprite'),
  asset('alice.happy', 'sprite'),
  asset('alice.sad', 'sprite'),
  asset('bob.default', 'sprite'),
];

function makeProject(
  options: { assets?: AssetRef[]; titleSettings?: ProjectTitleSettings } = {},
): Project {
  return {
    id: 'proj-delete',
    title: 'Delete Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [
      { id: 'f1', name: 'chapter1.vns', order: 0, version: 1, content: '' },
      { id: 'f2', name: 'chapter2.vns', order: 1, version: 1, content: '' },
    ],
    variables: [],
    assets: options.assets ?? baseAssets,
    uiScreens: [],
    customScripts: [],
    ...(options.titleSettings ? { titleSettings: options.titleSettings } : {}),
  };
}

function ref(
  assetId: string,
  kind: AssetReference['kind'],
  fileId: string,
  line: number,
  col: number,
): AssetReference {
  return { assetId, kind, loc: { fileId, line, col } };
}

function usage(resolved: Record<string, AssetReference[]> = {}): AssetUsageIndex {
  const resolvedById = new Map(Object.entries(resolved));
  return {
    exactById: new Map(Object.entries(resolved)),
    resolvedById,
    bySprite: new Map(),
    unused: new Set(baseAssets.map(a => a.id).filter(id => !resolvedById.has(id))),
  };
}

const defaultUsage = usage({
  bg_school: [
    ref('bg_school', 'background', 'f1', 2, 12),
    ref('bg_school', 'background', 'f2', 5, 12),
  ],
  alice: [ref('alice', 'sprite', 'f1', 3, 6)],
  'alice.happy': [
    ref('alice.happy', 'sprite', 'f1', 7, 6),
    ref('alice.happy', 'sprite', 'f2', 8, 6),
  ],
});

interface RenderOptions {
  target: DeleteTarget | null;
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
}

function renderModal(options: RenderOptions) {
  const onConfirmDelete = vi.fn();
  const onJumpToReference = vi.fn();
  const onClose = vi.fn();
  const assetUsage = 'assetUsage' in options ? (options.assetUsage ?? null) : defaultUsage;
  const utils = render(
    <SafeDeleteModal
      target={options.target}
      project={options.project ?? makeProject()}
      assetUsage={assetUsage}
      onConfirmDelete={onConfirmDelete}
      onJumpToReference={onJumpToReference}
      onClose={onClose}
    />,
  );
  return { ...utils, onConfirmDelete, onJumpToReference, onClose };
}

function confirmButton(): HTMLElement {
  return screen.getByTestId('btn-confirm-delete-asset');
}

/** Dòng của một biểu cảm trong "Variants to delete": phần tử tổ tiên gần nhất chứa cả id và số tham chiếu. */
function variantRow(id: string): HTMLElement {
  const candidates = screen.getAllByText(id, { exact: true });
  for (const el of candidates) {
    let node: HTMLElement | null = el;
    while (node && node !== document.body) {
      if (/\breferences?\b/.test(node.textContent ?? '')) return node;
      node = node.parentElement;
    }
  }
  throw new Error(`Variant row for "${id}" not found`);
}

describe('TC-29: SafeDeleteModal (AC-25)', () => {
  // ------------------------------------------------------------------------
  // Asset đang dùng trong script
  // ------------------------------------------------------------------------
  it('TC-29: asset in use shows "Delete Asset", the remove line and "Script references (N)"', () => {
    renderModal({ target: { mode: 'asset', id: 'bg_school' } });

    const dialog = screen.getByTestId('safe-delete-modal');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(screen.getByRole('dialog', { name: 'Delete Asset' })).toBe(dialog);
    expect(
      within(dialog).getByText('Remove bg_school (Background) from this project?'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Script references (2)')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'chapter1.vns · L2' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'chapter2.vns · L5' })).toBeInTheDocument();
  });

  it('TC-29: asset in use has a "Delete Anyway" confirm button that calls onConfirmDelete(target) (from UT-EDT-05, TC-DEL-01/02)', () => {
    const { onConfirmDelete } = renderModal({ target: { mode: 'asset', id: 'bg_school' } });

    const confirm = confirmButton();
    expect(confirm).toHaveTextContent('Delete Anyway');
    expect(confirm).not.toBeDisabled();

    fireEvent.click(confirm);
    expect(onConfirmDelete).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).toHaveBeenCalledWith({ mode: 'asset', id: 'bg_school' });
  });

  it('TC-29: clicking a reference line calls onJumpToReference({ fileId, line, column }) and closes', () => {
    const { onJumpToReference, onClose, onConfirmDelete } = renderModal({
      target: { mode: 'asset', id: 'bg_school' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'chapter2.vns · L5' }));

    expect(onJumpToReference).toHaveBeenCalledTimes(1);
    expect(onJumpToReference).toHaveBeenCalledWith({ fileId: 'f2', line: 5, column: 12 });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });

  it('TC-29: references come from resolvedById (an id with only exact references is not listed)', () => {
    const exactOnly: AssetUsageIndex = {
      exactById: new Map([['bg_unused', [ref('bg_unused', 'background', 'f1', 9, 12)]]]),
      resolvedById: new Map(),
      bySprite: new Map(),
      unused: new Set(['bg_unused']),
    };
    renderModal({ target: { mode: 'asset', id: 'bg_unused' }, assetUsage: exactOnly });

    expect(screen.queryByText(/^Script references/)).not.toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Asset');
  });

  // ------------------------------------------------------------------------
  // Màn tiêu đề (chuyển từ safe_delete_title_refs.test.tsx Part B)
  // ------------------------------------------------------------------------
  it('TC-29: asset used only on the title screen warns with its role and offers "Delete Anyway"', () => {
    const { onConfirmDelete } = renderModal({
      target: { mode: 'asset', id: 'logo_main' },
      project: makeProject({ titleSettings: { logoAssetId: 'logo_main' } }),
    });

    expect(
      screen.getByText(
        'Used on the title screen as: Logo. Deleting it removes it from the title screen.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Script references/)).not.toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Anyway');

    fireEvent.click(confirmButton());
    expect(onConfirmDelete).toHaveBeenCalledWith({ mode: 'asset', id: 'logo_main' });
  });

  it('TC-29: title screen warning names the "Title Music" role for a bgm asset', () => {
    renderModal({
      target: { mode: 'asset', id: 'theme' },
      project: makeProject({ titleSettings: { bgmAssetId: 'theme' } }),
    });

    expect(
      screen.getByText(
        'Used on the title screen as: Title Music. Deleting it removes it from the title screen.',
      ),
    ).toBeInTheDocument();
  });

  it('TC-29: title screen warning lists every role the asset holds, in order', () => {
    renderModal({
      target: { mode: 'asset', id: 'logo_main' },
      project: makeProject({
        titleSettings: {
          logoAssetId: 'logo_main',
          backgroundAssetId: 'logo_main',
          bgmAssetId: 'logo_main',
        },
      }),
    });

    expect(
      screen.getByText(
        'Used on the title screen as: Logo, Background, Title Music. Deleting it removes it from the title screen.',
      ),
    ).toBeInTheDocument();
  });

  it('TC-29: no title screen warning when titleSettings points at other assets', () => {
    renderModal({
      target: { mode: 'asset', id: 'bg_unused' },
      project: makeProject({ titleSettings: { logoAssetId: 'logo_main' } }),
    });

    expect(screen.getByRole('dialog', { name: 'Delete Asset' })).toBeInTheDocument();
    expect(screen.queryByText(/^Used on the title screen as:/)).not.toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Asset');
  });

  it('TC-29: asset used in scripts and on the title screen shows both and "Delete Anyway"', () => {
    renderModal({
      target: { mode: 'asset', id: 'bg_school' },
      project: makeProject({ titleSettings: { backgroundAssetId: 'bg_school' } }),
    });

    expect(screen.getByText('Script references (2)')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Used on the title screen as: Background. Deleting it removes it from the title screen.',
      ),
    ).toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Anyway');
  });

  // ------------------------------------------------------------------------
  // Asset chưa dùng, chỉ mục chưa có
  // ------------------------------------------------------------------------
  it('TC-29: unused asset says it is not referenced and offers "Delete Asset"', () => {
    const { onConfirmDelete } = renderModal({ target: { mode: 'asset', id: 'bg_unused' } });

    expect(
      screen.getByText('This asset is not referenced in any scripts and can be safely removed.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Script references/)).not.toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Asset');
    expect(confirmButton()).not.toHaveTextContent('Delete Anyway');

    fireEvent.click(confirmButton());
    expect(onConfirmDelete).toHaveBeenCalledWith({ mode: 'asset', id: 'bg_unused' });
  });

  it('TC-29: assetUsage null says "Waiting for the script check to finish." and offers "Delete Anyway"', () => {
    renderModal({ target: { mode: 'asset', id: 'bg_unused' }, assetUsage: null });

    expect(screen.getByText('Waiting for the script check to finish.')).toBeInTheDocument();
    expect(
      screen.queryByText('This asset is not referenced in any scripts and can be safely removed.'),
    ).not.toBeInTheDocument();
    expect(confirmButton()).toHaveTextContent('Delete Anyway');
  });

  // ------------------------------------------------------------------------
  // Sprite
  // ------------------------------------------------------------------------
  it('TC-29: sprite target lists every variant with its reference count and offers "Delete Sprite"', () => {
    renderModal({ target: { mode: 'sprite', sprite: 'alice' } });

    expect(screen.getByRole('dialog', { name: 'Delete sprite alice' })).toBeInTheDocument();
    expect(
      screen.getByText('Remove sprite alice and all variants (3) from this project?'),
    ).toBeInTheDocument();
    expect(screen.getByText('Variants to delete (3)')).toBeInTheDocument();

    expect(variantRow('alice')).toHaveTextContent('1 reference');
    expect(variantRow('alice')).not.toHaveTextContent('1 references');
    expect(variantRow('alice.happy')).toHaveTextContent('2 references');
    expect(variantRow('alice.sad')).toHaveTextContent('0 references');

    // Không liệt kê biểu cảm của sprite khác.
    expect(screen.queryByText('bob.default', { exact: true })).not.toBeInTheDocument();

    expect(confirmButton()).toHaveTextContent('Delete Sprite');
  });

  it('TC-29: confirming a sprite delete calls onConfirmDelete({ mode: "sprite", sprite })', () => {
    const { onConfirmDelete } = renderModal({ target: { mode: 'sprite', sprite: 'alice' } });

    fireEvent.click(confirmButton());

    expect(onConfirmDelete).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).toHaveBeenCalledWith({ mode: 'sprite', sprite: 'alice' });
  });

  // ------------------------------------------------------------------------
  // Mở, đóng, focus
  // ------------------------------------------------------------------------
  it('TC-29: renders nothing when target is null', () => {
    const { container } = renderModal({ target: null });

    expect(screen.queryByTestId('safe-delete-modal')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('TC-29: focuses Cancel (btn-cancel-delete-asset) when the dialog opens', () => {
    renderModal({ target: { mode: 'asset', id: 'bg_school' } });

    const cancel = screen.getByTestId('btn-cancel-delete-asset');
    expect(cancel).toHaveTextContent('Cancel');
    expect(cancel).toHaveFocus();
  });

  it('TC-29: Cancel closes without deleting', () => {
    const { onClose, onConfirmDelete } = renderModal({
      target: { mode: 'asset', id: 'bg_school' },
    });

    fireEvent.click(screen.getByTestId('btn-cancel-delete-asset'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });

  it('TC-29: the "Close delete confirmation" button closes without deleting', () => {
    const { onClose, onConfirmDelete } = renderModal({
      target: { mode: 'sprite', sprite: 'alice' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close delete confirmation' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });

  it('TC-29: Escape closes without deleting', () => {
    const { onClose, onConfirmDelete } = renderModal({
      target: { mode: 'asset', id: 'bg_school' },
    });

    fireEvent.keyDown(screen.getByTestId('btn-cancel-delete-asset'), { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirmDelete).not.toHaveBeenCalled();
  });
});
