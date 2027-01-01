// Shared helpers for the Project Hub tests of TASK-editor-ui-redesign Pha 9
// (hub_project_settings, project_hub_redesign, toast_events Hub part).
import { vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import type { ProjectRepository, ProjectSummary } from '../src/core/contracts/repository';

export function makeHubProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-alpha',
    title: 'Alpha',
    description: 'First story',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    files: [
      { id: 'file-main', name: 'main.vns', order: 0, version: 1, content: 'scene start {\n}\n' },
    ],
    assets: [],
    ...overrides,
  };
}

export interface FakeHubRepository extends ProjectRepository {
  /** Current stored projects, by id. */
  readonly stored: Map<string, Project>;
}

/**
 * In-memory repository. `listProjects` returns summaries in insertion order (NOT sorted), so the
 * Hub's own sort (AC-18, Q2) is observable. `coverAssetIds` sets ProjectSummary.coverAssetId.
 */
export function createFakeHubRepository(
  projects: Project[],
  coverAssetIds: Record<string, string> = {},
): FakeHubRepository {
  const stored = new Map<string, Project>();
  for (const p of projects) stored.set(p.id, structuredClone(p));
  let copySeq = 0;

  const toSummary = (p: Project): ProjectSummary => {
    const summary: ProjectSummary = {
      id: p.id,
      title: p.title,
      description: p.description,
      updatedAt: p.updatedAt ?? 0,
      canvasWidth: p.displaySettings?.width ?? 1920,
      canvasHeight: p.displaySettings?.height ?? 1080,
      orientation: p.displaySettings?.orientation ?? 'landscape',
      scriptCount: p.files?.length ?? 0,
      assetCount: p.assets?.length ?? 0,
      totalSizeBytes: 100,
    };
    const cover = coverAssetIds[p.id];
    if (cover !== undefined) summary.coverAssetId = cover;
    return summary;
  };

  return {
    stored,
    listProjects: vi.fn(async () => Array.from(stored.values()).map(toSummary)),
    getProject: vi.fn(async (id: string) => {
      const p = stored.get(id);
      return p ? structuredClone(p) : null;
    }),
    createProject: vi.fn(),
    updateProject: vi.fn(async (project: Project) => {
      stored.set(project.id, structuredClone(project));
    }),
    deleteProject: vi.fn(async (id: string) => {
      stored.delete(id);
    }),
    duplicateProject: vi.fn(async (id: string, newTitle: string) => {
      const original = stored.get(id);
      if (!original) throw new Error('missing project');
      const copy: Project = {
        ...structuredClone(original),
        id: `copy-${++copySeq}`,
        title: newTitle,
      };
      stored.set(copy.id, copy);
      return structuredClone(copy);
    }),
    getStorageUsage: vi.fn(async () => ({ usedBytes: 0, quotaBytes: 1000 })),
    getAssetBlob: vi.fn(async () => null),
    saveAssetBlob: vi.fn(async () => undefined),
    saveProjectWithAssetDeletions: vi.fn(async () => undefined),
    createProjectWithAssets: vi.fn(async () => undefined),
    saveProjectWithAssetRenames: vi.fn(async () => undefined),
  };
}

/** Opens the `⋯` menu of a project card (AC-19) and returns the menu element. */
export function openCardMenu(title: string): HTMLElement {
  // trim(): accessible names are whitespace-normalised (a blank title gives "More actions for").
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}`.trim() }));
  return screen.getByRole('menu');
}

/** Opens the card menu and clicks the item whose accessible name starts with `item`. */
export function chooseCardMenuItem(title: string, item: string): void {
  const menu = openCardMenu(title);
  const target = within(menu)
    .getAllByRole('menuitem')
    .find(el => (el.textContent ?? '').trim().startsWith(item));
  if (!target) throw new Error(`no menu item "${item}" for ${title}`);
  fireEvent.click(target);
}

/** jsdom has no URL.createObjectURL / revokeObjectURL. */
export function stubObjectUrls(): {
  createObjectURL: ReturnType<typeof vi.fn>;
  revokeObjectURL: ReturnType<typeof vi.fn>;
} {
  let seq = 0;
  const createObjectURL = vi.fn(() => `blob:cover-${++seq}`);
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  return { createObjectURL, revokeObjectURL };
}
