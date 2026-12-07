import { useEffect, useRef, type RefObject } from 'react';
import { isAnyModalOpen } from './useKeyboardShortcuts';

export { isAnyModalOpen };

export interface UseModalDialogOptions {
  isOpen: boolean;
  /** Called on Escape; when omitted (or canClose = false), Escape does nothing. */
  onClose?: () => void;
  /** Defaults to true. False while an operation is in progress. */
  canClose?: boolean;
  /**
   * Focus target when opening: 'first' (default: first focusable element, else the dialog),
   * 'dialog' (the dialog element itself), or a ref to a specific element.
   */
  initialFocus?: 'first' | 'dialog' | RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

const modalStack: symbol[] = [];

function isElementDisabled(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return true;
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLFieldSetElement
  ) {
    return el.disabled;
  }
  return el.matches(':disabled');
}

function isHiddenInTree(el: HTMLElement, root: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hasAttribute('hidden')) return true;
    if (cur.hasAttribute('inert')) return true;
    if (cur.getAttribute('aria-hidden') === 'true') return true;
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (cur === root) break;
    cur = cur.parentElement;
  }
  return false;
}

function isFocusableElement(el: Element, root: HTMLElement): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement && el.type === 'hidden') return false;
  if (isElementDisabled(el)) return false;
  if (el.getAttribute('tabindex') === '-1' || el.tabIndex < 0) return false;
  if (isHiddenInTree(el, root)) return false;
  return true;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const candidates = root.querySelectorAll(FOCUSABLE_SELECTOR);
  const result: HTMLElement[] = [];
  for (const node of candidates) {
    if (isFocusableElement(node, root)) {
      result.push(node);
    }
  }
  return result;
}

function placeInitialFocus(
  dialogEl: HTMLElement,
  initialFocus: UseModalDialogOptions['initialFocus'],
): void {
  const target = initialFocus ?? 'first';
  if (target === 'dialog') {
    dialogEl.focus();
    return;
  }
  if (target === 'first') {
    const first = getFocusableElements(dialogEl)[0];
    (first ?? dialogEl).focus();
    return;
  }
  const refEl = target.current;
  if (refEl && dialogEl.contains(refEl)) {
    refEl.focus();
    return;
  }
  const first = getFocusableElements(dialogEl)[0];
  (first ?? dialogEl).focus();
}

function trapTabKey(e: KeyboardEvent, dialogEl: HTMLElement): void {
  const focusables = getFocusableElements(dialogEl);
  if (focusables.length === 0) {
    e.preventDefault();
    dialogEl.focus();
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) return;

  const active = document.activeElement;
  const activeIndex = active instanceof HTMLElement ? focusables.indexOf(active) : -1;

  if (activeIndex === -1) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }

  if (e.shiftKey) {
    if (activeIndex === 0) {
      e.preventDefault();
      last.focus();
    }
    return;
  }

  if (activeIndex === focusables.length - 1) {
    e.preventDefault();
    first.focus();
  }
}

/** Attach the returned ref to the element with role="dialog" (needs tabIndex={-1} for fallback focus). */
export function useModalDialog<T extends HTMLElement = HTMLDivElement>(
  options: UseModalDialogOptions,
): RefObject<T | null> {
  const { isOpen, onClose, canClose, initialFocus } = options;
  const dialogRef = useRef<T | null>(null);
  const prevIsOpenRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const latestRef = useRef({ onClose, canClose, initialFocus });
  latestRef.current = { onClose, canClose, initialFocus };

  // Capture outside focus before commit/autoFocus runs when transitioning to open.
  if (isOpen && !prevIsOpenRef.current) {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (
      active instanceof HTMLElement &&
      (!dialogRef.current || !dialogRef.current.contains(active))
    ) {
      returnFocusRef.current = active;
    } else {
      returnFocusRef.current = null;
    }
  }
  prevIsOpenRef.current = isOpen;

  useEffect(() => {
    if (!isOpen) return;
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    const modalId = Symbol('modal');
    modalStack.push(modalId);

    const activeEl = document.activeElement;
    if (!activeEl || !dialogEl.contains(activeEl)) {
      placeInitialFocus(dialogEl, latestRef.current.initialFocus);
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (modalStack[modalStack.length - 1] !== modalId) return;

      if (e.key === 'Escape') {
        const { canClose: currentCanClose, onClose: currentOnClose } = latestRef.current;
        if (currentCanClose !== false && currentOnClose) {
          e.preventDefault();
          e.stopPropagation();
          currentOnClose();
        }
        return;
      }

      if (e.key === 'Tab') {
        trapTabKey(e, dialogEl);
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const idx = modalStack.lastIndexOf(modalId);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      const returnTarget = returnFocusRef.current;
      if (returnTarget && returnTarget.isConnected) {
        returnTarget.focus();
      }
    };
  }, [isOpen]);

  return dialogRef;
}
