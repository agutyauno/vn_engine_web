import { useEffect } from 'react';
import { useProjectStore } from '../core/stores/projectStore';

/**
 * Shows the browser's native "Leave site?" prompt on close/reload while the project has
 * unsaved changes or a save is in flight. The store is read when the event fires, so the
 * listener is attached once on mount and removed on unmount.
 */
export function useUnsavedChangesGuard(): void {
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const { isDirty, isSaving } = useProjectStore.getState();
      if (!isDirty && !isSaving) return;
      event.preventDefault();
      // Legacy browsers only show the prompt when returnValue is set.
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);
}
