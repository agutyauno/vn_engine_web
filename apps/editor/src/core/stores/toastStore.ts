import { create } from 'zustand';

export type ToastVariant = 'success' | 'info' | 'error';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: string;
  variant: ToastVariant;
  message: string;
  action?: ToastAction;
}

export interface ToastState {
  toasts: Toast[];
  show(t: Omit<Toast, 'id'>): string;
  dismiss(id: string): void;
}

export const TOAST_AUTO_HIDE_MS = 4000;
export const TOAST_MAX_VISIBLE = 3;

const autoHideTimers = new Map<string, ReturnType<typeof setTimeout>>();
let nextToastSeq = 0;

function clearAutoHideTimer(id: string): void {
  const timer = autoHideTimers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    autoHideTimers.delete(id);
  }
}

function scheduleAutoHide(id: string, dismiss: (toastId: string) => void): void {
  clearAutoHideTimer(id);
  const timer = setTimeout(() => {
    autoHideTimers.delete(id);
    dismiss(id);
  }, TOAST_AUTO_HIDE_MS);
  autoHideTimers.set(id, timer);
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],

  show: t => {
    const existing = get().toasts.find(
      item => item.variant === t.variant && item.message === t.message,
    );
    if (existing) {
      if (existing.variant !== 'error') {
        scheduleAutoHide(existing.id, get().dismiss);
      }
      return existing.id;
    }

    const id = `toast-${++nextToastSeq}`;
    const newToast: Toast = t.action
      ? { id, variant: t.variant, message: t.message, action: t.action }
      : { id, variant: t.variant, message: t.message };

    const current = get().toasts;
    const overflowCount = current.length + 1 - TOAST_MAX_VISIBLE;
    if (overflowCount > 0) {
      for (const evicted of current.slice(0, overflowCount)) {
        clearAutoHideTimer(evicted.id);
      }
    }

    const nextToasts = [...current.slice(Math.max(0, overflowCount)), newToast];
    set({ toasts: nextToasts });

    if (t.variant !== 'error') {
      scheduleAutoHide(id, get().dismiss);
    }

    return id;
  },

  dismiss: id => {
    clearAutoHideTimer(id);
    set(state => ({
      toasts: state.toasts.filter(t => t.id !== id),
    }));
  },
}));
