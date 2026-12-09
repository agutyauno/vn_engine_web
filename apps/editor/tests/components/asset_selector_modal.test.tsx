// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AssetRef } from '@vn-engine/shared-types';
import { AssetSelectorModal } from '../../src/components/studio/AssetSelectorModal';
import { AssetPickerField } from '../../src/components/studio/AssetPickerField';

const mockAssets: AssetRef[] = [
  {
    id: 'bg_classroom',
    category: 'background',
    ext: 'png',
    storageUrl: 'https://cdn.example.com/bg_classroom.png',
    sizeBytes: 204800,
  },
  {
    id: 'street_night',
    category: 'background',
    ext: 'png',
    storageUrl: 'https://cdn.example.com/street_night.png',
    sizeBytes: 102400,
  },
  {
    id: 'bgm_main_theme',
    category: 'bgm',
    ext: 'mp3',
    storageUrl: 'https://cdn.example.com/bgm_main_theme.mp3',
    sizeBytes: 2048,
  },
  {
    id: 'logo_title',
    category: 'ui',
    ext: 'png',
    storageUrl: 'https://cdn.example.com/logo_title.png',
    sizeBytes: 51200,
  },
];

describe('Phase E1: AssetSelectorModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('TC-ASM-01: does not render modal when isOpen is false', () => {
    render(
      <AssetSelectorModal
        isOpen={false}
        assets={mockAssets}
        category="background"
        title="Select Title Asset"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('asset-selector-modal')).not.toBeInTheDocument();
  });

  it('TC-ASM-02: renders dialog with aria-modal="true" and displays title when opened', () => {
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Choose Background"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('asset-selector-modal')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Choose Background')).toBeInTheDocument();
  });

  it('TC-ASM-03: lists only assets matching category prop as buttons or options', () => {
    const isButtonOrOption = (el: HTMLElement): boolean =>
      el.tagName.toLowerCase() === 'button' || el.getAttribute('role') === 'option';

    const { rerender } = render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // category 'background': exactly 2 background items rendered
    const imgItem1 = screen.getByTestId('asset-option-bg_classroom');
    const imgItem2 = screen.getByTestId('asset-option-street_night');
    expect(imgItem1).toBeInTheDocument();
    expect(imgItem2).toBeInTheDocument();
    expect(isButtonOrOption(imgItem1)).toBe(true);
    expect(isButtonOrOption(imgItem2)).toBe(true);
    expect(screen.queryByTestId('asset-option-bgm_main_theme')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-logo_title')).not.toBeInTheDocument();

    // category 'bgm': exactly 1 bgm item rendered
    rerender(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="bgm"
        title="Select Audio"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const audioItem = screen.getByTestId('asset-option-bgm_main_theme');
    expect(audioItem).toBeInTheDocument();
    expect(isButtonOrOption(audioItem)).toBe(true);
    expect(screen.queryByTestId('asset-option-bg_classroom')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-street_night')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-logo_title')).not.toBeInTheDocument();
  });

  it('TC-ASM-04: renders thumbnail <img> for image categories and id without size for audio', () => {
    const { rerender } = render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const imgItem = screen.getByTestId('asset-option-bg_classroom');
    const imgTag = imgItem.querySelector('img');
    expect(imgTag).not.toBeNull();
    expect(imgTag?.src).toBe('https://cdn.example.com/bg_classroom.png');

    rerender(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="bgm"
        title="Select Audio"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const audioItem = screen.getByTestId('asset-option-bgm_main_theme');
    expect(audioItem.querySelector('img')).toBeNull();
    expect(audioItem).toHaveTextContent('bgm_main_theme');
    expect(audioItem.textContent).not.toMatch(/KB/);
  });

  it('TC-ASM-05: filters assets case-insensitively and shows empty state when no match', () => {
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const searchInput = screen.getByTestId('asset-selector-search');
    expect(searchInput).toBeInTheDocument();

    // Type 'BG' -> matches id 'bg_classroom', excludes 'street_night'
    fireEvent.change(searchInput, { target: { value: 'BG' } });
    expect(screen.getByTestId('asset-option-bg_classroom')).toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-street_night')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-selector-empty')).not.toBeInTheDocument();

    // Type non-matching query -> displays asset-selector-empty
    fireEvent.change(searchInput, { target: { value: 'not_found_query_xyz' } });
    expect(screen.queryByTestId('asset-option-bg_classroom')).not.toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-street_night')).not.toBeInTheDocument();
    expect(screen.getByTestId('asset-selector-empty')).toBeInTheDocument();
  });

  it('TC-ASM-06: shows asset-selector-empty initially when asset list has no matching assets', () => {
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={[]}
        category="background"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('asset-selector-empty')).toBeInTheDocument();
  });

  it('TC-ASM-07: calls onSelect with full AssetRef object when an item is clicked', () => {
    const handleSelect = vi.fn();
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Image"
        onSelect={handleSelect}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('asset-option-bg_classroom'));
    expect(handleSelect).toHaveBeenCalledTimes(1);
    expect(handleSelect).toHaveBeenCalledWith(mockAssets[0]);
  });

  it('TC-ASM-08: marks item matching selectedId with aria-selected="true" and others "false"', () => {
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        selectedId="bg_classroom"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('asset-option-bg_classroom')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByTestId('asset-option-street_night')).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('TC-ASM-09: handles modal close via button, Escape key, and backdrop click', () => {
    const handleClose = vi.fn();
    render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Image"
        onSelect={vi.fn()}
        onClose={handleClose}
      />,
    );

    // 1. Close button with aria-label
    const closeBtn = screen.getByTestId('asset-selector-close');
    expect(closeBtn).toHaveAttribute('aria-label');
    expect(closeBtn.getAttribute('aria-label')).toBeTruthy();
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);

    // 2. Escape key
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(handleClose).toHaveBeenCalledTimes(2);

    // 3. Backdrop click does NOT close (TASK-editor-ui-redesign AC-M: "Bấm nền mờ ngoài modal
    //    không đóng modal nào"; replaces the old backdrop-closes expectation).
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.parentElement as HTMLElement;
    fireEvent.click(backdrop);
    expect(handleClose).toHaveBeenCalledTimes(2);

    // 4. Content click inside dialog does NOT trigger onClose
    const searchInput = screen.getByTestId('asset-selector-search');
    fireEvent.click(searchInput);
    expect(handleClose).toHaveBeenCalledTimes(2);

    fireEvent.click(dialog);
    expect(handleClose).toHaveBeenCalledTimes(2);
  });
});

