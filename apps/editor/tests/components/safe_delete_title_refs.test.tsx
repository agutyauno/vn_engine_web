// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { Project, AssetRef } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';
import type { ProjectRepository } from '../../src/core/contracts/repository';
import type { AssetUsageIndex } from '../../src/core/services/assetUsage';
import { SafeDeleteModal } from '../../src/components/studio/SafeDeleteModal';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { setupTestStore } from '../testStoreHelpers';
import {
  getTitleAssetRoles,
  removeAssetFromTitleSettings,
  type TitleAssetRole,
} from '../../src/core/utils/titleSettings';

const logoAsset: AssetRef = {
  id: 'img_logo',
  ext: 'png',
  category: 'ui',
  storageUrl: 'blob:logo',
  sizeBytes: 10240,
};

const bgAsset: AssetRef = {
  id: 'img_bg',
  ext: 'png',
  category: 'background',
  storageUrl: 'blob:bg',
  sizeBytes: 204800,
};

const bgmAsset: AssetRef = {
  id: 'aud_theme',
  ext: 'mp3',
  category: 'bgm',
  storageUrl: 'blob:theme',
  sizeBytes: 307200,
};

const scriptAndLogoAsset: AssetRef = {
  id: 'img_script_and_logo',
  ext: 'png',
  category: 'background',
  storageUrl: 'blob:script-logo',
  sizeBytes: 10240,
};

const otherAsset: AssetRef = {
  id: 'other_asset',
  ext: 'png',
  category: 'ui',
  storageUrl: 'blob:unrelated',
  sizeBytes: 5120,
};

const mockAssets: AssetRef[] = [logoAsset, bgAsset, bgmAsset, scriptAndLogoAsset, otherAsset];

function createTestProject(overrides?: Partial<Project>): Project {
  const base: Project = {
    id: 'proj-test-title-refs',
    title: 'Title Refs Test Project',
    description: 'Test project for safe delete title references',
    version: 1,
    ownerId: 'user-tester',
    defaultLanguage: 'vi',
    entryScene: 'main.vns',
    updatedAt: 1700000000000,
    assets: mockAssets,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    gameplaySettings: {
      unmetChoiceDisplay: 'hidden',
      textSpeed: 30,
      autoForwardDelay: 2,
      defaultVolumes: {
        master: 100,
        bgm: 80,
        sfx: 100,
        voice: 100,
      },
    },
    editorSettings: {
      autoSave: true,
      autoSaveDebounceMs: 1000,
    },
    files: [
      {
        id: 'file-1',
        name: 'main.vns',
        content: 'scene "script_and_logo.png"\n"Narrator" "Hello"\n',
        order: 0,
        version: 1,
      },
    ],
  };

  return { ...base, ...overrides };
}

