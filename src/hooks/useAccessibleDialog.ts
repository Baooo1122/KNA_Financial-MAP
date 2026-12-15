import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

let openDialogCount = 0;

interface InertState {
  count: number;
  prevInert: boolean;
  prevAriaHidden: string | null;
}

const backgroundInertMap = new WeakMap<HTMLElement, InertState>();

function isolateBackgroundForDialog(container: HTMLElement): HTMLElement[] {
  const dialogRoot = (container.closest('[role="dialog"]') as HTMLElement | null) ?? container;
  const isolated: HTMLElement[] = [];

  let current: HTMLElement | null = dialogRoot;
  while (current && current !== document.body && current.parentElement) {
    const parent: HTMLElement = current.parentElement;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      const tag = child.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK') continue;
      // Giữ vùng thông báo toast (aria-live) hoạt động bình thường
      if (child.hasAttribute('aria-live') || child.querySelector('[aria-live]')) continue;

      const existing = backgroundInertMap.get(child);
      if (existing) {
        existing.count += 1;
      } else {
        const htmlChild = child as HTMLElement & { inert?: boolean };
        backgroundInertMap.set(child, {
          count: 1,
          prevInert: Boolean(htmlChild.inert),
          prevAriaHidden: child.getAttribute('aria-hidden'),
        });
        if ('inert' in htmlChild) {
          htmlChild.inert = true;
        }
        child.setAttribute('aria-hidden', 'true');
      }
      isolated.push(child);
    }
    current = parent;
  }

  return isolated;
}

function restoreBackgroundNodes(nodes: HTMLElement[]) {
  for (const node of nodes) {
    const state = backgroundInertMap.get(node);
    if (!state) continue;
    state.count -= 1;
    if (state.count <= 0) {
      const htmlNode = node as HTMLElement & { inert?: boolean };
      if ('inert' in htmlNode) {
        htmlNode.inert = state.prevInert;
      }
      if (state.prevAriaHidden === null) {
        node.removeAttribute('aria-hidden');
      } else {
        node.setAttribute('aria-hidden', state.prevAriaHidden);
      }
      backgroundInertMap.delete(node);
    }
  }
}

/**
 * Chuẩn hóa trợ năng bàn phím cho toàn bộ modal và drawer:
 * - Nhấn Escape để đóng.
 * - Khóa vòng lặp phím Tab / Shift+Tab bên trong hộp thoại đang mở.
 * - Vô hiệu hóa tương tác nền (inert + aria-hidden) cho các khối anh em ngoài hộp thoại.
 * - Khóa cuộn nền và trả lại focus về đúng phần tử đã kích hoạt khi đóng.
 */
export function useAccessibleDialog<T extends HTMLElement = HTMLDivElement>(
  isOpen: boolean,
  onClose: () => void,
) {
  const containerRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const prevFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    openDialogCount += 1;
    const prevOverflow = document.body.style.overflow;
    if (openDialogCount === 1) {
      document.body.style.overflow = 'hidden';
    }

    let isolatedNodes: HTMLElement[] = [];

    const focusTimer = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      isolatedNodes = isolateBackgroundForDialog(container);
      if (container.contains(document.activeElement)) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;

      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      restoreBackgroundNodes(isolatedNodes);
      openDialogCount = Math.max(0, openDialogCount - 1);
      if (openDialogCount === 0) {
        document.body.style.overflow = prevOverflow;
      }
      if (prevFocused && document.contains(prevFocused)) {
        prevFocused.focus();
      }
    };
  }, [isOpen]);

  return containerRef;
}
