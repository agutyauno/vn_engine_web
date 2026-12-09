// @vitest-environment jsdom
// TASK-editor-ui-redesign TC-27 (AC-M01..M04, AC-M07, AC-24): a11y and keyboard behaviour of the
// modals listed in AC-M. Each phase adds its modals in its own describe block.
import '@testing-library/jest-dom';
import React, { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import type { AssetRef, Project, ScriptFile } from '@vn-engine/shared-types';
import { AssetSelectorModal } from '../src/components/studio/AssetSelectorModal';
import { UnsavedChangesModal } from '../src/components/studio/UnsavedChangesModal';
import { SafeDeleteScriptModal } from '../src/components/studio/SafeDeleteScriptModal';
import { ExportWizardModal } from '../src/components/studio/ExportWizardModal';
import { ShortcutsHelpModal } from '../src/components/studio/ShortcutsHelpModal';
import { DraftRecoveryModal } from '../src/components/studio/DraftRecoveryModal';
import { DeleteConfirmModal } from '../src/components/hub/DeleteConfirmModal';
import { NewProjectModal } from '../src/components/hub/NewProjectModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Pha 7
describe('AssetSelectorModal', () => {
  const ASSETS: AssetRef[] = [
    { id: 'bg_room', ext: 'png', category: 'background', storageUrl: 'blob:a', sizeBytes: 1 },
    { id: 'bg_street', ext: 'png', category: 'background', storageUrl: 'blob:b', sizeBytes: 1 },
    { id: 'spr_hero', ext: 'png', category: 'sprite', storageUrl: 'blob:c', sizeBytes: 1 },
  ];

  const renderSelector = () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={ASSETS}
        category="background"
        title="Select Background"
        onSelect={onSelect}
        onClose={onClose}
      />,
    );
    return { onClose, onSelect };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to its title', () => {
    renderSelector();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelId = dialog.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    const label = document.getElementById(labelId as string);
    expect(label).not.toBeNull();
    expect(label).toHaveTextContent('Select Background');
    expect(dialog).toContainElement(label);
  });

  it('TC-27: focus is on the search box when opened', () => {
    renderSelector();
    expect(screen.getByTestId('asset-selector-search')).toHaveFocus();
  });

  it('TC-27: Escape calls onClose exactly once and never onSelect', () => {
    const { onClose, onSelect } = renderSelector();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('TC-27: header has a "Close" button that calls onClose', () => {
    const { onClose } = renderSelector();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: Tab from the last element wraps to the first; Shift+Tab from the first wraps to the last', () => {
    renderSelector();
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    const lastOption = screen.getByTestId('asset-option-bg_street');

    lastOption.focus();
    fireEvent.keyDown(lastOption, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(closeBtn, { key: 'Tab', shiftKey: true });
    expect(lastOption).toHaveFocus();
  });

  it('TC-27: Tab with focus outside the dialog moves focus back inside it', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    document.body.appendChild(outside);
    try {
      renderSelector();
      outside.focus();
      fireEvent.keyDown(outside, { key: 'Tab' });
      expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    } finally {
      outside.remove();
    }
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onClose } = renderSelector();
    const backdrop = screen.getByRole('dialog').parentElement;
    if (!backdrop) throw new Error('dialog has no backdrop parent');
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// Pha 11: shared assertions for the remaining AC-M modals.
// ---------------------------------------------------------------------------------------------

/** AC-M07: role="dialog", aria-modal="true", aria-labelledby points to the title inside the dialog. */
function expectDialogA11y(title: string): HTMLElement {
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  const labelId = dialog.getAttribute('aria-labelledby');
  expect(labelId).toBeTruthy();
  const label = document.getElementById(labelId as string);
  expect(label).not.toBeNull();
  expect(label).toHaveTextContent(title);
  expect(dialog).toContainElement(label);
  return dialog;
}

/** AC-M01 (generic form): focus sits inside the dialog (or on the dialog itself). */
function expectFocusInsideDialog(): void {
  const dialog = screen.getByRole('dialog');
  const active = document.activeElement as HTMLElement | null;
  expect(active).not.toBeNull();
  expect(active).not.toBe(document.body);
  expect(dialog === active || dialog.contains(active)).toBe(true);
}

/** AC-24: the header has exactly one icon-only button whose accessible name is "Close". */
function getCloseIconButton(): HTMLElement {
  const dialog = screen.getByRole('dialog');
  const iconCloseButtons = within(dialog)
    .queryAllByRole('button', { name: 'Close' })
    .filter(btn => (btn.textContent ?? '').trim() === '');
  expect(iconCloseButtons).toHaveLength(1);
  return iconCloseButtons[0] as HTMLElement;
}

function pressEscape(): void {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' });
  });
}

/** Clicks the backdrop (the dialog's parent) and the dialog box itself. */
function clickBackdrop(): void {
  const dialog = screen.getByRole('dialog');
  const backdrop = dialog.parentElement;
  if (!backdrop) throw new Error('dialog has no backdrop parent');
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
  fireEvent.mouseDown(dialog);
  fireEvent.click(dialog);
}

// Pha 11
describe('UnsavedChangesModal', () => {
  const renderUnsaved = () => {
    const onCancel = vi.fn();
    const onSaveAndContinue = vi.fn();
    const onDiscardAndContinue = vi.fn();
    render(
      <UnsavedChangesModal
        isOpen={true}
        onCancel={onCancel}
        onSaveAndContinue={onSaveAndContinue}
        onDiscardAndContinue={onDiscardAndContinue}
      />,
    );
    return { onCancel, onSaveAndContinue, onDiscardAndContinue };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Unsaved Changes"', () => {
    renderUnsaved();
    expectDialogA11y('Unsaved Changes');
  });

  it('TC-27: focus is on "Cancel" when opened', () => {
    renderUnsaved();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('TC-27: Escape calls onCancel exactly once and nothing else', () => {
    const { onCancel, onSaveAndContinue, onDiscardAndContinue } = renderUnsaved();
    pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSaveAndContinue).not.toHaveBeenCalled();
    expect(onDiscardAndContinue).not.toHaveBeenCalled();
  });

  it('TC-27: header has an icon "Close" button that calls onCancel (AC-24)', () => {
    const { onCancel } = renderUnsaved();
    fireEvent.click(getCloseIconButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onCancel, onSaveAndContinue, onDiscardAndContinue } = renderUnsaved();
    clickBackdrop();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onSaveAndContinue).not.toHaveBeenCalled();
    expect(onDiscardAndContinue).not.toHaveBeenCalled();
  });
});

