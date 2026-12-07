// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import {
  useToastStore,
  TOAST_AUTO_HIDE_MS,
  TOAST_MAX_VISIBLE,
} from '../src/core/stores/toastStore';
import { ToastHost } from '../src/components/common/ToastHost';

// Spec: docs/tasks/TASK-editor-ui-redesign.md (AC-T01; TC-30)

function show(variant: 'success' | 'info' | 'error', message: string): string {
  let id = '';
  act(() => {
    id = useToastStore.getState().show({ variant, message });
  });
  return id;
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function resetToastStore(): void {
  act(() => {
    for (const toast of [...useToastStore.getState().toasts]) {
      useToastStore.getState().dismiss(toast.id);
    }
  });
  vi.clearAllTimers();
  useToastStore.setState({ toasts: [] });
}

beforeEach(() => {
  vi.useFakeTimers();
  resetToastStore();
});

afterEach(() => {
  cleanup();
  resetToastStore();
  vi.useRealTimers();
});

describe('TC-30: toastStore and ToastHost', () => {
  it('TC-30: exports TOAST_AUTO_HIDE_MS = 4000 and TOAST_MAX_VISIBLE = 3', () => {
    expect(TOAST_AUTO_HIDE_MS).toBe(4000);
    expect(TOAST_MAX_VISIBLE).toBe(3);
  });

  it('TC-30: a success toast is still shown at 3999 ms and gone at 4000 ms', () => {
    render(<ToastHost />);
    show('success', 'Project settings saved');
    expect(screen.getByText('Project settings saved')).toBeInTheDocument();

    advance(3999);
    expect(screen.getByText('Project settings saved')).toBeInTheDocument();

    advance(1);
    expect(screen.queryByText('Project settings saved')).toBeNull();
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('TC-30: an info toast also auto-hides after 4000 ms', () => {
    render(<ToastHost />);
    show('info', 'Exported project');

    advance(3999);
    expect(screen.getByText('Exported project')).toBeInTheDocument();

    advance(1);
    expect(screen.queryByText('Exported project')).toBeNull();
  });

  it('TC-30: an error toast is still shown after 60 s and "Dismiss notification" removes it', () => {
    render(<ToastHost />);
    show('error', 'Failed to save project.');

    advance(60_000);
    expect(screen.getByText('Failed to save project.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Failed to save project.')).toBeNull();
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('TC-30: a 4th toast pushes out the oldest one, keeping 3 with the newest last', () => {
    render(<ToastHost />);
    show('error', 'Toast one');
    show('error', 'Toast two');
    show('error', 'Toast three');
    show('error', 'Toast four');

    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(3);
    expect(toasts.map((t: { message: string }) => t.message)).toEqual([
      'Toast two',
      'Toast three',
      'Toast four',
    ]);

    expect(screen.queryByText('Toast one')).toBeNull();
    const two = screen.getByText('Toast two');
    const three = screen.getByText('Toast three');
    const four = screen.getByText('Toast four');
    // Newest at the bottom: DOM order follows insertion order.
    expect(two.compareDocumentPosition(three) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(three.compareDocumentPosition(four) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('TC-30: same variant and message keeps one toast and resets its timer', () => {
    render(<ToastHost />);
    show('success', 'Saved');

    advance(2000);
    show('success', 'Saved');
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(screen.getAllByText('Saved')).toHaveLength(1);

    advance(3999); // t = 5999 ms
    expect(screen.getByText('Saved')).toBeInTheDocument();

    advance(1); // t = 6000 ms
    expect(screen.queryByText('Saved')).toBeNull();
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('TC-30: same message with a different variant adds a separate toast', () => {
    render(<ToastHost />);
    show('info', 'Same text');
    show('error', 'Same text');
    expect(useToastStore.getState().toasts).toHaveLength(2);
    expect(screen.getAllByText('Same text')).toHaveLength(2);
  });

  it('TC-30: error toasts have role="alert", success and info toasts have role="status"', () => {
    render(<ToastHost />);
    show('error', 'Error message');
    show('success', 'Success message');
    show('info', 'Info message');

    expect(screen.getByText('Error message').closest('[role]')).toHaveAttribute('role', 'alert');
    expect(screen.getByText('Success message').closest('[role]')).toHaveAttribute('role', 'status');
    expect(screen.getByText('Info message').closest('[role]')).toHaveAttribute('role', 'status');

    expect(screen.getByRole('alert')).toHaveTextContent('Error message');
  });

  it('TC-30: only error toasts have a "Dismiss notification" button', () => {
    render(<ToastHost />);
    show('success', 'Success message');
    show('info', 'Info message');
    expect(screen.queryByRole('button', { name: 'Dismiss notification' })).toBeNull();

    show('error', 'Error message');
    expect(screen.getAllByRole('button', { name: 'Dismiss notification' })).toHaveLength(1);
  });

  it('TC-30: an action button runs the action and closes the toast', () => {
    const run = vi.fn();
    render(<ToastHost />);
    act(() => {
      useToastStore.getState().show({
        variant: 'error',
        message: 'Compile failed',
        action: { label: 'Open Problems', run },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open Problems' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Compile failed')).toBeNull();
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('TC-30: show returns an id and dismiss(id) removes only that toast', () => {
    render(<ToastHost />);
    const firstId = show('error', 'First error');
    const secondId = show('error', 'Second error');

    expect(typeof firstId).toBe('string');
    expect(firstId).not.toBe('');
    expect(secondId).not.toBe(firstId);

    act(() => {
      useToastStore.getState().dismiss(firstId);
    });
    expect(screen.queryByText('First error')).toBeNull();
    expect(screen.getByText('Second error')).toBeInTheDocument();
    expect(useToastStore.getState().toasts.map((t: { id: string }) => t.id)).toEqual([secondId]);
  });
});