function createMockRepository(): ProjectRepository {
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi.fn().mockResolvedValue(null),
    createProject: vi.fn(),
    updateProject: vi.fn().mockResolvedValue(undefined),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn(),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(new Blob(['test'], { type: 'image/png' })),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Phase E3: SafeDelete Title References Warning & Store Cleanup (TDD RED)', () => {
  describe('Part A: titleSettings utility functions', () => {
    describe('getTitleAssetRoles', () => {
      it('returns empty array when project has no titleSettings', () => {
        const project = createTestProject({ titleSettings: undefined });
        const roles: TitleAssetRole[] = getTitleAssetRoles(project, 'img_logo');
        expect(roles).toEqual([]);
      });

      it('returns empty array when asset is not referenced in titleSettings', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'img_logo',
            backgroundAssetId: 'img_bg',
          },
        });
        const roles = getTitleAssetRoles(project, 'other_asset');
        expect(roles).toEqual([]);
      });

      it("returns ['logo'] when asset is only logo", () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'img_logo',
          },
        });
        const roles = getTitleAssetRoles(project, 'img_logo');
        expect(roles).toEqual(['logo']);
      });

      it("returns ['background'] when asset is only background", () => {
        const project = createTestProject({
          titleSettings: {
            backgroundAssetId: 'img_bg',
          },
        });
        const roles = getTitleAssetRoles(project, 'img_bg');
        expect(roles).toEqual(['background']);
      });

      it("returns ['bgm'] when asset is only bgm", () => {
        const project = createTestProject({
          titleSettings: {
            bgmAssetId: 'aud_theme',
          },
        });
        const roles = getTitleAssetRoles(project, 'aud_theme');
        expect(roles).toEqual(['bgm']);
      });

      it("returns ['logo', 'background'] when asset is used as both logo and background in order", () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'shared_asset',
            backgroundAssetId: 'shared_asset',
            bgmAssetId: 'aud_theme',
          },
        });
        const roles = getTitleAssetRoles(project, 'shared_asset');
        expect(roles).toEqual(['logo', 'background']);
      });

      it("returns ['logo', 'background', 'bgm'] in strict order when asset is used in all three roles", () => {
        const project = createTestProject({
          titleSettings: {
            backgroundAssetId: 'all_role_asset',
            bgmAssetId: 'all_role_asset',
            logoAssetId: 'all_role_asset',
          },
        });
        const roles = getTitleAssetRoles(project, 'all_role_asset');
        expect(roles).toEqual(['logo', 'background', 'bgm']);
      });
    });

    describe('removeAssetFromTitleSettings', () => {
      it('does not mutate the original project object (immutability check)', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'img_logo',
            backgroundAssetId: 'img_bg',
            bgmAssetId: 'aud_theme',
          },
        });
        const originalClone = structuredClone(project);

        const result = removeAssetFromTitleSettings(project, 'img_logo');

        expect(project).toEqual(originalClone);
        expect(result).not.toBe(project);
      });

      it('removes asset from logo and background leaving only bgmAssetId when asset holds both roles', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'shared_asset',
            backgroundAssetId: 'shared_asset',
            bgmAssetId: 'aud_theme',
          },
        });

        const result = removeAssetFromTitleSettings(project, 'shared_asset');

        expect(result.titleSettings).toEqual({
          bgmAssetId: 'aud_theme',
        });
      });

      it('completely drops titleSettings key when asset holds all roles', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'all_role_asset',
            backgroundAssetId: 'all_role_asset',
            bgmAssetId: 'all_role_asset',
          },
        });

        const result = removeAssetFromTitleSettings(project, 'all_role_asset');

        expect(result.titleSettings).toBeUndefined();
        expect(result).not.toHaveProperty('titleSettings');
      });

      it('completely drops titleSettings key when the only referenced role is removed', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'img_logo',
          },
        });

        const result = removeAssetFromTitleSettings(project, 'img_logo');

        expect(result.titleSettings).toBeUndefined();
        expect(result).not.toHaveProperty('titleSettings');
      });

      it('returns project with titleSettings deep-equal to original when asset is not referenced', () => {
        const project = createTestProject({
          titleSettings: {
            logoAssetId: 'img_logo',
            bgmAssetId: 'aud_theme',
          },
        });

        const result = removeAssetFromTitleSettings(project, 'unreferenced_asset');

        expect(result.titleSettings).toEqual(project.titleSettings);
      });

      it('returns project with undefined titleSettings when original project has no titleSettings', () => {
        const project = createTestProject({
          titleSettings: undefined,
        });

        const result = removeAssetFromTitleSettings(project, 'any_asset');

        expect(result.titleSettings).toBeUndefined();
      });
    });
  });

  // Các test khác của SafeDeleteModal nằm ở tests/safe_delete_modal.test.tsx (TC-29).
  describe('Part B: SafeDeleteModal for a whole sprite (TASK-safe-asset-delete, AC-10)', () => {
    const variantIds = ['alice', 'alice.happy', 'alice.sad'];

    function spriteRef(assetId: string, line: number): AssetReference {
      return { assetId, kind: 'sprite', loc: { fileId: 'file-1', line, col: 6 } };
    }

    function makeUsage(): AssetUsageIndex {
      const resolvedById = new Map<string, AssetReference[]>([
        ['alice', [spriteRef('alice', 1)]],
        ['alice.happy', [spriteRef('alice.happy', 2), spriteRef('alice.happy', 3)]],
      ]);
      return {
        exactById: new Map(resolvedById),
        resolvedById,
        bySprite: new Map(),
        unused: new Set(['alice.sad']),
      };
    }

    function renderSpriteModal(assetUsage: AssetUsageIndex | null) {
      const onConfirmDelete = vi.fn();
      const assets = variantIds.map((id): AssetRef => ({
        id,
        ext: 'png',
        category: 'sprite',
        storageUrl: `blob:${id}`,
        sizeBytes: 1000,
      }));
      render(
        <SafeDeleteModal
          target={{ mode: 'sprite', sprite: 'alice' }}
          project={createTestProject({ assets })}
          assetUsage={assetUsage}
          onConfirmDelete={onConfirmDelete}
          onJumpToReference={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      return { dialog: screen.getByTestId('safe-delete-modal'), onConfirmDelete };
    }

    it('TC-14: before the script check finishes, says so, shows no reference counts and offers "Delete Anyway"', () => {
      const { dialog, onConfirmDelete } = renderSpriteModal(null);

      expect(
        within(dialog).getByText('Waiting for the script check to finish.'),
      ).toBeInTheDocument();
      for (const id of variantIds) {
        expect(within(dialog).getByText(id, { exact: true })).toBeInTheDocument();
      }
      expect(dialog).not.toHaveTextContent(/reference/i);

      const confirm = within(dialog).getByRole('button', { name: 'Delete Anyway' });
      fireEvent.click(confirm);
      expect(onConfirmDelete).toHaveBeenCalledTimes(1);
      expect(onConfirmDelete).toHaveBeenCalledWith({ mode: 'sprite', sprite: 'alice' });
    });

    it('TC-14: once the script check is done, shows the count of each variant and offers "Delete Sprite"', () => {
      const { dialog } = renderSpriteModal(makeUsage());

      const expected = {
        alice: '1 reference',
        'alice.happy': '2 references',
        'alice.sad': '0 references',
      };
      for (const [id, label] of Object.entries(expected)) {
        const row = within(dialog).getByText(id, { exact: true }).parentElement;
        expect(row?.textContent).toBe(`${id}${label}`);
      }
      expect(within(dialog).getByRole('button', { name: 'Delete Sprite' })).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(/waiting for the script check/i);
    });
  });

  describe('Part C: useProjectStore.deleteAsset integration with titleSettings', () => {
    let mockRepo: ProjectRepository;

    beforeEach(() => {
      mockRepo = createMockRepository();
      setupTestStore();
    });

    it('removes asset reference from titleSettings when deleted asset is referenced as logo', async () => {
      const project = createTestProject({
        titleSettings: {
          logoAssetId: 'img_logo',
          bgmAssetId: 'aud_theme',
        },
      });
      useProjectStore.getState().initProject(project, mockRepo);

      await useProjectStore.getState().deleteAsset('img_logo');

      const state = useProjectStore.getState();
      expect(state.project?.assets.some(a => a.id === 'img_logo')).toBe(false);
      expect(state.project?.titleSettings).toEqual({
        bgmAssetId: 'aud_theme',
      });
      // Xoá và lưu cùng lúc nên không còn gì chưa lưu
      expect(state.isDirty).toBe(false);
    });

    it('preserves titleSettings when deleting an unrelated asset not referenced in titleSettings', async () => {
      const project = createTestProject({
        titleSettings: {
          logoAssetId: 'img_logo',
          bgmAssetId: 'aud_theme',
        },
      });
      useProjectStore.getState().initProject(project, mockRepo);

      await useProjectStore.getState().deleteAsset('other_asset');

      const state = useProjectStore.getState();
      expect(state.project?.assets.some(a => a.id === 'other_asset')).toBe(false);
      expect(state.project?.titleSettings).toEqual({
        logoAssetId: 'img_logo',
        bgmAssetId: 'aud_theme',
      });
    });

    it('removes entire titleSettings property when the last referenced title asset is deleted', async () => {
      const project = createTestProject({
        titleSettings: {
          bgmAssetId: 'aud_theme',
        },
      });
      useProjectStore.getState().initProject(project, mockRepo);

      await useProjectStore.getState().deleteAsset('aud_theme');

      const state = useProjectStore.getState();
      expect(state.project?.assets.some(a => a.id === 'aud_theme')).toBe(false);
      expect(state.project?.titleSettings).toBeUndefined();
    });

    it('removes multiple roles if the deleted asset was used in multiple title slots', async () => {
      const project = createTestProject({
        titleSettings: {
          logoAssetId: 'img_logo',
          backgroundAssetId: 'img_logo',
          bgmAssetId: 'aud_theme',
        },
      });
      useProjectStore.getState().initProject(project, mockRepo);

      await useProjectStore.getState().deleteAsset('img_logo');

      const state = useProjectStore.getState();
      expect(state.project?.assets.some(a => a.id === 'img_logo')).toBe(false);
      expect(state.project?.titleSettings).toEqual({
        bgmAssetId: 'aud_theme',
      });
    });

    it('handles asset deletion safely when project has no titleSettings defined', async () => {
      const project = createTestProject({
        titleSettings: undefined,
      });
      useProjectStore.getState().initProject(project, mockRepo);

      await useProjectStore.getState().deleteAsset('other_asset');

      const state = useProjectStore.getState();
      expect(state.project?.assets.some(a => a.id === 'other_asset')).toBe(false);
      expect(state.project?.titleSettings).toBeUndefined();
    });
  });
});
