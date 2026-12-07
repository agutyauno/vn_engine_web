// @vitest-environment jsdom
// TASK-asset-identity Pha C4c, TC-32 (AC-28): bộ chọn màn tiêu đề lọc theo category.
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { AssetSelectorModal } from '../src/components/studio/AssetSelectorModal';
import { AssetPickerField } from '../src/components/studio/AssetPickerField';
import { ProjectSettingsModal } from '../src/components/studio/ProjectSettingsModal';

const asset = (
  id: string,
  category: AssetRef['category'],
  ext: string,
  sizeBytes = 204800,
): AssetRef => ({
  id,
  category,
  ext,
  storageUrl: `https://cdn.example.com/${id}.${ext}`,
  sizeBytes,
});

const assets: AssetRef[] = [
  asset('bg_school', 'background', 'png'),
  asset('bg_night', 'background', 'jpg'),
  asset('logo_main', 'ui', 'png', 10240),
  asset('menu_frame', 'ui', 'png', 20480),
  asset('theme_song', 'bgm', 'mp3', 307200),
  asset('battle_theme', 'bgm', 'ogg', 409600),
  asset('door_knock', 'sfx', 'wav', 4096),
  asset('hello_voice', 'voice', 'mp3', 8192),
  asset('alice', 'sprite', 'png', 51200),
  asset('alice.happy', 'sprite', 'png', 51200),
];

const ALL_IDS = assets.map(a => a.id);

/** Danh sách id các dòng đang hiện trong AssetSelectorModal. */
const listedIds = (): string[] =>
  screen
    .queryAllByTestId(/^asset-option-/)
    .map(el => (el.getAttribute('data-testid') ?? '').replace(/^asset-option-/, ''));

const expectOnlyListed = (expected: string[]): void => {
  expect(listedIds().sort()).toEqual([...expected].sort());
  for (const id of ALL_IDS.filter(id => !expected.includes(id))) {
    expect(screen.queryByTestId(`asset-option-${id}`)).not.toBeInTheDocument();
  }
};

const renderSelector = (
  category: AssetRef['category'],
  list: AssetRef[] = assets,
): ReturnType<typeof render> =>
  render(
    <AssetSelectorModal
      isOpen={true}
      assets={list}
      category={category}
      title="Select Asset"
      onSelect={vi.fn()}
      onClose={vi.fn()}
    />,
  );

describe('TC-32: AssetSelectorModal filters by category', () => {
  it("TC-32: category 'ui' lists only ui assets", () => {
    renderSelector('ui');
    expectOnlyListed(['logo_main', 'menu_frame']);
  });

  it("TC-32: category 'background' lists only background assets", () => {
    renderSelector('background');
    expectOnlyListed(['bg_school', 'bg_night']);
  });

  it("TC-32: category 'bgm' lists only bgm assets (no sfx or voice)", () => {
    renderSelector('bgm');
    expectOnlyListed(['theme_song', 'battle_theme']);
  });

  it('TC-32: each row shows the asset id; image rows have a thumbnail, audio rows do not', () => {
    const { unmount } = renderSelector('background');
    const bgRow = screen.getByTestId('asset-option-bg_school');
    expect(bgRow).toHaveTextContent('bg_school');
    expect(bgRow.querySelector('img')).not.toBeNull();
    expect(bgRow.querySelector('img')?.getAttribute('src')).toBe(
      'https://cdn.example.com/bg_school.png',
    );
    unmount();

    renderSelector('bgm');
    const bgmRow = screen.getByTestId('asset-option-theme_song');
    expect(bgmRow).toHaveTextContent('theme_song');
    expect(bgmRow.querySelector('img')).toBeNull();
  });

  it('TC-32: search matches the id case-insensitively within the category', () => {
    renderSelector('background');
    fireEvent.change(screen.getByTestId('asset-selector-search'), {
      target: { value: 'NIGHT' },
    });
    expectOnlyListed(['bg_night']);

    // Id khác category có chứa chuỗi tìm vẫn không hiện.
    fireEvent.change(screen.getByTestId('asset-selector-search'), {
      target: { value: 'THEME' },
    });
    expect(listedIds()).toEqual([]);
    expect(screen.getByText('No matching assets')).toBeInTheDocument();
  });

  it('TC-32: does not show file sizes', () => {
    const { container, unmount } = renderSelector('background');
    expect(listedIds().length).toBeGreaterThan(0);
    expect(container.textContent).not.toMatch(/\bKB\b|\bMB\b/);
    unmount();

    const audio = renderSelector('bgm');
    expect(listedIds().length).toBeGreaterThan(0);
    expect(audio.container.textContent).not.toMatch(/\bKB\b|\bMB\b/);
  });

  it('TC-32: search input placeholder is "Search assets by ID..."', () => {
    renderSelector('ui');
    expect(screen.getByTestId('asset-selector-search')).toHaveAttribute(
      'placeholder',
      'Search assets by ID...',
    );
  });

  it('TC-32: shows "No matching assets" when no asset has the category', () => {
    const withoutSfx = assets.filter(a => a.category !== 'sfx');
    renderSelector('sfx', withoutSfx);
    expect(listedIds()).toEqual([]);
    expect(screen.getByText('No matching assets')).toBeInTheDocument();
  });
});

