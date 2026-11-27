// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useUnsavedChangesGuard } from '../../src/hooks/useUnsavedChangesGuard';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { setupTestStore } from '../testStoreHelpers';

// Spec: docs/tasks/TASK-data-loss-guard.md (AC-01..AC-04, TC-01..TC-05)

const UNTOUCHED = Symbol('untouched');

/**
 * Dispatches a cancelable beforeunload event on window. `returnValue` is redefined as a
 * plain writable own property so the assertion reads exactly what the listener assigned,
 * independent of jsdom's legacy boolean accessor on Event.prototype.
 */
function dispatchBeforeUnload(): { defaultPrevented: boolean; returnValue: unknown } {
  const event = new Event('beforeunload', { cancelable: true });
  Object.defineProperty(event, 'returnValue', {
    value: UNTOUCHED,
    writable: true,
    configurable: true,
  });
  window.dispatchEvent(event);
  return {
    defaultPrevented: event.defaultPrevented,
    returnValue: (event as unknown as { returnValue: unknown }).returnValue,
  };
}

describe('useUnsavedChangesGuard', () => {
  beforeEach(() => {
    setupTestStore();
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
  });

  it('TC-01: cancels beforeunload when the store is dirty', () => {
    useProjectStore.setState({ isDirty: true, isSaving: false });
    renderHook(() => useUnsavedChangesGuard());

    const result = dispatchBeforeUnload();
    expect(result.defaultPrevented).toBe(true);
    expect(result.returnValue).toBe('');
  });

  it('TC-02: cancels beforeunload while a save is in flight even if not dirty', () => {
    useProjectStore.setState({ isDirty: false, isSaving: true });
    renderHook(() => useUnsavedChangesGuard());

    const result = dispatchBeforeUnload();
    expect(result.defaultPrevented).toBe(true);
    expect(result.returnValue).toBe('');
  });

  it('TC-03: does not cancel beforeunload when the store is clean', () => {
    useProjectStore.setState({ isDirty: false, isSaving: false });
    renderHook(() => useUnsavedChangesGuard());

    const result = dispatchBeforeUnload();
    expect(result.defaultPrevented).toBe(false);
    expect(result.returnValue).toBe(UNTOUCHED);
  });

  it('TC-04: reads store state at event time without remounting', () => {
    useProjectStore.setState({ isDirty: false, isSaving: false });
    const { rerender } = renderHook(() => useUnsavedChangesGuard());

    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    act(() => {
      useProjectStore.setState({ isDirty: true });
    });
    const dirtyResult = dispatchBeforeUnload();
    expect(dirtyResult.defaultPrevented).toBe(true);
    expect(dirtyResult.returnValue).toBe('');

    act(() => {
      useProjectStore.setState({ isDirty: false });
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    // A rerender must not break the guard either.
    rerender();
    act(() => {
      useProjectStore.setState({ isSaving: true });
    });
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
  });

  it('TC-05: removes the listener on unmount so a dirty store no longer cancels beforeunload', () => {
    useProjectStore.setState({ isDirty: true, isSaving: false });
    const { unmount } = renderHook(() => useUnsavedChangesGuard());

    // Sanity: the guard is active while mounted.
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);

    unmount();

    const result = dispatchBeforeUnload();
    expect(result.defaultPrevented).toBe(false);
    expect(result.returnValue).toBe(UNTOUCHED);
  });
});
