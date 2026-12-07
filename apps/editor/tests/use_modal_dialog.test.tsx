// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React, { useRef } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { useModalDialog, type UseModalDialogOptions } from '../src/hooks/useModalDialog';
import { isAnyModalOpen } from '../src/hooks/useKeyboardShortcuts';
import { Modal } from '../src/components/common/Modal';

// Spec: docs/tasks/TASK-editor-ui-redesign.md (AC-M01..M07, AC-24; TC-25, TC-26)
// TC-25 reuses TC-01..TC-06 of docs/tasks/TASK-modal-focus-and-shortcuts.md (contract 4.1).

interface TestDialogProps {
  isOpen: boolean;
  onClose?: () => void;
  canClose?: boolean;
  initialFocus?: UseModalDialogOptions['initialFocus'];
  label?: string;
  testId?: string;
  children?: React.ReactNode;
}

function TestDialog({
  isOpen,
  onClose,
  canClose,
  initialFocus,
  label = 'Test dialog',
  testId = 'test-dialog',
  children,
}: TestDialogProps) {
  const ref = useModalDialog<HTMLDivElement>({ isOpen, onClose, canClose, initialFocus });
  if (!isOpen) return null;
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

function ThreeButtons() {
  return (
    <>
      <button type="button">First</button>
      <button type="button">Second</button>
      <button type="button">Third</button>
    </>
  );
}

function RefFocusDialog({ isOpen }: { isOpen: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <TestDialog isOpen={isOpen} initialFocus={inputRef}>
      <button type="button">First</button>
      <input aria-label="Name" ref={inputRef} />
      <button type="button">Last</button>
    </TestDialog>
  );
}

function WithOutside({
  isOpen,
  onClose,
  withInputFocus = false,
}: {
  isOpen: boolean;
  onClose?: () => void;
  withInputFocus?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button">Outside</button>
      <TestDialog
        isOpen={isOpen}
        onClose={onClose}
        initialFocus={withInputFocus ? inputRef : undefined}
      >
        <button type="button">First</button>
        <input aria-label="Name" ref={inputRef} />
        <button type="button">Last</button>
      </TestDialog>
    </>
  );
}

function getButton(name: string, container?: HTMLElement): HTMLElement {
  return container
    ? within(container).getByRole('button', { name, hidden: true })
    : screen.getByRole('button', { name, hidden: true });
}

function pressTab(shift = false): boolean {
  const target = document.activeElement ?? document.body;
  return fireEvent.keyDown(target, { key: 'Tab', code: 'Tab', shiftKey: shift });
}

function pressEscape(): boolean {
  const target = document.activeElement ?? document.body;
  return fireEvent.keyDown(target, { key: 'Escape', code: 'Escape' });
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('TC-25: useModalDialog (TASK-modal-focus-and-shortcuts TC-01..TC-06)', () => {
  // ---------- TC-01: focus on open ----------
  it('TC-25 (MF TC-01): focuses the first focusable element by default', () => {
    render(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    expect(document.activeElement).toBe(getButton('First'));
  });

  it('TC-25 (MF TC-01): focuses the ref element when initialFocus is a ref', () => {
    render(<RefFocusDialog isOpen />);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
  });

  it("TC-25 (MF TC-01): focuses the dialog itself when initialFocus is 'dialog'", () => {
    render(
      <TestDialog isOpen initialFocus="dialog">
        <ThreeButtons />
      </TestDialog>,
    );
    expect(document.activeElement).toBe(screen.getByTestId('test-dialog'));
  });

  it('TC-25 (MF TC-01): focuses the dialog when it has no focusable element', () => {
    render(
      <TestDialog isOpen>
        <p>Nothing to click</p>
      </TestDialog>,
    );
    expect(document.activeElement).toBe(screen.getByTestId('test-dialog'));
  });

  it('TC-25 (MF TC-01): focuses the first button once isOpen switches from false to true', () => {
    const { rerender } = render(
      <TestDialog isOpen={false}>
        <ThreeButtons />
      </TestDialog>,
    );
    rerender(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    expect(document.activeElement).toBe(getButton('First'));
  });

  // ---------- TC-02: Tab trap ----------
  it('TC-25 (MF TC-02): Tab on the last button wraps to the first, Shift+Tab on the first wraps to the last', () => {
    render(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    getButton('Third').focus();
    const tabNotPrevented = pressTab();
    expect(tabNotPrevented).toBe(false);
    expect(document.activeElement).toBe(getButton('First'));

    const shiftTabNotPrevented = pressTab(true);
    expect(shiftTabNotPrevented).toBe(false);
    expect(document.activeElement).toBe(getButton('Third'));
  });

  it('TC-25 (MF TC-02): skips disabled, hidden, aria-hidden and display:none elements', () => {
    render(
      <TestDialog isOpen>
        <button type="button" disabled>
          Disabled before
        </button>
        <button type="button" hidden>
          Hidden before
        </button>
        <div aria-hidden="true">
          <button type="button">Aria hidden before</button>
        </div>
        <button type="button" style={{ display: 'none' }}>
          Display none before
        </button>
        <button type="button">First</button>
        <button type="button">Middle</button>
        <button type="button">Last</button>
        <button type="button" disabled>
          Disabled after
        </button>
        <button type="button" hidden>
          Hidden after
        </button>
        <div aria-hidden="true">
          <button type="button">Aria hidden after</button>
        </div>
        <button type="button" style={{ display: 'none' }}>
          Display none after
        </button>
      </TestDialog>,
    );

    // Initial focus also skips the invisible elements placed before "First".
    expect(document.activeElement).toBe(getButton('First'));

    getButton('Last').focus();
    pressTab();
    expect(document.activeElement).toBe(getButton('First'));

    pressTab(true);
    expect(document.activeElement).toBe(getButton('Last'));
  });

  it('TC-25 (MF TC-02): focus outside the modal: Tab goes to the first button, Shift+Tab to the last', () => {
    render(
      <>
        <button type="button">Outside</button>
        <TestDialog isOpen>
          <ThreeButtons />
        </TestDialog>
      </>,
    );
    getButton('Outside').focus();
    pressTab();
    expect(document.activeElement).toBe(getButton('First'));

    getButton('Outside').focus();
    pressTab(true);
    expect(document.activeElement).toBe(getButton('Third'));
  });

  it('TC-25 (MF TC-02): focus on the dialog itself: Tab goes to the first button, Shift+Tab to the last', () => {
    render(
      <TestDialog isOpen initialFocus="dialog">
        <ThreeButtons />
      </TestDialog>,
    );
    const dialog = screen.getByTestId('test-dialog');
    expect(document.activeElement).toBe(dialog);
    pressTab();
    expect(document.activeElement).toBe(getButton('First'));

    dialog.focus();
    pressTab(true);
    expect(document.activeElement).toBe(getButton('Third'));
  });

  it('TC-25 (MF TC-02): modal without focusable elements: Tab and Shift+Tab are prevented and focus stays on the dialog', () => {
    render(
      <>
        <button type="button">Outside</button>
        <TestDialog isOpen>
          <p>Nothing to click</p>
        </TestDialog>
      </>,
    );
    const dialog = screen.getByTestId('test-dialog');
    expect(document.activeElement).toBe(dialog);

    expect(pressTab()).toBe(false);
    expect(document.activeElement).toBe(dialog);

    expect(pressTab(true)).toBe(false);
    expect(document.activeElement).toBe(dialog);
  });

  // ---------- TC-03: return focus ----------
  it('TC-25 (MF TC-03): closing the modal returns focus to the outside element focused before opening', () => {
    const { rerender } = render(<WithOutside isOpen={false} />);
    getButton('Outside').focus();
    rerender(<WithOutside isOpen />);
    expect(document.activeElement).toBe(getButton('First'));

    rerender(<WithOutside isOpen={false} />);
    expect(document.activeElement).toBe(getButton('Outside'));
  });

  it('TC-25 (MF TC-03): a modal whose input is focused on open still returns focus to the outside element', () => {
    const { rerender } = render(<WithOutside isOpen={false} withInputFocus />);
    getButton('Outside').focus();
    rerender(<WithOutside isOpen withInputFocus />);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));

    rerender(<WithOutside isOpen={false} withInputFocus />);
    expect(document.activeElement).toBe(getButton('Outside'));
  });

  it('TC-25 (MF TC-03): does not throw when the outside element was removed from the DOM', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Detached outside';
    document.body.appendChild(outside);
    outside.focus();

    const { rerender } = render(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    expect(document.activeElement).toBe(getButton('First'));
    outside.remove();

    expect(() =>
      rerender(
        <TestDialog isOpen={false}>
          <ThreeButtons />
        </TestDialog>,
      ),
    ).not.toThrow();
    expect(outside.isConnected).toBe(false);
  });

  it('TC-25 (MF TC-03): unmounting while still open returns focus, and a later modal still receives Tab and Escape', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    document.body.appendChild(outside);
    outside.focus();

    const first = render(
      <TestDialog isOpen testId="dialog-one">
        <ThreeButtons />
      </TestDialog>,
    );
    expect(document.activeElement).toBe(getButton('First'));
    first.unmount();
    expect(document.activeElement).toBe(outside);

    const onCloseTwo = vi.fn();
    render(
      <TestDialog isOpen onClose={onCloseTwo} testId="dialog-two">
        <button type="button">Alpha</button>
        <button type="button">Omega</button>
      </TestDialog>,
    );
    expect(document.activeElement).toBe(getButton('Alpha'));
    getButton('Omega').focus();
    pressTab();
    expect(document.activeElement).toBe(getButton('Alpha'));

    pressEscape();
    expect(onCloseTwo).toHaveBeenCalledTimes(1);
  });

  // ---------- TC-04: Escape ----------
  it('TC-25 (MF TC-04): Escape calls onClose exactly once', () => {
    const onClose = vi.fn();
    render(
      <TestDialog isOpen onClose={onClose}>
        <ThreeButtons />
      </TestDialog>,
    );
    const notPrevented = pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('TC-25 (MF TC-04): Escape does not call onClose when canClose is false', () => {
    const onClose = vi.fn();
    render(
      <TestDialog isOpen onClose={onClose} canClose={false}>
        <ThreeButtons />
      </TestDialog>,
    );
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-25 (MF TC-04): Escape without onClose does nothing and does not throw', () => {
    render(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    expect(() => pressEscape()).not.toThrow();
    expect(screen.getByTestId('test-dialog')).toBeInTheDocument();
  });

  // ---------- TC-05: nested modals ----------
  it('TC-25 (MF TC-05): with two nested modals only the top one handles Escape and Tab; closing it returns focus into the lower one', () => {
    const onCloseA = vi.fn();
    const onCloseB = vi.fn();

    function Nested({ bOpen }: { bOpen: boolean }) {
      return (
        <>
          <TestDialog isOpen onClose={onCloseA} label="Dialog A" testId="dialog-a">
            <button type="button">A first</button>
            <button type="button">Open B</button>
            <button type="button">A last</button>
          </TestDialog>
          <TestDialog isOpen={bOpen} onClose={onCloseB} label="Dialog B" testId="dialog-b">
            <button type="button">B first</button>
            <button type="button">B last</button>
          </TestDialog>
        </>
      );
    }

    const { rerender } = render(<Nested bOpen={false} />);
    getButton('Open B').focus();
    rerender(<Nested bOpen />);
    expect(document.activeElement).toBe(getButton('B first'));

    pressEscape();
    expect(onCloseB).toHaveBeenCalledTimes(1);
    expect(onCloseA).not.toHaveBeenCalled();

    getButton('B last').focus();
    pressTab();
    expect(document.activeElement).toBe(getButton('B first'));
    pressTab(true);
    expect(document.activeElement).toBe(getButton('B last'));

    rerender(<Nested bOpen={false} />);
    expect(document.activeElement).toBe(getButton('Open B'));

    getButton('A last').focus();
    pressTab();
    expect(document.activeElement).toBe(getButton('A first'));

    pressEscape();
    expect(onCloseA).toHaveBeenCalledTimes(1);
    expect(onCloseB).toHaveBeenCalledTimes(1);
  });

  // ---------- TC-06: isAnyModalOpen ----------
  it('TC-25 (MF TC-06): isAnyModalOpen is false without a modal and true with an aria-modal element', () => {
    expect(isAnyModalOpen()).toBe(false);
    render(
      <TestDialog isOpen>
        <ThreeButtons />
      </TestDialog>,
    );
    expect(isAnyModalOpen()).toBe(true);
    cleanup();
    expect(isAnyModalOpen()).toBe(false);
  });
});

describe('TC-26: Modal frame', () => {
  it('TC-26: renders role="dialog", aria-modal="true" and aria-labelledby pointing at the title', () => {
    render(
      <Modal isOpen title="Project Settings" onClose={() => {}}>
        <p>Body</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelId = dialog.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    const title = document.getElementById(labelId ?? '');
    expect(title).not.toBeNull();
    expect(title).toHaveTextContent('Project Settings');
    expect(dialog).toContainElement(title);
    expect(within(dialog).getByText('Body')).toBeInTheDocument();
  });

  it('TC-26: the "Close" button calls onClose', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen title="Project Settings" onClose={onClose}>
        <p>Body</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-26: without onClose there is no "Close" button and Escape does nothing', () => {
    render(
      <Modal isOpen title="Recover draft?">
        <button type="button">Restore</button>
      </Modal>,
    );
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(() => pressEscape()).not.toThrow();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('TC-26: clicking the backdrop does not call onClose', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen title="Project Settings" onClose={onClose}>
        <p>Body</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.parentElement;
    expect(backdrop).not.toBeNull();
    if (!backdrop) return;
    fireEvent.mouseDown(backdrop);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('TC-26: renders the footer inside the dialog', () => {
    render(
      <Modal
        isOpen
        title="Project Settings"
        onClose={() => {}}
        footer={<button type="button">Save</button>}
      >
        <p>Body</p>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('TC-26: renders nothing when isOpen is false', () => {
    render(
      <Modal isOpen={false} title="Project Settings" onClose={() => {}} testId="settings-modal">
        <p>Body</p>
      </Modal>,
    );
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    expect(screen.queryByText('Project Settings')).toBeNull();
    expect(screen.queryByText('Body')).toBeNull();
    expect(screen.queryByTestId('settings-modal')).toBeNull();
  });

  it('TC-26: testId is set as data-testid on the dialog', () => {
    render(
      <Modal isOpen title="Project Settings" onClose={() => {}} testId="settings-modal">
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByTestId('settings-modal')).toBe(screen.getByRole('dialog'));
  });

  it('TC-26: Escape calls onClose exactly once and focus starts inside the dialog', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen title="Project Settings" onClose={onClose}>
        <input aria-label="Title" />
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toContainElement(document.activeElement as HTMLElement | null);
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
