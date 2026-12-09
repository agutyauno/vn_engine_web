// @vitest-environment jsdom
// TASK-editor-ui-redesign, Pha 12 (goldfish-diff F1): the drag-over highlight of the asset pane
// must not be shadowed by the base border/background tokens. Tailwind v4 orders utilities of the
// same property alphabetically, so keeping `border-tf-chrome-border` next to
// `border-tf-chrome-active-bd` makes the base color win and the highlight disappears.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';
import { setupTestStore } from './testStoreHelpers';

const project: Project = {
  id: 'proj-drag',
  title: 'Drag',
  version: 1,
  ownerId: 'owner-1',
  defaultLanguage: 'en',
  assets: [],
  variables: [],
  uiScreens: [],
  customScripts: [],
  files: [{ id: 'main-vns', name: 'main.vns', content: '', order: 0, version: 1 }],
};

const props = {
  project,
  onAddAsset: vi.fn(),
  onUpdateAsset: vi.fn(),
  onReplaceAsset: vi.fn(),
  onDeleteAsset: vi.fn(),
  onInsertSnippet: vi.fn(),
};

const classes = (el: HTMLElement): string[] => el.className.split(/\s+/);

describe('Pha 12 F1: asset pane drag-over highlight', () => {
  beforeEach(() => {
    localStorage.clear();
    setupTestStore();
  });

  it('TC-02 (F1): idle pane uses the base chrome border and background', () => {
    render(<AssetLibraryPane {...props} />);
    const pane = screen.getByTestId('pane-asset-library');
    expect(classes(pane)).toEqual(
      expect.arrayContaining(['border-tf-chrome-border', 'bg-tf-chrome-bg']),
    );
    expect(classes(pane)).not.toContain('border-tf-chrome-active-bd');
  });

  it('TC-02 (F1): while dragging, only the active border and background are applied', () => {
    render(<AssetLibraryPane {...props} />);
    const pane = screen.getByTestId('pane-asset-library');
    fireEvent.dragOver(pane);
    expect(classes(pane)).toEqual(
      expect.arrayContaining(['border-tf-chrome-active-bd', 'bg-tf-chrome-active-bg/20']),
    );
    expect(classes(pane)).not.toContain('border-tf-chrome-border');
    expect(classes(pane)).not.toContain('bg-tf-chrome-bg');
  });
});