describe('SafeDeleteScriptModal', () => {
  const FILE: ScriptFile = {
    id: 'file-2',
    name: 'chapter2.vns',
    order: 1,
    version: 1,
    content: 'scene park:\n"Bob" "Hi"\n',
  };

  const renderSafeDelete = () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(
      <SafeDeleteScriptModal
        isOpen={true}
        file={FILE}
        files={[FILE]}
        sceneIndex={{ scenes: [], references: [] }}
        status="ready"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    return { onCancel, onConfirm };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Delete Script"', () => {
    renderSafeDelete();
    expectDialogA11y('Delete Script');
  });

  it('TC-27: focus is on "Cancel" when opened', () => {
    renderSafeDelete();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('TC-27: Escape calls onCancel exactly once and never onConfirm', () => {
    const { onCancel, onConfirm } = renderSafeDelete();
    pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('TC-27: header has an icon "Close" button that calls onCancel (AC-24)', () => {
    const { onCancel } = renderSafeDelete();
    fireEvent.click(getCloseIconButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onCancel, onConfirm } = renderSafeDelete();
    clickBackdrop();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('ExportWizardModal', () => {
  const PROJECT = {
    id: 'proj-export-a11y',
    title: 'Export A11y Project',
    files: [],
    assets: [],
  } as unknown as Project;

  const renderExport = (isExporting = false) => {
    const onClose = vi.fn();
    const onExport = vi.fn();
    render(
      <ExportWizardModal
        isOpen={true}
        project={PROJECT}
        isExporting={isExporting}
        onClose={onClose}
        onExport={onExport}
      />,
    );
    return { onClose, onExport };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Export Release Package"', () => {
    renderExport();
    expectDialogA11y('Export Release Package');
  });

  it('TC-27: focus is inside the dialog when opened', () => {
    renderExport();
    expectFocusInsideDialog();
  });

  it('TC-27: Escape calls onClose exactly once and never onExport', () => {
    const { onClose, onExport } = renderExport();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
  });

  it('TC-27: while isExporting, Escape does not call onClose', () => {
    const { onClose } = renderExport(true);
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-27: header has an icon "Close" button that calls onClose (AC-24)', () => {
    const { onClose } = renderExport();
    fireEvent.click(getCloseIconButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onClose } = renderExport();
    clickBackdrop();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ShortcutsHelpModal', () => {
  const renderShortcuts = () => {
    const onClose = vi.fn();
    render(<ShortcutsHelpModal isOpen={true} onClose={onClose} />);
    return { onClose };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Keyboard Shortcuts"', () => {
    renderShortcuts();
    expectDialogA11y('Keyboard Shortcuts');
  });

  it('TC-27: focus is inside the dialog when opened', () => {
    renderShortcuts();
    expectFocusInsideDialog();
  });

  it('TC-27: Escape calls onClose exactly once', () => {
    const { onClose } = renderShortcuts();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: header has an icon "Close" button that calls onClose (AC-24)', () => {
    const { onClose } = renderShortcuts();
    fireEvent.click(getCloseIconButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onClose } = renderShortcuts();
    clickBackdrop();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('DraftRecoveryModal', () => {
  const renderDraft = () => {
    const onRestore = vi.fn();
    const onDiscard = vi.fn();
    render(
      <DraftRecoveryModal
        isOpen={true}
        capturedAt={Date.UTC(2026, 11, 1, 9, 30, 0)}
        onRestore={onRestore}
        onDiscard={onDiscard}
      />,
    );
    return { onRestore, onDiscard };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Recover Unsaved Draft"', () => {
    renderDraft();
    expectDialogA11y('Recover Unsaved Draft');
  });

  it('TC-27: focus is on the dialog itself when opened (AC-M08 keeps the current behaviour)', () => {
    renderDraft();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('TC-28: Escape calls neither onDiscard nor onRestore (AC-M08)', () => {
    const { onRestore, onDiscard } = renderDraft();
    pressEscape();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onRestore).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('TC-27: has no "Close" button (AC-24 exception)', () => {
    renderDraft();
    expect(
      within(screen.getByRole('dialog')).queryByRole('button', { name: /close/i }),
    ).not.toBeInTheDocument();
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onRestore, onDiscard } = renderDraft();
    clickBackdrop();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onRestore).not.toHaveBeenCalled();
  });
});

describe('hub/DeleteConfirmModal', () => {
  const PROJECT_TITLE = 'Doomed Project';

  const renderDelete = (
    opts: { isDeleting?: boolean; onConfirm?: () => Promise<void> | void } = {},
  ) => {
    const onClose = vi.fn();
    const onConfirm = vi.fn(opts.onConfirm ?? (() => undefined));
    render(
      <DeleteConfirmModal
        isOpen={true}
        project={{ id: 'p1', title: PROJECT_TITLE }}
        isDeleting={opts.isDeleting}
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );
    return { onClose, onConfirm };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Delete Project"', () => {
    renderDelete();
    expectDialogA11y('Delete Project');
  });

  it('TC-27: focus is on "Cancel" when opened', () => {
    renderDelete();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('TC-27: Escape calls onClose exactly once and never onConfirm', () => {
    const { onClose, onConfirm } = renderDelete();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('TC-27: with isDeleting, Escape does not call onClose', () => {
    const { onClose } = renderDelete({ isDeleting: true });
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-27: while onConfirm is still pending (internal deleting state), Escape does not call onClose', async () => {
    const { onClose, onConfirm } = renderDelete({ onConfirm: () => new Promise<void>(() => {}) });
    fireEvent.change(screen.getByTestId('confirm-delete-title-input'), {
      target: { value: PROJECT_TITLE },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('btn-confirm-delete-project'));
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-27: header has an icon "Close" button that calls onClose (AC-24)', () => {
    const { onClose } = renderDelete();
    fireEvent.click(getCloseIconButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onClose, onConfirm } = renderDelete();
    clickBackdrop();
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('hub/NewProjectModal', () => {
  const renderNewProject = (
    opts: { isSubmitting?: boolean; onCreate?: () => Promise<void> | void } = {},
  ) => {
    const onClose = vi.fn();
    const onCreate = vi.fn(opts.onCreate ?? (() => undefined));
    render(
      <NewProjectModal
        isOpen={true}
        isSubmitting={opts.isSubmitting}
        onClose={onClose}
        onCreate={onCreate}
      />,
    );
    return { onClose, onCreate };
  };

  it('TC-27: has role="dialog", aria-modal="true" and aria-labelledby pointing to "Create New Project"', () => {
    renderNewProject();
    expectDialogA11y('Create New Project');
  });

  it('TC-27: focus is on the project name field when opened', () => {
    renderNewProject();
    expect(screen.getByTestId('input-project-name')).toHaveFocus();
  });

  it('TC-27: Escape calls onClose exactly once and never onCreate', () => {
    const { onClose, onCreate } = renderNewProject();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('TC-27: with isSubmitting, Escape does not call onClose', () => {
    const { onClose } = renderNewProject({ isSubmitting: true });
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-27: while onCreate is still pending (internal submitting state), Escape does not call onClose', async () => {
    const { onClose, onCreate } = renderNewProject({ onCreate: () => new Promise<void>(() => {}) });
    fireEvent.change(screen.getByTestId('input-project-name'), {
      target: { value: 'Pending Project' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('btn-confirm-create-project'));
    });
    expect(onCreate).toHaveBeenCalledTimes(1);
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-27: closing the modal returns focus to the button that opened it', () => {
    const Harness: React.FC = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open New Project
          </button>
          <NewProjectModal isOpen={open} onClose={() => setOpen(false)} />
        </>
      );
    };
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open New Project' });
    act(() => {
      opener.focus();
    });
    fireEvent.click(opener);
    expect(screen.getByTestId('input-project-name')).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('TC-27: header has an icon "Close" button that calls onClose (AC-24)', () => {
    const { onClose } = renderNewProject();
    fireEvent.click(getCloseIconButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-27: clicking the backdrop does not close the modal', () => {
    const { onClose, onCreate } = renderNewProject();
    clickBackdrop();
    expect(onClose).not.toHaveBeenCalled();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
