import { useEffect } from 'react';

export interface KeyboardShortcutOptions {
  onSave?: () => void;
  onTogglePlay?: () => void;
  onRunFromCursor?: () => void;
  onToggleDrawer?: () => void;
  onToggleSidebar?: () => void;
  onOpenSettings?: () => void;
  onCloseTab?: () => void;
  onOpenShortcuts?: () => void;
  enabled?: boolean;
}

export function isAnyModalOpen(doc: Document = document): boolean {
  return doc.querySelector('[aria-modal="true"]') !== null;
}

function isMonacoFocused(doc: Document = document): boolean {
  return Boolean(doc.activeElement?.closest('.monaco-editor'));
}

export function useKeyboardShortcuts(options?: KeyboardShortcutOptions): void {
  const {
    onSave,
    onTogglePlay,
    onRunFromCursor,
    onToggleDrawer,
    onToggleSidebar,
    onOpenSettings,
    onCloseTab,
    onOpenShortcuts,
    enabled = true,
  } = options || {};

  useEffect(() => {
    if (!enabled) return;

    // Monaco bắt Ctrl+Enter và Alt+W trước khi sự kiện nổi lên window, nên cần pha capture.
    const handleMonacoCaptureKeyDown = (e: KeyboardEvent) => {
      if (!isMonacoFocused()) return;

      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      const isTogglePlay = isCtrlOrCmd && !e.shiftKey && !e.altKey && e.key === 'Enter';
      const isCloseTab =
        e.altKey && !isCtrlOrCmd && !e.shiftKey && (e.key === 'w' || e.key === 'W');
      if (!isTogglePlay && !isCloseTab) return;

      e.preventDefault();
      e.stopPropagation();
      if (isAnyModalOpen()) return;
      if (isTogglePlay) {
        onTogglePlay?.();
      } else {
        onCloseTab?.();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      const active = document.activeElement;
      const monacoFocused = isMonacoFocused();
      const isTextFocused = Boolean(
        monacoFocused ||
        ['INPUT', 'TEXTAREA'].includes(active?.tagName ?? '') ||
        (active as HTMLElement)?.isContentEditable,
      );

      const guardModal = (action: () => void): void => {
        e.preventDefault();
        if (isAnyModalOpen()) return;
        action();
      };

      // 1. Ctrl + S / Cmd + S (Save)
      if (isCtrlOrCmd && (e.key === 's' || e.key === 'S')) {
        guardModal(() => onSave?.());
        return;
      }

      // Alt + F5 (Run from Cursor) - chỉ kích hoạt khi Alt + F5 thuần tuý, không có Ctrl/Cmd
      if (e.altKey && !isCtrlOrCmd && e.key === 'F5') {
        guardModal(() => onRunFromCursor?.());
        return;
      }

      // 2. Ctrl + Enter or F5 (without Alt) (Toggle Play)
      if ((isCtrlOrCmd && e.key === 'Enter') || (!e.altKey && e.key === 'F5')) {
        guardModal(() => onTogglePlay?.());
        return;
      }

      // 3. Ctrl + ` (Toggle Drawer)
      if (isCtrlOrCmd && e.key === '`') {
        guardModal(() => onToggleDrawer?.());
        return;
      }

      // 4. Ctrl + B / Cmd + B (Toggle Sidebar Navigation if provided, else Drawer)
      if (isCtrlOrCmd && (e.key === 'b' || e.key === 'B')) {
        guardModal(() => {
          if (onToggleSidebar) {
            onToggleSidebar();
          } else if (onToggleDrawer) {
            onToggleDrawer();
          }
        });
        return;
      }

      // 5. Ctrl + , (Open Settings)
      if (isCtrlOrCmd && e.key === ',') {
        guardModal(() => onOpenSettings?.());
        return;
      }

      // 6. Ctrl + F4 or Alt + W (Close Tab)
      if ((isCtrlOrCmd && e.key === 'F4') || (e.altKey && (e.key === 'w' || e.key === 'W'))) {
        guardModal(() => onCloseTab?.());
        return;
      }

      // 7. ? or Ctrl + / (Open Shortcuts Help)
      if (isCtrlOrCmd && e.key === '/') {
        // Phím tắt toggle comment của Monaco: nhường lại khi ô kịch bản đang focus.
        if (monacoFocused) return;
        guardModal(() => onOpenShortcuts?.());
        return;
      }

      if (e.key === '?') {
        if (isTextFocused || isAnyModalOpen()) return;
        e.preventDefault();
        onOpenShortcuts?.();
        return;
      }
    };

    window.addEventListener('keydown', handleMonacoCaptureKeyDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleMonacoCaptureKeyDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    enabled,
    onSave,
    onTogglePlay,
    onRunFromCursor,
    onToggleDrawer,
    onToggleSidebar,
    onOpenSettings,
    onCloseTab,
    onOpenShortcuts,
  ]);
}
