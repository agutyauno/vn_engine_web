// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { AssetRef, Project, ProjectTitleSettings } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import type { RenameAssetResult } from '../src/core/stores/projectStore';
import { RenameAssetDialog, type RenameTarget } from '../src/components/studio/RenameAssetDialog';

// ==========================================================================
// TC-28 (TASK-asset-identity, Pha C3a): dialog Rename (AC-14, AC-15, AC-16, AC-24, AC-33).
// Contract ở mục "Pha C3a › Làm rõ khi vào pha (2026-12-07)".
// ==========================================================================

function asset(id: string, category: AssetRef['category'], ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 1000 };
}

const baseAssets: AssetRef[] = [
  asset('bg_school', 'background'),
  asset('bg_park', 'background'),
  asset('btn_start', 'ui'),
  asset('alice', 'sprite'),
  asset('alice.happy', 'sprite'),
  asset('alice.sad', 'sprite'),
  asset('theme', 'bgm', 'mp3'),
];

function makeProject(
  options: { assets?: AssetRef[]; titleSettings?: ProjectTitleSettings } = {},
): Project {
  return {
    id: 'proj-rename',
    title: 'Rename Project',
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
  col = 1,
): AssetReference {
  return { assetId, kind, loc: { fileId, line, col } };
}

function usage(
  parts: {
    exact?: Record<string, AssetReference[]>;
    resolved?: Record<string, AssetReference[]>;
    sprite?: Record<string, AssetReference[]>;
  } = {},
): AssetUsageIndex {
  return {
    exactById: new Map(Object.entries(parts.exact ?? {})),
    resolvedById: new Map(Object.entries(parts.resolved ?? {})),
    bySprite: new Map(Object.entries(parts.sprite ?? {})),
    unused: new Set(),
  };
}

const bgSchoolRefs = [
  ref('bg_school', 'background', 'f1', 2),
  ref('bg_school', 'background', 'f1', 5),
  ref('bg_school', 'background', 'f2', 3),
];

const defaultUsage = usage({
  exact: { bg_school: bgSchoolRefs, bg_park: [ref('bg_park', 'background', 'f2', 7)] },
  resolved: { bg_school: bgSchoolRefs, bg_park: [ref('bg_park', 'background', 'f2', 7)] },
});

interface RenderOptions {
  target: RenameTarget;
  project?: Project;
  assetUsage?: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onClose?: () => void;
}

function renderDialog(options: RenderOptions) {
  const onRenameAsset =
    options.onRenameAsset ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
  const onRenameSprite =
    options.onRenameSprite ?? vi.fn(async (): Promise<RenameAssetResult> => ({ ok: true }));
  const onClose = options.onClose ?? vi.fn();
  const assetUsage = 'assetUsage' in options ? (options.assetUsage ?? null) : defaultUsage;
  const utils = render(
    <RenameAssetDialog
      target={options.target}
      project={options.project ?? makeProject()}
      assetUsage={assetUsage}
      assetUsageStale={options.assetUsageStale ?? false}
      onRenameAsset={onRenameAsset}
      onRenameSprite={onRenameSprite}
      onClose={onClose}
    />,
  );
  return { ...utils, onRenameAsset, onRenameSprite, onClose };
}

function applyButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Apply' });
}