describe('TC-32: AssetPickerField uses the field category', () => {
  it('TC-32: shows the id (and thumbnail) of the selected asset', () => {
    render(
      <AssetPickerField
        label="Logo"
        category="ui"
        assets={assets}
        value="logo_main"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('logo_main')).toBeInTheDocument();
    expect(screen.queryByText('Missing asset')).not.toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://cdn.example.com/logo_main.png');
  });

  it('TC-32: shows "Missing asset" when value points to an asset of another category', () => {
    render(
      <AssetPickerField
        label="Logo"
        category="ui"
        assets={assets}
        value="bg_school"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Missing asset')).toBeInTheDocument();
    expect(screen.queryByText('bg_school')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('TC-32: shows "Missing asset" when value id does not exist', () => {
    render(
      <AssetPickerField
        label="Title Music"
        category="bgm"
        assets={assets}
        value="no_such_asset"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Missing asset')).toBeInTheDocument();
  });

  it('TC-32: Select opens a list of the field category and choosing calls onChange(id)', () => {
    const handleChange = vi.fn();
    render(
      <AssetPickerField
        label="Background"
        category="background"
        assets={assets}
        onChange={handleChange}
      />,
    );

    fireEvent.click(screen.getByTestId('asset-picker-select'));
    expectOnlyListed(['bg_school', 'bg_night']);

    fireEvent.click(screen.getByTestId('asset-option-bg_night'));
    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith('bg_night');
    expect(screen.queryByTestId('asset-selector-modal')).not.toBeInTheDocument();
  });
});

const createProject = (overrides?: Partial<Project>): Project => ({
  id: 'proj-tc32',
  title: 'TC32 Story',
  version: 1,
  ownerId: 'user-tc32',
  defaultLanguage: 'en',
  entryScene: 'main.vns',
  updatedAt: 1700000000000,
  assets,
  variables: [],
  uiScreens: [],
  customScripts: [],
  files: [
    {
      id: 'file-1',
      name: 'main.vns',
      content: 'scene start {\n  "Hello"\n}\n',
      order: 0,
      version: 1,
    },
  ],
  ...overrides,
});

const openBranding = (project: Project): void => {
  render(
    <ProjectSettingsModal isOpen={true} project={project} onClose={vi.fn()} onSave={vi.fn()} />,
  );
  fireEvent.click(screen.getByTestId('tab-settings-branding'));
};

const openFieldSelector = (fieldTestId: string): void => {
  fireEvent.click(within(screen.getByTestId(fieldTestId)).getByTestId('asset-picker-select'));
  expect(screen.getByTestId('asset-selector-modal')).toBeInTheDocument();
};

const closeSelector = (): void => {
  fireEvent.click(screen.getByTestId('asset-selector-close'));
  expect(screen.queryByTestId('asset-selector-modal')).not.toBeInTheDocument();
};

describe('TC-32: ProjectSettingsModal branding fields filter by category (AC-28)', () => {
  it('TC-32: Logo lists only ui, Background only background, Title Music only bgm', () => {
    openBranding(createProject());

    openFieldSelector('branding-field-logo');
    expectOnlyListed(['logo_main', 'menu_frame']);
    closeSelector();

    openFieldSelector('branding-field-background');
    expectOnlyListed(['bg_school', 'bg_night']);
    closeSelector();

    openFieldSelector('branding-field-bgm');
    expectOnlyListed(['theme_song', 'battle_theme']);
    closeSelector();
  });

  it('TC-32: background preview uses the background asset with that id', () => {
    openBranding(createProject({ titleSettings: { backgroundAssetId: 'bg_night' } }));

    const preview = screen.getByTestId('branding-title-preview');
    expect(preview.style.backgroundImage).toContain('https://cdn.example.com/bg_night.jpg');
  });

  it('TC-32: background preview ignores an id that points to a non-background asset', () => {
    openBranding(createProject({ titleSettings: { backgroundAssetId: 'logo_main' } }));

    expect(screen.getByTestId('branding-title-preview').style.backgroundImage).toBe('');
    expect(
      within(screen.getByTestId('branding-field-background')).getByText('Missing asset'),
    ).toBeInTheDocument();
  });

  it('TC-32: logo preview uses the ui asset with that id', () => {
    openBranding(createProject({ titleSettings: { logoAssetId: 'logo_main' } }));
    const logoImg = within(screen.getByTestId('branding-title-preview')).getByRole('img');
    expect(logoImg).toHaveAttribute('src', 'https://cdn.example.com/logo_main.png');
  });

  it('TC-32: logo pointing to a background asset falls back to the title text', () => {
    openBranding(
      createProject({ title: 'Wrong Logo Story', titleSettings: { logoAssetId: 'bg_school' } }),
    );

    const preview = screen.getByTestId('branding-title-preview');
    expect(within(preview).queryByRole('img')).not.toBeInTheDocument();
    expect(preview).toHaveTextContent('Wrong Logo Story');
    expect(
      within(screen.getByTestId('branding-field-logo')).getByText('Missing asset'),
    ).toBeInTheDocument();
  });
});
