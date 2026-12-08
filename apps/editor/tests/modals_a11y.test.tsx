// @vitest-environment jsdom
// TASK-editor-ui-redesign TC-27 (AC-M01..M04, AC-M07, AC-24): a11y and keyboard behaviour of the
// modals listed in AC-M. Each phase adds its modals in its own describe block.
import '@testing-library/jest-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { AssetRef } from '@vn-engine/shared-types';
import { AssetSelectorModal } from '../src/components/studio/AssetSelectorModal';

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