function typeInto(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('TC-28: RenameAssetDialog (AC-24)', () => {
  // ------------------------------------------------------------------------
  // Ba chế độ: tiêu đề, nhãn ô, giá trị điền sẵn
  // ------------------------------------------------------------------------
  it('TC-28: asset mode shows "Rename asset" with "New ID" prefilled with the current id', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    const dialog = screen.getByRole('dialog', { name: 'Rename asset' });
    expect(within(dialog).getByLabelText('New ID')).toHaveValue('bg_school');
  });

  it('TC-28: sprite mode shows "Rename sprite" with "New sprite name" prefilled with the sprite name', () => {
    renderDialog({ target: { mode: 'sprite', sprite: 'alice' } });

    const dialog = screen.getByRole('dialog', { name: 'Rename sprite' });
    expect(within(dialog).getByLabelText('New sprite name')).toHaveValue('alice');
  });

  it('TC-28: variant mode shows "Rename variant" with "New variant name" prefilled with the part after the dot', () => {
    renderDialog({ target: { mode: 'variant', id: 'alice.happy' } });

    const dialog = screen.getByRole('dialog', { name: 'Rename variant' });
    expect(within(dialog).getByLabelText('New variant name')).toHaveValue('happy');
  });

  it('TC-28: variant mode for a bare sprite id prefills an empty variant name', () => {
    renderDialog({ target: { mode: 'variant', id: 'alice' } });

    expect(screen.getByRole('dialog', { name: 'Rename variant' })).toBeInTheDocument();
    expect(screen.getByLabelText('New variant name')).toHaveValue('');
  });

  // ------------------------------------------------------------------------
  // Xem trước
  // ------------------------------------------------------------------------
  it('TC-28: preview reads "Will update 3 lines in 2 files" and lists "<file> · L<line>"', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    expect(screen.getByText('Will update 3 lines in 2 files')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L2')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L5')).toBeInTheDocument();
    expect(screen.getByText('chapter2.vns · L3')).toBeInTheDocument();
  });

  it('TC-28: preview uses the singular "Will update 1 line in 1 file"', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_park' } });

    expect(screen.getByText('Will update 1 line in 1 file')).toBeInTheDocument();
    expect(screen.getByText('chapter2.vns · L7')).toBeInTheDocument();
  });

  it('TC-28: preview reads "No script lines reference this asset." when there are no references', () => {
    renderDialog({ target: { mode: 'asset', id: 'btn_start' } });

    expect(screen.getByText('No script lines reference this asset.')).toBeInTheDocument();
    expect(screen.queryByText(/^Will update /)).not.toBeInTheDocument();
  });

  it('TC-28: sprite mode preview counts references from bySprite', () => {
    const spriteRefs = [
      ref('alice', 'sprite', 'f1', 4),
      ref('alice.happy', 'sprite', 'f1', 6),
      ref('alice', 'sprite-name', 'f2', 2),
    ];
    renderDialog({
      target: { mode: 'sprite', sprite: 'alice' },
      assetUsage: usage({ sprite: { alice: spriteRefs } }),
    });

    expect(screen.getByText('Will update 3 lines in 2 files')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L4')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L6')).toBeInTheDocument();
    expect(screen.getByText('chapter2.vns · L2')).toBeInTheDocument();
  });

  it('TC-28: references resolved to the asset but not written as its id are listed under "Will resolve differently (K)"', () => {
    const exactDefault = [ref('alice.default', 'sprite', 'f1', 4)];
    const viaBare = [ref('alice', 'sprite', 'f1', 8), ref('alice', 'sprite', 'f2', 9)];
    renderDialog({
      target: { mode: 'variant', id: 'alice.default' },
      project: makeProject({
        assets: [asset('alice.default', 'sprite'), asset('alice.happy', 'sprite')],
      }),
      assetUsage: usage({
        exact: { 'alice.default': exactDefault, alice: viaBare },
        resolved: { 'alice.default': [...exactDefault, ...viaBare] },
      }),
    });

    expect(screen.getByText('Will update 1 line in 1 file')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L4')).toBeInTheDocument();
    expect(screen.getByText('Will resolve differently (2)')).toBeInTheDocument();
    expect(screen.getByText('chapter1.vns · L8')).toBeInTheDocument();
    expect(screen.getByText('chapter2.vns · L9')).toBeInTheDocument();
  });

  it('TC-28: no "Will resolve differently" heading when every resolved reference is exact', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    expect(screen.queryByText(/^Will resolve differently/)).not.toBeInTheDocument();
  });

  it('TC-28: shows "Title screen: <role>" when titleSettings uses the asset', () => {
    renderDialog({
      target: { mode: 'asset', id: 'bg_school' },
      project: makeProject({ titleSettings: { backgroundAssetId: 'bg_school' } }),
    });

    expect(screen.getByText('Title screen: Background')).toBeInTheDocument();
  });

  it('TC-28: sprite mode shows "Title screen: <role>" when titleSettings uses any asset of the sprite', () => {
    renderDialog({
      target: { mode: 'sprite', sprite: 'alice' },
      project: makeProject({ titleSettings: { logoAssetId: 'alice.happy' } }),
      assetUsage: usage(),
    });

    expect(screen.getByText('Title screen: Logo')).toBeInTheDocument();
  });

  it('TC-28: no "Title screen:" line when titleSettings does not use the asset', () => {
    renderDialog({
      target: { mode: 'asset', id: 'bg_school' },
      project: makeProject({ titleSettings: { backgroundAssetId: 'bg_park' } }),
    });

    expect(screen.queryByText(/^Title screen:/)).not.toBeInTheDocument();
  });

  // ------------------------------------------------------------------------
  // Kiểm id
  // ------------------------------------------------------------------------
  it('TC-28: Apply is disabled without an error while the value is unchanged', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    expect(applyButton()).toBeDisabled();
    expect(screen.queryByText('ID is required.')).not.toBeInTheDocument();
    expect(screen.queryByText('Invalid characters (use a-z, 0-9, _).')).not.toBeInTheDocument();
  });

  it('TC-28: invalid characters show "Invalid characters (use a-z, 0-9, _)." and disable Apply', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', 'Bg School');

    expect(screen.getByText('Invalid characters (use a-z, 0-9, _).')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: an empty value shows "ID is required." and disables Apply', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', '');

    expect(screen.getByText('ID is required.')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: an id that already exists shows "\'bg_park\' already exists." and disables Apply', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', 'bg_park');

    expect(screen.getByText("'bg_park' already exists.")).toBeInTheDocument();
    expect(screen.queryByText('Duplicate ID in this import.')).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: a valid new id enables Apply and shows no error', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', 'bg_hall');

    expect(applyButton()).not.toBeDisabled();
    expect(screen.queryByText('Invalid characters (use a-z, 0-9, _).')).not.toBeInTheDocument();
  });

  it('TC-28: a non-sprite asset renamed to a dotted id shows "Only sprites can have a variant."', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', 'bg.school');

    expect(screen.getByText('Only sprites can have a variant.')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: variant mode validates "<sprite>.<value>" and shows the id error', () => {
    renderDialog({ target: { mode: 'variant', id: 'alice.happy' } });

    typeInto('New variant name', 'Smile!');

    expect(screen.getByText('Invalid characters (use a-z, 0-9, _).')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: sprite mode with an empty name shows "ID is required." and disables Apply', () => {
    renderDialog({ target: { mode: 'sprite', sprite: 'alice' }, assetUsage: usage() });

    typeInto('New sprite name', '');

    expect(screen.getByText('ID is required.')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: sprite mode rejects a name taken by another category asset', () => {
    renderDialog({ target: { mode: 'sprite', sprite: 'alice' }, assetUsage: usage() });

    typeInto('New sprite name', 'bg_school');

    expect(screen.getByText("Conflicts with background 'bg_school'.")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: a new id that creates the AC-33 state shows the warning but keeps Apply enabled', () => {
    renderDialog({ target: { mode: 'variant', id: 'alice.happy' }, assetUsage: usage() });

    typeInto('New variant name', 'default');

    expect(
      screen.getByText('alice will not be used because alice.default takes priority'),
    ).toBeInTheDocument();
    expect(applyButton()).not.toBeDisabled();
  });

  // ------------------------------------------------------------------------
  // Chỉ mục cũ (AC-16)
  // ------------------------------------------------------------------------
  it('TC-28: assetUsageStale shows "Fix syntax errors before renaming." and keeps Apply disabled', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' }, assetUsageStale: true });

    typeInto('New ID', 'bg_hall');

    expect(screen.getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it('TC-28: assetUsage null shows "Fix syntax errors before renaming." and keeps Apply disabled', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' }, assetUsage: null });

    typeInto('New ID', 'bg_hall');

    expect(screen.getByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  // ------------------------------------------------------------------------
  // Apply
  // ------------------------------------------------------------------------
  it('TC-28: Apply in asset mode calls onRenameAsset(old, new) and closes on ok', async () => {
    const { onRenameAsset, onRenameSprite, onClose } = renderDialog({
      target: { mode: 'asset', id: 'bg_school' },
    });

    typeInto('New ID', 'bg_hall');
    fireEvent.click(applyButton());

    expect(onRenameAsset).toHaveBeenCalledTimes(1);
    expect(onRenameAsset).toHaveBeenCalledWith('bg_school', 'bg_hall');
    expect(onRenameSprite).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('TC-28: Apply in variant mode calls onRenameAsset("alice.happy", "alice.smile")', async () => {
    const { onRenameAsset, onRenameSprite, onClose } = renderDialog({
      target: { mode: 'variant', id: 'alice.happy' },
      assetUsage: usage(),
    });

    typeInto('New variant name', 'smile');
    fireEvent.click(applyButton());

    expect(onRenameAsset).toHaveBeenCalledWith('alice.happy', 'alice.smile');
    expect(onRenameSprite).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('TC-28: Apply in sprite mode calls onRenameSprite("alice", "alicia")', async () => {
    const { onRenameAsset, onRenameSprite, onClose } = renderDialog({
      target: { mode: 'sprite', sprite: 'alice' },
      assetUsage: usage(),
    });

    typeInto('New sprite name', 'alicia');
    fireEvent.click(applyButton());

    expect(onRenameSprite).toHaveBeenCalledWith('alice', 'alicia');
    expect(onRenameAsset).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('TC-28: Apply is disabled while the rename is pending', async () => {
    let resolve: (r: RenameAssetResult) => void = () => {};
    const onRenameAsset = vi.fn(
      () =>
        new Promise<RenameAssetResult>(r => {
          resolve = r;
        }),
    );
    const { onClose } = renderDialog({ target: { mode: 'asset', id: 'bg_school' }, onRenameAsset });

    typeInto('New ID', 'bg_hall');
    fireEvent.click(applyButton());

    await waitFor(() => expect(applyButton()).toBeDisabled());
    expect(onClose).not.toHaveBeenCalled();

    resolve({ ok: true });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('TC-28: stale_index result shows "Fix syntax errors before renaming." and keeps the dialog open', async () => {
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({
      ok: false,
      reason: 'stale_index',
    }));
    const { onClose } = renderDialog({ target: { mode: 'asset', id: 'bg_school' }, onRenameAsset });

    typeInto('New ID', 'bg_hall');
    fireEvent.click(applyButton());

    expect(await screen.findByText('Fix syntax errors before renaming.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Rename asset' })).toBeInTheDocument();
  });

  it('TC-28: storage_error result shows "Could not save the rename. Try again." and keeps the dialog open', async () => {
    const onRenameAsset = vi.fn(async (): Promise<RenameAssetResult> => ({
      ok: false,
      reason: 'storage_error',
    }));
    const { onClose } = renderDialog({ target: { mode: 'asset', id: 'bg_school' }, onRenameAsset });

    typeInto('New ID', 'bg_hall');
    fireEvent.click(applyButton());

    expect(await screen.findByText('Could not save the rename. Try again.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-28: not_found result shows "Asset not found." and keeps the dialog open', async () => {
    const onRenameSprite = vi.fn(async (): Promise<RenameAssetResult> => ({
      ok: false,
      reason: 'not_found',
    }));
    const { onClose } = renderDialog({
      target: { mode: 'sprite', sprite: 'alice' },
      assetUsage: usage(),
      onRenameSprite,
    });

    typeInto('New sprite name', 'alicia');
    fireEvent.click(applyButton());

    expect(await screen.findByText('Asset not found.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------------------
  // Đóng và focus
  // ------------------------------------------------------------------------
  it('TC-28: Cancel closes without renaming', () => {
    const { onRenameAsset, onRenameSprite, onClose } = renderDialog({
      target: { mode: 'asset', id: 'bg_school' },
    });

    typeInto('New ID', 'bg_hall');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRenameAsset).not.toHaveBeenCalled();
    expect(onRenameSprite).not.toHaveBeenCalled();
  });

  it('TC-28: Escape closes without renaming', () => {
    const { onRenameAsset, onClose } = renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    typeInto('New ID', 'bg_hall');
    fireEvent.keyDown(screen.getByLabelText('New ID'), { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRenameAsset).not.toHaveBeenCalled();
  });

  it('TC-28: the "Close rename dialog" button closes without renaming', () => {
    const { onRenameAsset, onClose } = renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    fireEvent.click(screen.getByRole('button', { name: 'Close rename dialog' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRenameAsset).not.toHaveBeenCalled();
  });

  it('TC-28: focuses Cancel when the dialog opens', () => {
    renderDialog({ target: { mode: 'asset', id: 'bg_school' } });

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });
});

describe('TC-01: Enlarged RenameAssetDialog (AC-01)', () => {
  it('TC-01: uses max-w-[540px] panel, h-8 w-8 close button, text-tf-sm input/alerts/refs, and enlarged Cancel/Apply buttons', async () => {
    const { onRenameAsset, onClose } = renderDialog({
      target: { mode: 'asset', id: 'bg_school' },
      project: makeProject({ titleSettings: { backgroundAssetId: 'bg_school' } }),
    });

    const backdrop = screen.getByTestId('modal-asset-rename');
    const panel = backdrop.firstElementChild as HTMLElement;
    expect(panel).toHaveClass('max-w-[540px]');
    expect(panel).not.toHaveClass('max-w-md');

    const closeBtn = screen.getByRole('button', { name: 'Close rename dialog' });
    expect(closeBtn).toHaveClass('h-8', 'w-8');

    const input = screen.getByLabelText('New ID');
    expect(input).toHaveClass('text-tf-sm', 'px-3.5', 'py-2.5');

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelBtn).toHaveClass('px-4', 'py-2', 'text-tf-sm');

    const applyBtn = applyButton();
    expect(applyBtn).toHaveClass('px-5', 'py-2', 'text-tf-sm', 'font-bold');

    const titleBox = screen.getByText('Title screen: Background').closest('div');
    expect(titleBox).toHaveClass('text-tf-sm');

    const refSummary = screen.getByText('Will update 3 lines in 2 files');
    expect(refSummary).toHaveClass('text-tf-sm');

    const refRow = screen.getByText('chapter1.vns · L2');
    expect(refRow).toHaveClass('text-tf-sm');

    // Validation & apply logic still work end-to-end
    typeInto('New ID', 'bg_park');
    const errorAlert = screen.getByRole('alert');
    expect(errorAlert).toHaveClass('text-tf-sm');
    expect(applyBtn).toBeDisabled();

    typeInto('New ID', 'bg_hall');
    expect(applyBtn).not.toBeDisabled();
    fireEvent.click(applyBtn);

    expect(onRenameAsset).toHaveBeenCalledWith('bg_school', 'bg_hall');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
