// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Project, AssetRef } from '@vn-engine/shared-types';
import { AssetLibraryPane } from '../src/components/studio/AssetLibraryPane';

const mockAssets: AssetRef[] = [
  {
    id: 'ast-bg-school',
    name: 'bg_school.png',
    type: 'image',
    category: 'background',
    storageUrl: 'blob:bg-school',
    sizeBytes: 1024,
  },
  {
    id: 'ast-char-alice',
    name: 'alice_smile.png',
    type: 'image',
    category: 'sprite',
    storageUrl: 'blob:alice-smile',
    sizeBytes: 2048,
  },
  {
    id: 'ast-bgm-daily',
    name: 'daily_life.mp3',
    type: 'audio',
    category: 'bgm',
    storageUrl: 'blob:daily-life',
    sizeBytes: 4096,
  },
  {
    id: 'ast-sfx-bell',
    name: 'school_bell.wav',
    type: 'audio',
    category: 'sfx',
    storageUrl: 'blob:school-bell',
    sizeBytes: 512,
  },
];

const mockProject: Project = {
  id: 'test-dropdown-proj',
  title: 'Test Dropdown VN',
  version: 1,
  ownerId: 'owner-1',
  defaultLanguage: 'vi',
  files: [],
  variables: [],
  assets: mockAssets,
  uiScreens: [],
  customScripts: [],
};

describe('AssetLibraryPane: Category Dropdown & Direct Modal Creation', () => {
  it('TC-ASSET-DROP-01: renders category dropdown with all options', () => {
    render(
      <AssetLibraryPane
        project={mockProject}
        onAddAsset={vi.fn()}
        onReplaceAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
      />,
    );

    const categorySelect = screen.getByTestId('select-asset-category-filter');
    expect(categorySelect).toBeInTheDocument();
    expect(categorySelect.tagName.toLowerCase()).toBe('select');

    // Verify key option values exist
    const options = Array.from((categorySelect as HTMLSelectElement).options).map(o => o.value);
    expect(options).toContain('all');
    expect(options).toContain('backgrounds');
    expect(options).toContain('sprites');
    expect(options).toContain('bgm');
    expect(options).toContain('sfx');
    expect(options).toContain('voice');
    expect(options).toContain('ui');
    expect(options).toContain('other');
  });

  it('TC-ASSET-DROP-02: changing category dropdown filters the asset list', () => {
    render(
      <AssetLibraryPane
        project={mockProject}
        onAddAsset={vi.fn()}
        onReplaceAsset={vi.fn()}
        onDeleteAsset={vi.fn()}
      />,
    );

    const categorySelect = screen.getByTestId('select-asset-category-filter');

    // Switch to BGM
    fireEvent.change(categorySelect, { target: { value: 'bgm' } });

    expect(screen.getByText('daily_life.mp3')).toBeInTheDocument();
    expect(screen.queryByText('bg_school.png')).not.toBeInTheDocument();
    expect(screen.queryByText('alice_smile.png')).not.toBeInTheDocument();
    expect(screen.queryByText('school_bell.wav')).not.toBeInTheDocument();
  });
  // TC-ASSET-MODAL-01/02 (Add mở thẳng CreateAssetModal) đã bỏ: AC-19 thay bằng bảng duyệt nhập,
  // phủ bởi TC-23 trong asset_import_dialog.test.tsx.
});
