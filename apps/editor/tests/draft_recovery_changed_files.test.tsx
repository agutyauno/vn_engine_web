// @vitest-environment jsdom
// TASK-editor-ui-redesign TC-29 (AC-25): DraftRecoveryModal lists the files that differ between the
// draft snapshot and the saved project under "Changed files (N)".
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type {
  DraftSnapshot,
  DraftSnapshotRepository,
  ProjectRepository,
} from '../src/core/contracts/repository';
import { DraftRecoveryModal } from '../src/components/studio/DraftRecoveryModal';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { setupTestStore } from './testStoreHelpers';

type ChangedFilesProps = { draftFiles?: ScriptFile[]; savedFiles?: ScriptFile[] };

// Ép kiểu để test biên dịch được trước khi GREEN thêm prop vào interface.
const Recovery = DraftRecoveryModal as unknown as React.FC<
  React.ComponentProps<typeof DraftRecoveryModal> & ChangedFilesProps
>;

function file(id: string, name: string, content: string, order = 0): ScriptFile {
  return { id, name, order, version: 1, content };
}

/** Text of an element with whitespace collapsed, so "b.vns" + "(new)" in separate nodes still match. */
function normalizedText(el: HTMLElement): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function expectInOrder(text: string, parts: string[]): void {
  let last = -1;
  for (const part of parts) {
    const idx = text.indexOf(part, last + 1);
    expect(idx, `"${part}" should appear after the previous entry in: ${text}`).toBeGreaterThan(
      last,
    );
    last = idx;
  }
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true, writable: true });
  setupTestStore();
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  setupTestStore();
  vi.restoreAllMocks();
});

describe('DraftRecoveryModal: Changed files (AC-25)', () => {
  // a: different content; b: only in the draft; c: only in the saved project; d: identical.
  // Given out of name order so the test also checks sorting.
  const draftFiles: ScriptFile[] = [
    file('d', 'd.vns', 'scene d:\n"D" "same"\n', 0),
    file('b', 'b.vns', 'scene b:\n"B" "new in draft"\n', 1),
    file('a', 'a.vns', 'scene a:\n"A" "draft edit"\n', 2),
  ];
  const savedFiles: ScriptFile[] = [
    file('c', 'c.vns', 'scene c:\n"C" "deleted in draft"\n', 0),
    file('a', 'a.vns', 'scene a:\n"A" "saved"\n', 1),
    file('d', 'd.vns', 'scene d:\n"D" "same"\n', 2),
  ];

  it('TC-29: lists "Changed files (3)" with a.vns, b.vns (new), c.vns (deleted) sorted by name and no d.vns', () => {
    render(
      <Recovery
        isOpen={true}
        capturedAt={Date.UTC(2026, 11, 1, 9, 30, 0)}
        onRestore={vi.fn()}
        onDiscard={vi.fn()}
        draftFiles={draftFiles}
        savedFiles={savedFiles}
      />,
    );
    const dialog = screen.getByRole('dialog');
    const text = normalizedText(dialog);

    expect(text).toMatch(/Changed files \(3\)/);
    expect(text).toMatch(/a\.vns/);
    expect(text).toMatch(/b\.vns ?\(new\)/);
    expect(text).toMatch(/c\.vns ?\(deleted\)/);
    expect(text).not.toMatch(/a\.vns ?\((new|deleted)\)/);
    expect(text).not.toContain('d.vns');
    expectInOrder(text, ['Changed files (3)', 'a.vns', 'b.vns', 'c.vns']);
  });

  it('TC-29: without draftFiles/savedFiles there is no "Changed files" section', () => {
    render(
      <Recovery
        isOpen={true}
        capturedAt={Date.UTC(2026, 11, 1, 9, 30, 0)}
        onRestore={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );
    expect(normalizedText(screen.getByRole('dialog'))).not.toMatch(/Changed files/);
  });
});

// ---------------------------------------------------------------------------------------------
// Studio integration: StudioWorkspacePage passes pendingDraft.files and the saved project files.
// ---------------------------------------------------------------------------------------------

const PROJECT_ID = 'proj-draft-changed-files';
const PROJECT_TITLE = 'Draft Changed Files Project';
const SAVED_UPDATED_AT = 1000;

const studioSavedFiles: ScriptFile[] = [
  file('file-1', 'chapter1.vns', 'scene school:\n"Alice" "Saved version"\n', 0),
  file('file-intro', 'intro.vns', 'scene intro:\n"Narrator" "Unchanged"\n', 1),
  file('file-epilogue', 'epilogue.vns', 'scene epilogue:\n"Narrator" "The end"\n', 2),
];

const studioDraftFiles: ScriptFile[] = [
  file('file-1', 'chapter1.vns', 'scene school:\n"Alice" "Draft version (unsaved)"\n', 0),
  file('file-intro', 'intro.vns', 'scene intro:\n"Narrator" "Unchanged"\n', 1),
  file('file-draft-new', 'chapter2.vns', 'scene park:\n"Bob" "Brand new file"\n', 2),
];

function makeProject(): Project {
  return {
    id: PROJECT_ID,
    title: PROJECT_TITLE,
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: SAVED_UPDATED_AT,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    editorSettings: { autoSave: false, autoSaveDebounceMs: 1000 },
    files: studioSavedFiles.map(f => ({ ...f })),
    assets: [],
  };
}

function makeDraft(): DraftSnapshot {
  return {
    projectId: PROJECT_ID,
    files: studioDraftFiles.map(f => ({ ...f })),
    projectUpdatedAt: SAVED_UPDATED_AT + 5000,
    capturedAt: Date.UTC(2026, 11, 1, 9, 30, 0),
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject));
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated));
    }),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn().mockResolvedValue(proj),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 1024, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    deleteAssetBlob: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

function createMockDraftRepository(draft: DraftSnapshot): DraftSnapshotRepository {
  return {
    getSnapshot: vi.fn(async () => draft),
    saveSnapshot: vi.fn(async () => undefined),
    deleteSnapshot: vi.fn(async () => undefined),
  };
}

describe('DraftRecoveryModal in the Studio (AC-25)', () => {
  it('TC-29: a draft snapshot that differs from the saved project shows the changed files in the recovery modal', async () => {
    const project = makeProject();
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        draftSnapshotRepository={createMockDraftRepository(makeDraft())}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('header-project-title')).toHaveTextContent(PROJECT_TITLE);
    });
    const modal = await screen.findByTestId('modal-draft-recovery');
    const text = normalizedText(modal);

    expect(text).toMatch(/Changed files \(3\)/);
    expect(text).toMatch(/chapter1\.vns/);
    expect(text).not.toMatch(/chapter1\.vns ?\((new|deleted)\)/);
    expect(text).toMatch(/chapter2\.vns ?\(new\)/);
    expect(text).toMatch(/epilogue\.vns ?\(deleted\)/);
    expect(text).not.toContain('intro.vns');
    expectInOrder(text, ['Changed files (3)', 'chapter1.vns', 'chapter2.vns', 'epilogue.vns']);
  });
});