describe('Phase E1: AssetPickerField Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('TC-APF-01: renders the field label', () => {
    render(
      <AssetPickerField
        label="Title Background"
        category="background"
        assets={mockAssets}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Title Background')).toBeInTheDocument();
  });

  it('TC-APF-02: displays "None" and no clear button when value is undefined', () => {
    render(
      <AssetPickerField
        label="Background"
        category="background"
        assets={mockAssets}
        value={undefined}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.queryByTestId('asset-picker-clear')).not.toBeInTheDocument();
  });

  it('TC-APF-03: displays thumbnail and id for image asset, with working Clear button', () => {
    const handleChange = vi.fn();
    render(
      <AssetPickerField
        label="Logo"
        category="ui"
        assets={mockAssets}
        value="logo_title"
        onChange={handleChange}
      />,
    );

    expect(screen.getByText('logo_title')).toBeInTheDocument();
    const img = screen.getByRole('img');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/logo_title.png');

    const clearBtn = screen.getByTestId('asset-picker-clear');
    expect(clearBtn).toBeInTheDocument();
    expect(clearBtn).toHaveAttribute('aria-label');
    expect(clearBtn.getAttribute('aria-label')).toBeTruthy();

    fireEvent.click(clearBtn);
    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith(undefined);
  });

  it('TC-APF-04: displays "Missing asset" and Clear button when value does not exist', () => {
    const handleChange = vi.fn();
    render(
      <AssetPickerField
        label="Background"
        category="background"
        assets={mockAssets}
        value="missing-asset-id"
        onChange={handleChange}
      />,
    );

    expect(screen.getByText('Missing asset')).toBeInTheDocument();
    const clearBtn = screen.getByTestId('asset-picker-clear');
    expect(clearBtn).toBeInTheDocument();

    fireEvent.click(clearBtn);
    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith(undefined);
  });

  it('TC-APF-05: opens AssetSelectorModal via select button and updates value on selection', () => {
    const handleChange = vi.fn();
    render(
      <AssetPickerField
        label="Background"
        category="background"
        assets={mockAssets}
        value={undefined}
        onChange={handleChange}
      />,
    );

    expect(screen.queryByTestId('asset-selector-modal')).not.toBeInTheDocument();

    const selectBtn = screen.getByTestId('asset-picker-select');
    fireEvent.click(selectBtn);

    // Modal opens with category="background"
    expect(screen.getByTestId('asset-selector-modal')).toBeInTheDocument();
    expect(screen.getByTestId('asset-option-bg_classroom')).toBeInTheDocument();
    expect(screen.getByTestId('asset-option-street_night')).toBeInTheDocument();
    expect(screen.queryByTestId('asset-option-bgm_main_theme')).not.toBeInTheDocument();

    // Select bg_classroom
    fireEvent.click(screen.getByTestId('asset-option-bg_classroom'));

    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith('bg_classroom');
    expect(screen.queryByTestId('asset-selector-modal')).not.toBeInTheDocument();
  });
});

describe('Phase E1: Iconography & Emoji Hygiene Standards', () => {
  it('TC-HYGIENE-01: contains no emojis in rendered textContent and no inline <svg in sources', () => {
    const { container: modalContainer } = render(
      <AssetSelectorModal
        isOpen={true}
        assets={mockAssets}
        category="background"
        title="Select Asset"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const { container: fieldContainer } = render(
      <AssetPickerField
        label="Background"
        category="background"
        assets={mockAssets}
        value="bg_classroom"
        onChange={vi.fn()}
      />,
    );

    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(modalContainer.textContent).not.toMatch(emojiRegex);
    expect(fieldContainer.textContent).not.toMatch(emojiRegex);

    const modalPath = resolve(__dirname, '../../src/components/studio/AssetSelectorModal.tsx');
    const fieldPath = resolve(__dirname, '../../src/components/studio/AssetPickerField.tsx');

    const modalSource = readFileSync(modalPath, 'utf8');
    const fieldSource = readFileSync(fieldPath, 'utf8');

    expect(modalSource).not.toMatch(/<svg/i);
    expect(fieldSource).not.toMatch(/<svg/i);
  });
});
