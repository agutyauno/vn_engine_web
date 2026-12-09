// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { ScriptFile } from '@vn-engine/shared-types';
import { FileExplorerPane } from '../src/components/studio/FileExplorerPane';

const mockFiles: ScriptFile[] = [
  {
    id: 'file-main',
    name: 'main.vns',
    content: 'scene start {}\n',
    order: 0,
    version: 1,
  },
  {
    id: 'file-prologue',
    name: 'prologue.vns',
    content: 'scene prologue {}\n',
    order: 1,
    version: 1,
  },
  {
    id: 'file-chap1',
    name: 'chapter1.vns',
    content: 'scene ch1 {}\n',
    order: 2,
    version: 1,
  },
];

// TC-28 (Pha 5, AC-08): rename/delete/set-entry moved from loose row buttons into the
// "Script actions" menu, so these tests open the menu and use its menu items.
// TC-28 (Pha 6b, AC-08): FileExplorerPane takes `entryFileId` (from resolveEntryFileId in
// StudioWorkspacePage) instead of `entrySceneName`.
function openScriptActions(fileId: string): HTMLElement {
  const row = screen.getByTestId(`file-item-${fileId}`);
  const btn = within(row)
    .queryAllByRole('button')
    .find(
      b =>
        b.getAttribute('title') === 'Script actions' ||
        b.getAttribute('aria-label') === 'Script actions',
    );
  if (!btn) throw new Error(`no "Script actions" button in row ${fileId}`);
  fireEvent.click(btn);
  return screen.getByRole('menu');
}

function isDisabled(el: HTMLElement): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

describe('FileExplorerPane: Configurable Entry Scene', () => {
  it('TC-ENTRY-01: clicking "Set as Entry Scene" button invokes onSetEntryScene with file name', () => {
    const onSetEntryScene = vi.fn();
    render(
      <FileExplorerPane
        files={mockFiles}
        activeFileId="file-main"
        entryFileId="file-main"
        onSelectFile={vi.fn()}
        onCreateFile={vi.fn()}
        onRenameFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onSetEntryScene={onSetEntryScene}
      />,
    );

    // main.vns should have Entry badge
    expect(screen.getByTestId('badge-entry-file-main')).toBeInTheDocument();

    // prologue.vns should NOT have Entry badge and its menu has "Set as Entry Scene"
    expect(screen.queryByTestId('badge-entry-file-prologue')).not.toBeInTheDocument();
    const menu = openScriptActions('file-prologue');
    const setEntryBtn = within(menu).getByRole('menuitem', { name: 'Set as Entry Scene' });
    expect(setEntryBtn).toBeInTheDocument();

    fireEvent.click(setEntryBtn);
    expect(onSetEntryScene).toHaveBeenCalledTimes(1);
    expect(onSetEntryScene).toHaveBeenCalledWith('prologue.vns');
  });

  it('TC-ENTRY-02: honors a custom entryFileId and does not hardcode main.vns as entry', () => {
    const renderPane = () =>
      render(
        <FileExplorerPane
          files={mockFiles}
          activeFileId="file-prologue"
          entryFileId="file-prologue"
          onSelectFile={vi.fn()}
          onCreateFile={vi.fn()}
          onRenameFile={vi.fn()}
          onDeleteFile={vi.fn()}
          onSetEntryScene={vi.fn()}
        />,
      );
    const first = renderPane();

    // prologue.vns is the designated entry
    expect(screen.getByTestId('badge-entry-file-prologue')).toBeInTheDocument();
    const prologueMenu = openScriptActions('file-prologue');
    const deletePrologueBtn = within(prologueMenu).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(deletePrologueBtn)).toBe(true);
    first.unmount();

    // main.vns should NOT be entry and should have delete enabled
    renderPane();
    expect(screen.queryByTestId('badge-entry-file-main')).not.toBeInTheDocument();
    const mainMenu = openScriptActions('file-main');
    const deleteMainBtn = within(mainMenu).getByRole('menuitem', { name: 'Delete Script' });
    expect(isDisabled(deleteMainBtn)).toBe(false);
  });

  it('TC-NO-DUP: does not render duplicate button and duplicateFile is eliminated', () => {
    render(
      <FileExplorerPane
        files={mockFiles}
        activeFileId="file-main"
        entryFileId="file-main"
        onSelectFile={vi.fn()}
        onCreateFile={vi.fn()}
        onRenameFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onSetEntryScene={vi.fn()}
      />,
    );

    // Verify duplicate file buttons are completely absent
    expect(screen.queryByTestId('btn-duplicate-file-file-main')).not.toBeInTheDocument();
    expect(screen.queryByTestId('btn-duplicate-file-file-prologue')).not.toBeInTheDocument();
    expect(screen.queryByTestId('btn-duplicate-file-file-chap1')).not.toBeInTheDocument();
  });
});
