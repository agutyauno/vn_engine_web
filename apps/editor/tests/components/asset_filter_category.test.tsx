// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Project, AssetRef, AssetCategory, ScriptFile } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../../src/components/studio/AssetLibraryPane';
import { useEditorUIStore } from '../../src/core/stores/uiStore';
import { normalizeCategoryTab } from '../../src/core/utils/assetCategories';

/**
 * AssetRef mới (TASK-asset-identity) cộng `name`/`type` mà AssetLibraryPane hiện tại vẫn đọc để
 * hiển thị và lọc (pane được làm lại ở Pha C1).
 */
type PaneAsset = AssetRef & { name: string; type: 'image' | 'audio' };

interface LegacyPluralAssetRef extends Omit<AssetRef, 'category'> {
  category?: AssetCategory | 'backgrounds' | 'sprites';
}

function createMockProject(options?: {
  assets?: Array<AssetRef | LegacyPluralAssetRef>;
  files?: ScriptFile[];
}): Project {
  return {
    id: 'test-proj-category-filter',
    title: 'Category Filter Test Project',
    version: 1,
    ownerId: 'test-user',
    defaultLanguage: 'vi',
    files: options?.files ?? [
      {
        id: 'file-1',
        name: 'main.vns',
        content: 'scene intro {\n  "Hello world"\n}\n',
        order: 0,
        version: 1,
      },
    ],
    variables: [],
    uiScreens: [],
    customScripts: [],
    assets: (options?.assets ?? []) as AssetRef[],
  };
}

describe('Phase 2.1: Asset Category Filter Normalization & Reconciliation Prefill (RED)', () => {
  beforeEach(() => {
    useEditorUIStore.setState({
      lastAssetCategory: 'all',
      assetViewMode: 'list',
    });
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
  });

  // ========================================================================
  // Utility Tests: normalizeCategoryTab
  // ========================================================================
  describe('Utility: normalizeCategoryTab', () => {
    it('normalizes singular "background" to plural "backgrounds"', () => {
      expect(normalizeCategoryTab('background')).toBe('backgrounds');
    });

    it('keeps plural "backgrounds" as "backgrounds"', () => {
      expect(normalizeCategoryTab('backgrounds')).toBe('backgrounds');
    });

    it('normalizes singular "sprite" to plural "sprites"', () => {
      expect(normalizeCategoryTab('sprite')).toBe('sprites');
    });

    it('keeps plural "sprites" as "sprites"', () => {
      expect(normalizeCategoryTab('sprites')).toBe('sprites');
    });

    it('normalizes undefined, null, and empty string to "all"', () => {
      expect(normalizeCategoryTab(undefined)).toBe('all');
      expect(normalizeCategoryTab(null)).toBe('all');
      expect(normalizeCategoryTab('')).toBe('all');
    });

    it('preserves other valid categories (audio, bgm, sfx, voice, ui, other)', () => {
      expect(normalizeCategoryTab('audio')).toBe('audio');
      expect(normalizeCategoryTab('bgm')).toBe('bgm');
      expect(normalizeCategoryTab('sfx')).toBe('sfx');
      expect(normalizeCategoryTab('voice')).toBe('voice');
      expect(normalizeCategoryTab('ui')).toBe('ui');
      expect(normalizeCategoryTab('other')).toBe('other');
    });
  });

  // ========================================================================
  // TC-CAT-01: AssetLibraryPane displays all assets with singular category 'background'
  // ========================================================================
  describe('TC-CAT-01: Backgrounds Filter Display', () => {
    it('displays all 11 background assets with category: "background" when selecting Backgrounds tab', () => {
      const backgroundAssets: PaneAsset[] = Array.from({ length: 11 }, (_, i) => ({
        id: `bg_scene_${i + 1}`,
        name: `bg_scene_${i + 1}.png`,
        type: 'image',
        category: 'background',
        ext: 'png',
        storageUrl: `blob:bg-${i + 1}`,
        sizeBytes: 102400,
      }));

      const extraAssets: PaneAsset[] = [
        {
          id: 'bgm_theme',
          name: 'bgm_theme.mp3',
          type: 'audio',
          category: 'bgm',
          ext: 'mp3',
          storageUrl: 'blob:bgm-1',
          sizeBytes: 524288,
        },
        {
          id: 'alice.happy',
          name: 'char_alice_happy.png',
          type: 'image',
          category: 'sprite',
          ext: 'png',
          storageUrl: 'blob:alice-1',
          sizeBytes: 204800,
        },
      ];

      const project = createMockProject({
        assets: [...backgroundAssets, ...extraAssets],
      });

      render(<AssetLibraryPane project={project} />);

      // Switch to Backgrounds tab
      const bgTabButton = screen.getByTestId('tab-asset-backgrounds');
      fireEvent.click(bgTabButton);

      // Verify all 11 background assets are displayed
      for (let i = 1; i <= 11; i++) {
        expect(screen.getByText(`bg_scene_${i}.png`)).toBeInTheDocument();
      }

      // Verify audio and sprite assets are not displayed
      expect(screen.queryByText('bgm_theme.mp3')).not.toBeInTheDocument();
      expect(screen.queryByText('char_alice_happy.png')).not.toBeInTheDocument();
    });

    it('displays all background assets when lastAssetCategory was initialized with singular "background"', () => {
      const backgroundAssets: PaneAsset[] = Array.from({ length: 5 }, (_, i) => ({
        id: `bg_init_${i + 1}`,
        name: `bg_init_${i + 1}.png`,
        type: 'image',
        category: 'background',
        ext: 'png',
        storageUrl: `blob:bg-init-${i + 1}`,
        sizeBytes: 102400,
      }));

      const project = createMockProject({ assets: backgroundAssets });

      // Simulate legacy or singular value stored in uiStore
      useEditorUIStore.setState({ lastAssetCategory: 'background' });

      render(<AssetLibraryPane project={project} />);

      // The UI must normalize 'background' to 'backgrounds' and display the assets
      for (let i = 1; i <= 5; i++) {
        expect(screen.getByText(`bg_init_${i}.png`)).toBeInTheDocument();
      }

      // The select dropdown must also reflect 'backgrounds'
      const selectElement = screen.getByTestId('select-asset-category-filter') as HTMLSelectElement;
      expect(selectElement.value).toBe('backgrounds');
    });
  });
  // ========================================================================
  // uiStore Category Normalization
  // ========================================================================
  describe('uiStore: setLastAssetCategory normalization', () => {
    it('normalizes singular category inputs to canonical tab names in state', () => {
      useEditorUIStore.getState().setLastAssetCategory('background');
      expect(useEditorUIStore.getState().lastAssetCategory).toBe('backgrounds');

      useEditorUIStore.getState().setLastAssetCategory('sprite');
      expect(useEditorUIStore.getState().lastAssetCategory).toBe('sprites');

      useEditorUIStore.getState().setLastAssetCategory('bgm');
      expect(useEditorUIStore.getState().lastAssetCategory).toBe('bgm');
    });
  });
});
